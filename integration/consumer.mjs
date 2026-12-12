/**
 * 消费端示例：从你的线上索引取站点 → 校验 sha256 → 缓存 → 运行
 *
 *   node integration/consumer.mjs --only jm
 *   node integration/consumer.mjs --channel sources --limit 3
 *
 * 这一段就是你项目里"取站点"的完整逻辑，可以直接照搬。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };

const BASE = flag('base', 'https://raw.githubusercontent.com/Ayu-Sleeping/park-sources');
const CHANNEL = flag('channel', 'sources');
const ONLY = (flag('only', '') || '').split(',').map(s => s.trim()).filter(Boolean);
const LIMIT = Number(flag('limit', '0'));
const CACHE = path.join(root, '.cache');

// ── 1. 取索引 ────────────────────────────────────────────────
const indexUrl = `${BASE}/main/dist/${CHANNEL}/index.json`;
const index = await (await fetch(indexUrl)).json();
console.log(`索引 ${indexUrl}\n→ ${index.sources.length} 个站点，apiVersion ${index.apiVersion}`);

let targets = index.sources;
if (ONLY.length) targets = targets.filter(s => ONLY.includes(s.key));
if (LIMIT) targets = targets.slice(0, LIMIT);

// ── 2. 下载 + 校验 + 缓存 ────────────────────────────────────
const sha256 = t => crypto.createHash('sha256').update(t, 'utf8').digest('hex');

async function fetchVerified(entry) {
  const file = path.join(CACHE, CHANNEL, `${entry.key}@${entry.version}.js`);
  if (fs.existsSync(file)) {
    const cached = fs.readFileSync(file, 'utf8');
    if (sha256(cached) === entry.sha256) return { code: cached, from: 'cache' };
    fs.unlinkSync(file);                       // 缓存被改过 → 丢弃重下
  }
  const res = await fetch(entry.url);
  if (!res.ok) throw new Error(`${entry.key} 脚本下载失败 HTTP ${res.status}`);
  const code = await res.text();
  const digest = sha256(code);
  if (digest !== entry.sha256) {
    throw new Error(`${entry.key} 摘要不匹配：期望 ${entry.sha256.slice(0, 12)}… 实际 ${digest.slice(0, 12)}…`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code, 'utf8');
  return { code, from: 'network' };
}

// ── 3. 装配宿主并执行 ────────────────────────────────────────
const { DOMParser } = await import(pathToFileURL(path.join(root, 'tools/source-runner/node_modules/linkedom/esm/index.js')).href);
const { createHost } = await import(pathToFileURL(path.join(here, 'minimal-host.mjs')).href);
const host = createHost({
  runtimePath: path.join(root, 'assets/runtime/park_runtime.js'),
  domParser: DOMParser,
});

for (const entry of targets) {
  const t0 = Date.now();
  try {
    const { code, from } = await fetchVerified(entry);
    const site = await host.load(code, `${entry.key}.js`);
    const m = site.manifest;
    const caps = Object.entries(m.capabilities || {}).filter(([, v]) => v === true).map(([k]) => k);

    let sample = '（未探测）';
    if (Array.isArray(m.feeds) && m.feeds.length && m.defaultFeed) {
      const page = await site.call('feed', m.defaultFeed, { page: 1, options: {} });
      const items = page.items?.length ? page.items : (page.sections || []).flatMap(s => s.items || []);
      sample = `feed=${items.length} 条`;
    }
    console.log(`✅ ${entry.key}@${entry.version} [${from}] ${Date.now() - t0}ms | ${sample} | 能力: ${caps.join(',') || '—'}`);
  } catch (e) {
    console.log(`❌ ${entry.key}@${entry.version} → ${e.code || 'ERR'}: ${e.message}`);
  }
}

console.log('\n缓存目录：', path.join(CACHE, CHANNEL));