#!/usr/bin/env node
/**
 * 发布：校验 sources/metadata 两频道（白名单裁剪 + 单站覆盖）→ 生成 dist/<channel>/index.json
 *
 * 零子进程（git HEAD 用文件读取，不 spawn），因此沙箱 / CI / 本地都能跑。
 *
 * 用法：
 *   PARK_RAW_BASE=https://raw.githubusercontent.com/你/你的仓库 node ops/release.mjs
 *   node ops/release.mjs --commit <40位sha> --raw-base https://raw.githubusercontent.com/你/你的仓库
 *   node ops/release.mjs --dry            # 只校验不写文件
 *
 * 产物（可入库、可公网访问）：
 *   dist/sources/index.json
 *   dist/metadata/index.json
 * 说明：发布侧白名单见 ops/site-policy.mjs；单站钉版本/下线见 ops/site-overrides.json（ops/site-override.mjs 维护）。
 *       reverse-search 频道已停用，release 会清理旧的 dist/reverse-search。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const dry = args.includes('--dry');

// 读 .git/HEAD 拿当前提交（不 spawn git）
function headSha() {
  try {
    const gitDir = path.join(root, '.git');
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return head;
    const ref = head.slice(4).trim();
    const refFile = path.join(gitDir, ref);
    if (fs.existsSync(refFile)) return fs.readFileSync(refFile, 'utf8').trim();
    const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8').split('\n');
    const hit = packed.find(l => l.endsWith(' ' + ref));
    return hit ? hit.slice(0, 40) : '';
  } catch { return ''; }
}

const rawBase = (flag('raw-base', process.env.PARK_RAW_BASE || '')).replace(/\/+$/, '');
if (!rawBase) {
  console.error('缺少脚本地址基址：设置 PARK_RAW_BASE 或传 --raw-base');
  console.error('  例：--raw-base https://raw.githubusercontent.com/你的账号/你的仓库');
  process.exit(2);
}
process.env.PARK_RAW_BASE = rawBase;

let commit = flag('commit', headSha());
if (!/^[a-f0-9]{40}$/.test(commit)) {
  console.error(`无效 commit：${JSON.stringify(commit)}（需要 40 位小写十六进制；先 git commit 或用 --commit）`);
  process.exit(2);
}

const { PUBLISHED_CHANNELS } = await import(pathToFileURL(path.join(root, 'ops', 'site-policy.mjs')).href);
const { buildPublishedIndexes } = await import(pathToFileURL(path.join(root, 'ops', 'published.mjs')).href);

let built;
try {
  built = await buildPublishedIndexes({ root, commit });
} catch (e) {
  console.error(`❌ 发布校验失败：${e.message}`);
  process.exit(1);
}
const { indexes, stats } = built;

if (dry) {
  for (const c of PUBLISHED_CHANNELS) console.log(`(dry) ${c}: ${indexes[c].sources.length} 个`);
  console.log(`(dry) 未纳入发布 ${stats.excludedByPolicy.length} 个（白名单外/已停用反搜） · 钉版本 ${stats.pinned.length} 个 · 下线 ${stats.hidden.length} 个`);
  console.log(`\ncommit  ${commit}\nrawBase ${rawBase}`);
  process.exit(0);
}

for (const c of PUBLISHED_CHANNELS) {
  const dir = path.join(root, 'dist', c);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(indexes[c], null, 2) + '\n', 'utf8');
}
// reverse-search 已停用：清掉旧产物，避免仓库里残留过期频道
const retired = path.join(root, 'dist', 'reverse-search');
if (fs.existsSync(retired)) {
  fs.rmSync(retired, { recursive: true, force: true });
  console.log('已移除停用频道 dist/reverse-search');
}

const total = PUBLISHED_CHANNELS.reduce((n, c) => n + indexes[c].sources.length, 0);
console.log(`✅ 已生成 ${total} 个站点索引（未纳入发布 ${stats.excludedByPolicy.length} 个（白名单外/已停用反搜） · 钉版本 ${stats.pinned.length} 个 · 下线 ${stats.hidden.length} 个）`);
for (const c of PUBLISHED_CHANNELS) {
  const p = path.join('dist', c, 'index.json');
  console.log(`   ${p}  (${indexes[c].sources.length} 个)`);
}
if (stats.pinned.length) console.log(`   钉版本：${stats.pinned.map(p => `${p.key}@${p.version}`).join(', ')}`);
if (stats.hidden.length) console.log(`   下线：${stats.hidden.join(', ')}`);
console.log(`\ncommit  ${commit}`);
console.log(`rawBase ${rawBase}`);
console.log('\n下一步（确认无误后执行）：');
console.log('  git add -A && git commit -m "release: <说明>" && git push');
console.log(`客户端仓库地址：${rawBase.replace('/<commit>/', '')}  →  ${rawBase}/${commit}/dist/sources/index.json`);
