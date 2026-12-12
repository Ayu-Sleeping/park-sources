#!/usr/bin/env node
/**
 * 发布：校验三频道 → 生成 dist/<channel>/index.json → 打印要提交的文件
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
 *   dist/reverse-search/index.json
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

const { generateIndex } = await import(pathToFileURL(path.join(root, 'tools', 'publish_sources.mjs')).href);

const chans = ['sources', 'metadata', 'reverse-search'];
const out = {};
for (const channel of chans) {
  try {
    out[channel] = await generateIndex({ root, commit, channel });
  } catch (e) {
    console.error(`❌ ${channel} 校验失败：${e.message}`);
    process.exit(1);
  }
}

if (dry) {
  for (const c of chans) console.log(`(dry) ${c}: ${out[c].sources.length} 个`);
  console.log(`\ncommit  ${commit}\nrawBase ${rawBase}`);
  process.exit(0);
}

for (const c of chans) {
  const dir = path.join(root, 'dist', c);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(out[c], null, 2) + '\n', 'utf8');
}

const total = chans.reduce((n, c) => n + out[c].sources.length, 0);
console.log(`✅ 已生成 ${total} 个站点索引`);
for (const c of chans) {
  const p = path.join('dist', c, 'index.json');
  console.log(`   ${p}  (${out[c].sources.length} 个)`);
}
console.log(`\ncommit  ${commit}`);
console.log(`rawBase ${rawBase}`);
console.log('\n下一步（确认无误后执行）：');
console.log('  git add -A && git commit -m "release: <说明>" && git push');
console.log(`客户端仓库地址：${rawBase.replace('/<commit>/', '')}  →  ${rawBase}/${commit}/dist/sources/index.json`);