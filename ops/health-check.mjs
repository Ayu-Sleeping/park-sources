#!/usr/bin/env node
/**
 * 站点健康巡检（接手维护的核心工具）
 *
 * 作用：不启动 App，直接按插件协议对真实站点跑核心方法，产出结构化报告 + 修理处方。
 * 用法：
 *   node ops/health-check.mjs                      # 全量，串行
 *   node ops/health-check.mjs --only nhentai,jm    # 指定站点
 *   node ops/health-check.mjs --shard 1/8          # 分片（配合多个进程并行）
 *   node ops/health-check.mjs --deep               # 追加 chapter 首页/视频媒体探测
 *   node ops/health-check.mjs --timeout 20000
 *
 * 产物：
 *   ops/report/health-<ts>.json   机器可读
 *   ops/report/health-latest.json 最新一份
 *   ops/report/health-<ts>.md     人读（表格 + 聚类 + 处方）
 *
 * 注意：一个进程内 Park 全局状态唯一，必须串行；并行请用 --shard 开多进程。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
// Windows 上动态 import 绝对路径必须转成 file:// URL
const { loadSource, probeImage } = await import(pathToFileURL(path.join(root, 'tools/source-runner/host.mjs')).href);

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const has = name => args.includes(`--${name}`);

const TIMEOUT = Number(flag('timeout', 25000));
const DEEP = has('deep');
const ONLY = (flag('only', '') || '').split(',').map(s => s.trim()).filter(Boolean);
const [shardIndex, shardTotal] = (flag('shard', '1/1') || '1/1').split('/').map(Number);
const OUT_DIR = path.join(root, 'ops', 'report');

// ── 错误码 → 修理处方 ────────────────────────────────────────────
const PRESCRIBE = {
  PARSE: '原站结构变了：改 feed/detail 里的选择器或字段路径（通常 2–15 行）',
  HTTP: '看 status：401/403 多半是请求头或登录；404 是 URL 模板/ID 规则；5xx 是原站或代理',
  CLOUDFLARE: '过验证：查 network.mode（auto 会回退浏览器）；必要时补 network.confirmation',
  CONFIRM_REQUIRED: '年龄门/访问确认：补 network.confirmation 的 selector/auto/requiredCookies',
  LOGIN_REQUIRED: '需要账号：补 account 声明，或标记为「需登录，不自动验证」',
  BLOCKED: 'IP 或配额受限：换出口/加代理；不要在插件里重试硬刚',
  NETWORK: '连接层失败：先确认 network.vpnHint 是否为 true，换网络复测一次再定性',
  TIMEOUT: '超时：同上，先归因网络；稳定超时才改 timeout 逻辑',
  NOT_FOUND: '详情 ID 规则变了：核对 idPattern / detail(id) 的 ID 提取',
  CONFIG: '声明不合法：跑 publish_sources.mjs 看具体哪条权限不通过',
  UNSUPPORTED: '调了未声明的方法：检查 capabilities 与实现是否对得上',
  UNKNOWN: '未分类：抓一份 --deep 报告，手工看响应体',
};
const VERDICT = { ok: '正常', degraded: '部分可用', broken: '不可用' };

// 环境类失败：先换网络/代理复测，不要动插件代码
const ENV_CODES = new Set(['NETWORK', 'TIMEOUT', 'BLOCKED']);

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(`${label} 超时 ${ms}ms`), { code: 'TIMEOUT' })), ms);
    }),
  ]);
}

const normErr = e => ({
  code: e?.code && typeof e.code === 'string' ? e.code : 'UNKNOWN',
  message: String(e?.message ?? e).slice(0, 300),
});

// feed 返回两种形态：扁平 { items } 或分组 { sections: [{ title, items }] }
const flatItems = page => {
  const direct = Array.isArray(page?.items) ? page.items : [];
  const grouped = Array.isArray(page?.sections) ? page.sections.flatMap(s => (Array.isArray(s?.items) ? s.items : [])) : [];
  return direct.length ? direct : grouped;
};

// 前 4 字节判图（PNG/JPEG/GIF/WebP）
function imageKind(hexHead) {
  if (!hexHead) return 'empty';
  if (hexHead.startsWith('89504e47')) return 'png';
  if (hexHead.startsWith('ffd8ff')) return 'jpeg';
  if (hexHead.startsWith('47494638')) return 'gif';
  if (hexHead.startsWith('52494646')) return 'webp';
  return `unknown(${hexHead.slice(0, 8)})`;
}

async function probeOne(entry, manifest, call) {
  const steps = {};
  const prescriptions = new Set();
  const fail = (name, e) => {
    const err = normErr(e);
    steps[name] = { ok: false, ...err };
    if (PRESCRIBE[err.code]) prescriptions.add(PRESCRIBE[err.code]);
  };
  const run = async (name, fn) => {
    const t0 = Date.now();
    try {
      const value = await withTimeout(fn(), TIMEOUT, name);
      // 只记录摘要，绝不把整份返回塞进报告
      steps[name] = { ok: true, ms: Date.now() - t0 };
      return value;
    } catch (e) {
      fail(name, e);
      steps[name].ms = Date.now() - t0;
      return null;
    }
  };

  // 1) 首页
  const caps = manifest.capabilities || {};
  // 注意：capabilities 里没有 feed 位，浏览能力由 feeds 数组 + defaultFeed 表达
  const hasFeed = Array.isArray(manifest.feeds) && manifest.feeds.length > 0 && !!manifest.defaultFeed;
  if (hasFeed) {
    const page1 = await run('feed', () => call('feed', manifest.defaultFeed, { page: 1, options: {} }));
    const items = flatItems(page1);
    steps.feed.items = items.length;
    steps.feed.sections = Array.isArray(page1?.sections) ? page1.sections.length : 0;
    steps.feed.items = items.length;
    steps.feed.hasNext = !!page1?.hasNext;
    if (!items.length) {
      steps.feed.ok = false;
      steps.feed.code = steps.feed.code || 'PARSE';
      steps.feed.message = '首页返回 0 条';
      prescriptions.add('解析出 0 条：先用真请求看响应体，再决定是选择器问题还是被拦');
    } else {
      const first = items[0];
      // 2) 第二页 + 分页重复检测
      if (page1.hasNext) {
        const page2 = await run('page2', () => call('feed', manifest.defaultFeed, { page: 2, options: {} }));
        const ids2 = flatItems(page2).map(x => x?.id).filter(Boolean);
        const ids1 = new Set(items.map(x => x?.id).filter(Boolean));
        steps.page2.items = ids2.length;
        steps.page2.newItems = ids2.filter(id => !ids1.has(id)).length;
        if (ids2.length && steps.page2.newItems === 0) {
          steps.page2.ok = false;
          steps.page2.code = 'PARSE';
          steps.page2.message = '第二页与第一页完全相同（分页参数语义变了）';
          prescriptions.add('分页失效：核对 page/cursor 语义与 hasNext 判定（3–15 行）');
        }
      }
      // 3) 搜索
      if (caps.search && typeof first?.title === 'string' && first.title.trim()) {
        // 两次探测：标题词可能本站搜不到（0 条不等于接口坏），再换站点名/番号确认
        const candidates = [
          first.title.trim().split(/[\s\-_/|·]+/).filter(w => w.length >= 2)[0] || first.title.trim().slice(0, 4),
          manifest.idExample || manifest.name,
        ].filter(Boolean);
        let tried = [];
        for (const word of candidates) {
          const found = await run('search', () => call('search', word, { page: 1, options: {} }));
          const n = flatItems(found).length;
          tried.push(`${word}=${n}`);
          if (n > 0) { steps.search.keyword = word; steps.search.items = n; break; }
        }
        steps.search.tried = tried.join(', ');
        if (steps.search.ok && !steps.search.items) {
          // 标题词与站点名/番号都搜不到，才认定搜索接口异常
          steps.search.ok = false;
          steps.search.code = 'PARSE';
          steps.search.message = `搜索两次均 0 条（${tried.join(', ')}）`;
        }
      }
      // 4) 详情
      if (caps.detail && first?.id != null) {
        const d = await run('detail', () => call('detail', first.id, first));
        steps.detail.title = d?.title ? String(d.title).slice(0, 60) : '';
        steps.detail.chapters = Array.isArray(d?.chapters) ? d.chapters.length : 0;
      }
      // 5) 封面（HTTP 200 不算过，必须能判出图像格式）
      const cover = first?.cover;
      if (typeof cover === 'string' && /^https:\/\//i.test(cover)) {
        const t0 = Date.now();
        try {
          const probe = await withTimeout(probeImage(cover, manifest.imageHeaders || {}), TIMEOUT, 'cover');
          const kind = imageKind(probe.head);
          const ok = probe.status === 200 && kind !== 'empty' && !kind.startsWith('unknown');
          steps.cover = { ok, ms: Date.now() - t0, status: probe.status, bytes: probe.bytes, type: probe.type, kind };
          if (!ok) {
            steps.cover.code = probe.status === 200 ? 'PARSE' : 'HTTP';
            steps.cover.message = probe.status === 200 ? `内容不是图片（${kind}）` : `封面 HTTP ${probe.status}`;
            prescriptions.add(probe.status === 200
              ? '封面 200 但不是图片：可能要 imageDecrypt，或 Referer/请求头不对（2–6 行）'
              : '封面 403/404：先改 imageHeaders.Referer，再考虑 imageNetwork');
          }
        } catch (e) {
          fail('cover', e);
        }
      }
      // 6) 深探测：漫画章节首页 / 视频媒体
      if (DEEP && caps.detail && first?.id != null) {
        if (caps.chapter) {
          const ch = await run('chapter', async () => {
            const d = await call('detail', first.id, first);
            const chapterId = d?.chapters?.[0]?.id ?? d?.chapterId ?? d?.firstChapterId ?? '0';
            const c = await call('chapter', first.id, chapterId, {});
            return { pages: (c?.pages || []).length, firstPage: c?.pages?.[0]?.url ? 'has-url' : 'no-url' };
          });
          if (ch && !ch.pages) {
            steps.chapter.ok = false;
            steps.chapter.code = 'PARSE';
            steps.chapter.message = '章节目录为空';
            prescriptions.add('章节目录空：核对 detail 返回的章节结构与 chapter(id, chapterId) 参数');
          }
        }
        if (caps.videos) {
          await run('videos', async () => {
            const v = await call('videos', first.id, first?.episodes?.[0]?.id ?? undefined);
            const sources = v?.sources || v?.videos || [];
            return { sources: sources.length, kind: sources[0]?.format || sources[0]?.type || 'unknown' };
          });
        }
      }
    }
  } else if (caps.reverseSearch) {
    steps.note = { ok: true, value: '反搜插件：需要上传图片才能验证，本工具跳过（人工用演示图验证）' };
  } else if (entry.metadataOnly) {
    const s = await run('metadataSearch', () => call('metadataSearch', 'テスト', { page: 1 }));
    steps.metadataSearch.items = flatItems(s).length;
  } else if (entry.category === 'tavern') {
    const s = await run('search', () => call('search', 'test', { page: 1, options: {} }));
    steps.search.items = flatItems(s).length;
  }

  const bad = Object.entries(steps).filter(([, v]) => v && v.ok === false).map(([k]) => k);
  const verdict = bad.length === 0 ? 'ok' : (steps.feed?.ok === false ? 'broken' : 'degraded');
  return { verdict, steps, bad, prescriptions: [...prescriptions] };
}

// ── 主流程 ──────────────────────────────────────────────────────
const index = JSON.parse(fs.readFileSync(path.join(root, 'assets', 'sources', 'index.json'), 'utf8'));
let list = index.sources;
if (ONLY.length) list = list.filter(s => ONLY.includes(s.key));
if (shardTotal > 1) list = list.filter((_, i) => i % shardTotal === shardIndex - 1);

fs.mkdirSync(OUT_DIR, { recursive: true });
const ts = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const shardTag = shardTotal > 1 ? `-s${shardIndex}of${shardTotal}` : '';
const results = [];

for (const [i, entry] of list.entries()) {
  const t0 = Date.now();
  let row;
  try {
    const { manifest, call } = await loadSource(entry.file);
    const probe = await probeOne(entry, manifest, call);
    row = { key: entry.key, name: entry.name, version: entry.version, ...probe };
  } catch (e) {
    const err = normErr(e);
    row = {
      key: entry.key, name: entry.name, version: entry.version, verdict: 'broken',
      steps: { load: { ok: false, ...err } }, bad: ['load'],
      prescriptions: [PRESCRIBE[err.code] || '插件加载失败：先跑 publish_sources.mjs 看契约错误'],
    };
  }
  row.totalMs = Date.now() - t0;
  results.push(row);
  const mark = row.verdict === 'ok' ? 'OK  ' : row.verdict === 'degraded' ? 'WARN' : 'FAIL';
  console.log(`[${i + 1}/${list.length}] ${mark} ${row.key}@${row.version} ${row.bad.length ? '→ ' + row.bad.join(',') : ''} (${row.totalMs}ms)`);
}

const summary = {
  generatedAt: new Date().toISOString(),
  root, deep: DEEP, timeout: TIMEOUT,
  total: results.length,
  ok: results.filter(r => r.verdict === 'ok').length,
  degraded: results.filter(r => r.verdict === 'degraded').length,
  broken: results.filter(r => r.verdict === 'broken').length,
  byCode: results.flatMap(r => Object.entries(r.steps).filter(([, v]) => v && v.ok === false).map(([, v]) => v.code))
    .reduce((m, c) => (m[c] = (m[c] || 0) + 1, m), {}),
  // 失败归因：全为环境类错误的站点，先换网络复测再定性
  envSuspect: results.filter(r => r.bad.length > 0 && Object.values(r.steps)
    .filter(v => v && v.ok === false).every(v => ENV_CODES.has(v.code))).map(r => r.key),
  results,
};

const jsonPath = path.join(OUT_DIR, `health-${ts}${shardTag}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), 'utf8');
fs.writeFileSync(path.join(OUT_DIR, `health-latest${shardTag}.json`), JSON.stringify(summary, null, 2), 'utf8');

const md = [];
md.push(`# 站点健康巡检 ${summary.generatedAt}`, '');
md.push(`总计 **${summary.total}**：正常 ${summary.ok} · 部分可用 ${summary.degraded} · 不可用 ${summary.broken}${DEEP ? ' · 深探测' : ''}`, '');
if (summary.envSuspect.length) {
  md.push(`> **环境疑似 ${summary.envSuspect.length} 个**：${summary.envSuspect.join(', ')}`);
  md.push('> 这些站点只报 `NETWORK / TIMEOUT / BLOCKED`，先换网络或代理复测，**不要先改插件**。');
  md.push('');
}
if (Object.keys(summary.byCode).length) {
  md.push('## 错误码聚类', '', '| 错误码 | 次数 | 处方 |', '| --- | --- | --- |');
  for (const [code, n] of Object.entries(summary.byCode).sort((a, b) => b[1] - a[1])) {
    md.push(`| \`${code}\` | ${n} | ${ENV_CODES.has(code) ? '环境类：换网络复测' : (PRESCRIBE[code] || '—')} |`);
  }
  md.push('');
}
md.push('## 逐站点', '', '| 站点 | 版本 | 判定 | 失败步骤 | 处方 |', '| --- | --- | --- | --- | --- |');
for (const r of results.sort((a, b) => (a.verdict === b.verdict ? 0 : a.verdict === 'broken' ? -1 : 1))) {
  const env = summary.envSuspect.includes(r.key) ? '（环境疑似）' : '';
  md.push(`| ${r.key} | ${r.version} | ${VERDICT[r.verdict]}${env} | ${r.bad.join(', ') || '—'} | ${r.prescriptions.join('；') || '—'} |`);
}
md.push('');
const mdPath = path.join(OUT_DIR, `health-${ts}${shardTag}.md`);
fs.writeFileSync(mdPath, md.join('\n'), 'utf8');

console.log(`\n报告：${jsonPath}`);
console.log(`汇总：正常 ${summary.ok} / 部分可用 ${summary.degraded} / 不可用 ${summary.broken}`);
if (summary.envSuspect.length) console.log(`环境疑似（先换网络复测）：${summary.envSuspect.join(', ')}`);
process.exitCode = summary.broken > 0 ? 1 : 0;
