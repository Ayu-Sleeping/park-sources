/**
 * 最小站点宿主（你的项目需要实现的东西，约 120 行）
 *
 * 职责：加载 park_runtime.js → 注入原生桥 → 执行站点脚本 → 调用方法
 * 这是 tools/source-runner/host.mjs 的精简版，去掉测试脚手架，保留必要部分。
 *
 * 用法：
 *   import { createHost } from './minimal-host.mjs';
 *   const host = createHost({ runtimePath, domParser });
 *   const site = await host.load(scriptText, 'jm');      // 传入脚本文本
 *   const page = await site.call('feed', 'latest', { page: 1, options: {} });
 */
import vm from 'node:vm';
import crypto from 'node:crypto';
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

// 运行时抛出的 message 是"中文模板"，占位符值在 params 里；宿主负责填充
const fill = (template, params) => {
  if (!params || typeof template !== 'string') return template;
  return template.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined ? String(params[k]) : m));
};

// ── 原生桥：运行时通过 Park.__native 调用这 6 类能力 ──────────────
function createNative() {
  const jars = new Map();          // 按站点分区 Cookie（生产请换成真正的 Cookie 容器）
  const persisted = new Map();     // 按站点分区私有状态
  const logs = [];
  const jarOf = s => jars.get(s) ?? (jars.set(s, new Map()), jars.get(s));

  return {
    logs,
    async request(o) {
      const jar = jarOf(o.source);
      const headers = { 'User-Agent': UA, ...(o.headers || {}) };
      const cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
      if (cookie) headers.Cookie = cookie;
      const res = await fetch(o.url, {
        method: o.method || 'GET',
        headers,
        body: o.bodyBase64 != null ? Buffer.from(o.bodyBase64, 'base64') : o.body,
        redirect: o.followRedirects === false ? 'manual' : 'follow',
        signal: AbortSignal.timeout(o.timeout || 30000),
      });
      for (const c of res.headers.getSetCookie?.() ?? []) {
        const [pair] = c.split(';');
        const i = pair.indexOf('=');
        if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
      }
      const out = {};
      res.headers.forEach((v, k) => (out[k] = v));
      const body = o.responseType === 'base64'
        ? Buffer.from(await res.arrayBuffer()).toString('base64')
        : await res.text();
      return { status: res.status, headers: out, body, url: res.url };
    },
    async cookies(op, a) {
      const jar = jarOf(a.source);
      if (op === 'get') return Object.fromEntries(jar);
      if (op === 'set') { for (const [k, v] of Object.entries(a.cookies || {})) jar.set(k, String(v)); return true; }
      if (op === 'clear') { jar.clear(); return true; }
      return null;
    },
    async crypto(op, a) {
      switch (op) {
        case 'randomBytes': return Array.from(crypto.randomBytes(a.length));
        case 'digestBytes': return Array.from(crypto.createHash(a.algorithm).update(Buffer.from(a.bytes)).digest());
        case 'md5Hex': return Array.isArray(a.text)
          ? a.text.map(t => crypto.createHash('md5').update(t, 'utf8').digest('hex'))
          : crypto.createHash('md5').update(a.text, 'utf8').digest('hex');
        case 'sha256Hex': return crypto.createHash('sha256').update(a.text, 'utf8').digest('hex');
        case 'hmacSha256Hex': return crypto.createHmac('sha256', Buffer.from(a.key, 'utf8')).update(a.text, 'utf8').digest('hex');
        case 'aesEcbDecrypt': {
          const key = Buffer.from(a.key, 'utf8');
          const d = crypto.createDecipheriv(`aes-${key.length * 8}-ecb`, key, null);
          d.setAutoPadding(false);
          let out = Buffer.concat([d.update(Buffer.from(a.base64, 'base64')), d.final()]);
          const pad = out[out.length - 1];
          if (pad > 0 && pad <= 16) out = out.subarray(0, out.length - pad);
          return out.toString('utf8');
        }
        case 'uuid': return crypto.randomUUID();
        default: throw { code: 'UNSUPPORTED', message: `crypto op ${op}` };
      }
    },
    persist(key, data) { persisted.set(key, data); },
    log(key, level, message) { logs.push(`[${key}] ${typeof message === 'object' ? JSON.stringify(message) : message}`); },
  };
}

export function createHost({ runtimePath, domParser }) {
  const native = createNative();
  if (domParser) globalThis.DOMParser = domParser;
  globalThis.Park = { __native: native };
  vm.runInThisContext(fs.readFileSync(runtimePath, 'utf8'), { filename: 'park_runtime.js' });
  const Park = globalThis.Park;

  /** 加载一个站点脚本，返回 { manifest, call } */
  async function load(code, filename, state = {}) {
    Park.__pending = null;
    vm.runInThisContext(code, { filename });
    const def = Park.__pending;
    if (!def?.key) throw new Error('脚本未调用 Park.register');
    const manifest = await Park.setup(def.key, state);
    const call = async (method, ...args) => {
      const r = await Park.invoke(def.key, method, args);
      if (!r.ok) {
        const detail = fill(r.error.message, r.error.params);
        throw Object.assign(new Error(`${r.error.code}: ${detail}`), r.error, { message: detail });
      }
      return r.value;
    };
    return { manifest, call, logs: native.logs };
  }

  return { load, Park, logs: native.logs };
}
