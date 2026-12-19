#!/usr/bin/env node
/**
 * 单站覆盖工具：维护 ops/site-overrides.json（发布构建时由 ops/published.mjs 自动应用）。
 *
 * 用法：
 *   node ops/site-override.mjs list
 *   node ops/site-override.mjs pin <key> [--from <commit>] [--note <说明>]
 *   node ops/site-override.mjs unpin <key>
 *   node ops/site-override.mjs hide <key> [--note <说明>]
 *   node ops/site-override.mjs unhide <key>
 *
 * 语义：
 *   pin   把站点钉在旧版 dist 条目快照上（回滚/冻结）；客户端按 sha256 差异更新，会回退到该旧版。
 *         --from <commit> 从该提交的 dist/<channel>/index.json 取快照；不带则取当前工作区 dist。
 *   hide  从发布产物下线该站点；已装客户端在目录可信刷新后显示「已下架/撤回」。
 *   hidden 优先于 pins（同一 key 不允许同时出现在两处）。
 *
 * 修改配置后需重新执行 node ops/release.mjs --raw-base <rawBase> 生成 dist 并提交推送。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PIN_CHANNELS, loadOverrides, saveOverrides, validateOverrides } from './overrides.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function fail(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

function loadDistChannel(channel, fromCommit) {
  if (fromCommit) {
    if (!/^[a-f0-9]{7,40}$/.test(fromCommit)) fail(`无效 commit：${fromCommit}（需要 7-40 位小写十六进制）`);
    try {
      const text = execFileSync('git', ['show', `${fromCommit}:dist/${channel}/index.json`], {
        cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      });
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
  const p = path.join(root, 'dist', channel, 'index.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function findDistEntry(key, fromCommit) {
  for (const channel of PIN_CHANNELS) {
    const index = loadDistChannel(channel, fromCommit);
    const entry = index?.sources?.find(e => e.key === key);
    if (entry) return { channel, entry };
  }
  return null;
}

function localIndexKeys() {
  const p = path.join(root, 'assets', 'sources', 'index.json');
  if (!fs.existsSync(p)) return new Set();
  const index = JSON.parse(fs.readFileSync(p, 'utf8'));
  return new Set((index.sources || []).map(s => s.key));
}

function main() {
  const { values, positionals } = parseArgs({
    options: {
      from: { type: 'string' },
      note: { type: 'string' },
    },
    allowPositionals: true,
  });
  const [cmd, key, ...rest] = positionals;
  if (!cmd || !['list', 'pin', 'unpin', 'hide', 'unhide'].includes(cmd)) {
    fail('用法：node ops/site-override.mjs <list|pin|unpin|hide|unhide> [key] [--from <commit>] [--note <说明>]');
  }
  if (cmd === 'list') {
    if (key) fail('list 不接受额外参数');
    const overrides = loadOverrides();
    validateOverrides(overrides);
    const pins = Object.entries(overrides.pins);
    if (!pins.length && !overrides.hidden.length) {
      console.log('没有单站覆盖（pins 为空，hidden 为空）。');
      return;
    }
    if (pins.length) {
      console.log(`钉住（pin）${pins.length} 个：`);
      for (const [k, pin] of pins) {
        const extra = [pin.fromCommit ? `from=${String(pin.fromCommit).slice(0, 9)}` : '', pin.note ? `note=${pin.note}` : ''].filter(Boolean).join(' ');
        console.log(`  - ${k}@${pin.entry.version} [${pin.channel}] ${extra}`);
      }
    }
    if (overrides.hidden.length) console.log(`下线（hidden）${overrides.hidden.length} 个：${overrides.hidden.join(', ')}`);
    return;
  }

  if (!key || rest.length) fail(`${cmd} 需要且只接受一个站点 key`);
  if (!/^[A-Za-z0-9_-]+$/.test(key)) fail(`无效 key：${key}`);
  if (values.from && cmd !== 'pin') fail('--from 仅 pin 支持');

  const overrides = loadOverrides();
  validateOverrides(overrides);

  if (cmd === 'pin') {
    if (overrides.hidden.includes(key)) fail(`${key} 在下线列表（hidden）中，不能同时 pin；先执行 unhide ${key}`);
    const found = findDistEntry(key, values.from);
    if (!found) {
      fail(values.from
        ? `在 ${values.from} 的 dist 中找不到站点 ${key}`
        : `当前 dist 中找不到站点 ${key}（若已下线先 unhide；或 dist 尚未生成，先跑 release）`);
    }
    const nextPin = {
      channel: found.channel,
      entry: found.entry,
      pinnedAt: new Date().toISOString(),
      ...(values.from ? { fromCommit: values.from } : {}),
      ...(values.note ? { note: values.note } : {}),
    };
    const candidate = { pins: { ...overrides.pins, [key]: nextPin }, hidden: overrides.hidden };
    try { validateOverrides(candidate); } catch (e) { fail(e.message); }
    saveOverrides(candidate);
    console.log(`已钉住 ${key}@${found.entry.version}（${found.channel}）`);
    console.log('  条目：' + found.entry.url);
    console.log('下一步：node ops/release.mjs --raw-base <rawBase> 重新生成 dist 并提交推送；已装客户端下次刷新后会回退到该版本。');
    return;
  }

  if (cmd === 'unpin') {
    if (!Object.prototype.hasOwnProperty.call(overrides.pins, key)) fail(`${key} 当前没有被 pin`);
    delete overrides.pins[key];
    saveOverrides(overrides);
    console.log(`已取消钉住 ${key}（下次发布恢复上游当前版本/频道位置）。`);
    return;
  }

  if (cmd === 'hide') {
    if (overrides.hidden.includes(key)) { console.log(`${key} 已在 hidden 列表中，无需重复。`); return; }
    if (Object.prototype.hasOwnProperty.call(overrides.pins, key)) fail(`${key} 正在 pin 中，请先 unpin ${key} 再 hide`);
    const exists = localIndexKeys().has(key) || Boolean(findDistEntry(key));
    if (!exists) fail(`本地清单与当前 dist 中都没有站点 ${key}（请先确认 key 拼写）`);
    if (values.note) console.log(`注：${values.note}`);
    overrides.hidden.push(key);
    saveOverrides(overrides);
    console.log(`已下线 ${key}（下次发布 dist 将不再包含该站点；已装客户端会显示「已下架/撤回」）。`);
    return;
  }

  if (cmd === 'unhide') {
    const i = overrides.hidden.indexOf(key);
    if (i < 0) fail(`${key} 不在 hidden 列表中`);
    overrides.hidden.splice(i, 1);
    saveOverrides(overrides);
    console.log(`已取消下线 ${key}（下次发布按上游当前版本恢复；上游已删除该站点则不会出现）。`);
  }
}

try {
  main();
} catch (e) {
  console.error(`❌ 单站覆盖工具失败：${e.message}`);
  process.exit(2);
}
