#!/usr/bin/env node
/**
 * 单站点诊断：失败时把 host 侧日志（code/host/transport/reason）打出来
 *
 *   node ops/diag.mjs --only nhentai
 *   node ops/diag.mjs --only nhentai --method search --arg 中文
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const { loadSource, logs } = await import(pathToFileURL(path.join(root, 'tools/source-runner/host.mjs')).href);

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const key = flag('only', '');
const method = flag('method', 'feed');
const extra = flag('arg', '');

const index = JSON.parse(fs.readFileSync(path.join(root, 'assets', 'sources', 'index.json'), 'utf8'));
const entry = index.sources.find(s => s.key === key);
if (!entry) { console.error(`未知站点 ${key}`); process.exit(2); }

console.log(`站点 ${entry.key}@${entry.version}  ${entry.file}`);
logs.length = 0;

const { manifest, call } = await loadSource(entry.file);
console.log(`type=${manifest.type} category=${manifest.category} defaultFeed=${manifest.defaultFeed ?? '-'}`);
console.log(`domains=${JSON.stringify(manifest.domains)} network=${JSON.stringify(manifest.network ?? {})}`);

let result;
const t0 = Date.now();
try {
  if (method === 'feed') result = await call('feed', manifest.defaultFeed, { page: 1, options: {} });
  else if (method === 'search') result = await call('search', extra, { page: 1, options: {} });
  else if (method === 'detail') result = await call('detail', extra, {});
  else result = await call(method, extra);
  console.log(`\n✅ ${method} OK (${Date.now() - t0}ms)`);
  const items = result?.items ?? result?.sections?.flatMap?.(s => s.items ?? []) ?? [];
  console.log(`items=${items.length} hasNext=${result?.hasNext} sections=${result?.sections?.length ?? 0}`);
  if (items[0]) console.log(`first=${items[0].id} | ${String(items[0].title).slice(0, 50)} | cover=${String(items[0].cover).slice(0, 60)}`);
  else if (result?.title) console.log(`title=${String(result.title).slice(0, 60)}`);
} catch (e) {
  console.log(`\n❌ ${method} 失败 (${Date.now() - t0}ms)`);
  console.log(`code=${e?.code} message=${e?.message}`);
  for (const k of ['status', 'url', 'diagnostics']) if (e?.[k] != null) console.log(`${k}=${JSON.stringify(e[k])}`);
}
console.log('\n── host 日志 ──');
console.log(logs.length ? logs.join('\n') : '(空：失败发生在插件内部，或未走网络)');