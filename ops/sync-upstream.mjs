#!/usr/bin/env node
/**
 * 上游站点同步器（零依赖、零子进程：只用 fetch + 本地 import 发布器）
 *
 * 为什么不用 git：接手别人的站点库不需要克隆整个仓库，只需要 assets/sources 的内容；
 * 而且这样在任何环境（含受限 CI）都能跑。
 *
 * 三个动作：
 *   1) 检测  对比上游 index.json 与本地清单：新增 / 版本提升 / 上游删除 / 上游降版
 *            （LOCAL_KEYS 中的本地自有插件永不视为上游删除）
 *   2) 同步  只拉变化的脚本 + 清单 + 运行时（不碰 clients/ docs/）；清单合并时保留本地自有条目
 *   3) 对账  调发布器 generateIndex() 生成三频道索引；版本纪律由发布器把关
 *
 * 用法：
 *   node ops/sync-upstream.mjs --upstream https://github.com/OWNER/REPO --branch main
 *   node ops/sync-upstream.mjs --upstream ... --dry-run        # 只看差异
 *   node ops/sync-upstream.mjs --upstream ... --report-only    # 只出报告（定时任务用）
 *   node ops/sync-upstream.mjs --upstream ... --only key1,key2 # 只同步指定站点
 *
 * 退出码：0 无变化/已同步  1 有变化但未落地  2 失败
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const has = n => args.includes(`--${n}`);

const upstream = (flag('upstream', '') || '').replace(/\.git$/, '').replace(/\/$/, '');
const branch = flag('branch', 'main');
const dry = has('dry-run');
const reportOnly = has('report-only');
const only = (flag('only', '') || '').split(',').map(s => s.trim()).filter(Boolean);
// 本地自有插件（非上游）：同步时保留脚本与清单条目，不按“上游删除”清理，也不被上游同名内容覆盖。
const LOCAL_KEYS = new Set(['sukebei-nyaa']);
if (!upstream) { console.error('缺 --upstream（例：https://github.com/OWNER/REPO）'); process.exit(2); }

const m = upstream.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)$/i);
if (!m) { console.error('只接受 https://github.com/OWNER/REPO 形式'); process.exit(2); }
const [, owner, repo] = m;
const raw = f => `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${f}`;
const REPORT = path.join(root, 'ops', 'report');
fs.mkdirSync(REPORT, { recursive: true });

const get = async url => {
  const res = await fetch(url, { headers: { 'User-Agent': 'source-sync' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res;
};
const getJson = async url => JSON.parse(await (await get(url)).text());

// 上游提交号：用于生成不可变脚本地址
let commit = '';
try {
  const info = await getJson(`https://api.github.com/repos/${owner}/${repo}/commits/${branch}`);
  commit = info.sha;
} catch (e) {
  console.warn(`取上游 commit 失败（${e.message}）；将使用本地 HEAD 兼容值，仅影响索引里的 script URL`);
  commit = '0'.repeat(40);
}

// 1) 检测
const upstreamIndex = await getJson(raw('assets/sources/index.json'));
const localPath = path.join(root, 'assets', 'sources', 'index.json');
const localIndex = JSON.parse(fs.readFileSync(localPath, 'utf8'));
const verOf = m => new Map(m.sources.map(s => [s.key, s.version]));
const up = verOf(upstreamIndex), lo = verOf(localIndex);
const parts = v => String(v).split('.').map(Number);
const gt = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

const added = [...up.keys()].filter(k => !lo.has(k));
const removed = [...lo.keys()].filter(k => !up.has(k) && !LOCAL_KEYS.has(k));
const localKept = [...lo.keys()].filter(k => LOCAL_KEYS.has(k) && !up.has(k));
const conflicts = [...up.keys()].filter(k => LOCAL_KEYS.has(k) && lo.has(k));
const bumped = [...up.entries()].filter(([k, v]) => lo.has(k) && !LOCAL_KEYS.has(k) && gt(v, lo.get(k))).map(([k, v]) => ({ key: k, from: lo.get(k), to: v }));
const downgraded = [...up.entries()].filter(([k, v]) => lo.has(k) && !LOCAL_KEYS.has(k) && gt(lo.get(k), v)).map(([k, v]) => ({ key: k, from: lo.get(k), to: v }));

const report = {
  checkedAt: new Date().toISOString(), upstream, branch, commit,
  localSources: localIndex.sources.length, upstreamSources: upstreamIndex.sources.length,
  added, removed, bumped, downgraded, localKept, conflicts,
  changed: added.length + removed.length + bumped.length + downgraded.length,
};
fs.writeFileSync(path.join(REPORT, 'upstream-diff.json'), JSON.stringify(report, null, 2));

console.log(`上游 ${commit.slice(0, 9)}  ${upstreamIndex.sources.length} 个站点 · 本地 ${localIndex.sources.length} 个`);
if (!report.changed) { console.log('无站点变化。'); process.exit(0); }
console.log(`新增 ${added.length}：${added.join(', ') || '—'}`);
console.log(`版本提升 ${bumped.length}：${bumped.map(b => `${b.key} ${b.from}→${b.to}`).slice(0, 20).join(' · ') || '—'}${bumped.length > 20 ? ' …' : ''}`);
console.log(`上游删除 ${removed.length}：${removed.join(', ') || '—'}`);
if (localKept.length) console.log(`本地自有保留 ${localKept.length}：${localKept.join(', ')}`);
if (conflicts.length) console.log(`⚠ 上游出现与本地自有同名的站点 ${conflicts.length}：${conflicts.join(', ')}（保留本地脚本与条目，请人工核对）`);
if (downgraded.length) console.log(`⚠ 上游降版 ${downgraded.length}：${downgraded.map(b => `${b.key} ${b.from}→${b.to}`).join(' · ')}`);

if (dry || reportOnly) { console.log('\n（dry-run / report-only：未落地）'); process.exit(1); }

// 2) 同步：只搬站点脚本、清单、运行时（发布器用本地已有的）
const targets = (only.length
  ? upstreamIndex.sources.filter(s => only.includes(s.key))
  : upstreamIndex.sources).filter(s => !LOCAL_KEYS.has(s.key));
let copied = 0, skipped = 0;
for (const entry of targets) {
  const to = path.join(root, 'assets', 'sources', entry.file);
  try {
    const body = Buffer.from(await (await get(raw(`assets/sources/${entry.file}`))).arrayBuffer());
    const old = fs.existsSync(to) ? fs.readFileSync(to) : null;
    if (!old || !old.equals(body)) { fs.writeFileSync(to, body); copied++; }
    else skipped++;
  } catch (e) {
    console.log(`⚠ 取 ${entry.file} 失败：${e.message}`);
  }
}
if (!only.length) {
  // 上游清单覆盖本地，但本地自有条目必须保留（放在末尾，与手写索引顺序一致）。
  const localSources = localIndex.sources.filter(s => LOCAL_KEYS.has(s.key));
  const merged = { ...upstreamIndex, sources: [...upstreamIndex.sources, ...localSources] };
  fs.writeFileSync(localPath, JSON.stringify(merged, null, 2) + '\n');
}
// 运行时同步与否由 --with-runtime 控制（运行时会改变全部站点的行为，谨慎）
if (has('with-runtime')) {
  try {
    const rt = Buffer.from(await (await get(raw('assets/runtime/park_runtime.js'))).arrayBuffer());
    fs.writeFileSync(path.join(root, 'assets', 'runtime', 'park_runtime.js'), rt);
    console.log('已同步 park_runtime.js（注意：运行时变更影响全部站点）');
  } catch (e) { console.log(`⚠ 运行时同步失败：${e.message}`); }
}
for (const key of removed) {
  const f = path.join(root, 'assets', 'sources', `${key}.js`);
  if (fs.existsSync(f)) { fs.unlinkSync(f); console.log(`移除上游已删除的 ${key}.js`); }
}
console.log(`\n已同步 ${copied} 个脚本（未变 ${skipped}）。`);

// 3) 对账：直接 import 发布器，不 spawn 子进程
const { generateIndex } = await import(pathToFileURL(path.join(root, 'tools', 'publish_sources.mjs')).href);
for (const channel of ['sources', 'metadata', 'reverse-search']) {
  try {
    const index = await generateIndex({ root, commit, channel });
    fs.writeFileSync(path.join(REPORT, `index-${channel}.json`), JSON.stringify(index, null, 2) + '\n');
    console.log(`✅ ${channel}: ${index.sources.length} 个`);
  } catch (e) {
    console.error(`❌ ${channel} 校验失败：${e.message}`);
    process.exit(2);
  }
}
console.log(`\n索引已写入 ops/report/index-*.json`);
console.log(`下一步：node ops/health-check.mjs --only ${[...bumped.map(b => b.key), ...added].slice(0, 8).join(',') || '<站点>'} --deep`);