#!/usr/bin/env node
/**
 * 从巡检报告生成初始工单 ops/backlog.md
 * 只把「插件类」失败列成待修项；环境类/预期类单独归档，避免误改。
 *
 *   node ops/make-backlog.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
// 巡检报告实际写在 ops/report/（health-check.mjs 的输出目录），ops/ 根下没有；
// 漏掉该目录会导致样本 0、backlog.md 永远为空。
const reportDirs = [path.join(root, 'ops', 'report'), path.join(root, 'ops'), path.join(root, '..', 'park-extract', 'ops', 'report')];

const ENV = new Set(['NETWORK', 'TIMEOUT', 'BLOCKED']);
const EXPECTED = new Set(['CLOUDFLARE', 'CONFIRM_REQUIRED', 'LOGIN_REQUIRED']);
const PLUGIN = new Set(['PARSE', 'HTTP', 'NOT_FOUND', 'CONFIG', 'UNSUPPORTED']);

const PRESCRIBE = {
  PARSE: '改 feed/detail 的选择器或字段路径（2–20 行）',
  HTTP: '按 status 分流：401/403 改请求头或标记需登录；404 改 URL 模板/ID 规则',
  NOT_FOUND: '核对 idPattern 与 detail(id) 的 ID 提取',
  CONFIG: '跑 publish_sources.mjs 看哪条权限声明不通过',
  UNSUPPORTED: '调了未声明的方法，核对 capabilities',
};

// 收集所有 health-*.json（去重按 key）
const seen = new Map();
for (const dir of reportDirs) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!/^health-.*\.json$/.test(f) || f === 'health-latest.json') continue;
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    for (const r of data.results || []) {
      const prev = seen.get(r.key);
      // 保留"更严重"的那条：plugin > expected > env > ok
      const rank = x => x.bad.length === 0 ? 0
        : Object.values(x.steps).filter(v => v && v.ok === false).some(v => PLUGIN.has(v.code)) ? 3
        : Object.values(x.steps).filter(v => v && v.ok === false).some(v => EXPECTED.has(v.code)) ? 2 : 1;
      if (!prev || rank(r) > rank(prev)) seen.set(r.key, r);
    }
  }
}

const rows = [...seen.values()];
const pick = pred => rows.filter(pred).sort((a, b) => a.key.localeCompare(b.key));
const codesOf = r => Object.entries(r.steps).filter(([, v]) => v && v.ok === false).map(([, v]) => v.code);
const pluginRows = pick(r => r.bad.length && codesOf(r).some(c => PLUGIN.has(c)));
const expectedRows = pick(r => r.bad.length && codesOf(r).every(c => EXPECTED.has(c)));
const envRows = pick(r => r.bad.length && codesOf(r).every(c => ENV.has(c)));
const okRows = pick(r => r.bad.length === 0);

const md = [];
md.push('# 站点维护工单（初始盘点）', '');
md.push(`> 由巡检报告自动生成 ${new Date().toISOString().slice(0, 10)} · 样本 ${rows.length} 个站点`);
md.push('> **只处理第 1 节。** 第 2/3 节是环境与预期类，改代码没有意义。', '');

md.push(`## 1. 待修（插件类）· ${pluginRows.length} 个`, '');
if (!pluginRows.length) md.push('（本次样本无插件类失败）', '');
else {
  md.push('| 站点 | 版本 | 错误码 | 失败步骤 | 处理 | 状态 |', '| --- | --- | --- | --- | --- | --- |');
  for (const r of pluginRows) {
    const codes = codesOf(r);
    const hint = [...new Set(codes.filter(c => PLUGIN.has(c)).map(c => PRESCRIBE[c]))].join('；');
    md.push(`| ${r.key} | ${r.version} | ${[...new Set(codes)].join(', ')} | ${r.bad.join(', ')} | ${hint} | ☐ 待处理 |`);
  }
}
md.push('');

md.push(`## 2. 需交互 / 需登录（预期类）· ${expectedRows.length} 个`, '');
md.push('Node 环境过不去属正常，客户端有浏览器框架与账号体系。标记为"不自动验证"。', '');
if (expectedRows.length) {
  md.push('| 站点 | 版本 | 错误码 | 结论 |', '| --- | --- | --- | --- |');
  for (const r of expectedRows) md.push(`| ${r.key} | ${r.version} | ${[...new Set(codesOf(r))].join(', ')} | 交客户端处理 |`);
  md.push('');
}

md.push(`## 3. 环境疑似（先换网络复测）· ${envRows.length} 个`, '');
md.push('只在干净 DNS / 有代理的环境复测后才允许判定为站点故障。', '');
if (envRows.length) {
  md.push(`站点：${envRows.map(r => r.key).join('、')}`);
  md.push('');
}

md.push(`## 4. 已验证正常 · ${okRows.length} 个`, '');
md.push(okRows.length ? `站点：${okRows.map(r => r.key).join('、')}` : '（无）');
md.push('');
md.push('---', '');
md.push('处理完一项就把 `☐` 改成 `☑`，并写一行结论（改了哪几行 / 验证证据 / 未验证范围）。');

const out = path.join(root, 'ops', 'backlog.md');
fs.writeFileSync(out, md.join('\n') + '\n', 'utf8');
console.log(`已生成 ${out}`);
console.log(`待修 ${pluginRows.length} · 预期 ${expectedRows.length} · 环境 ${envRows.length} · 正常 ${okRows.length}（样本 ${rows.length}）`);