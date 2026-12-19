// 单站覆盖配置：site-overrides.json 的加载、校验与应用。
// pins  : 把某个站点钉在旧版本的完整 dist 条目上（回滚）；发布时替换/追加该条目，不再随上游更新。
// hidden: 从发布产物中下线某站点；已安装客户端会显示「已下架/撤回」。hidden 优先级高于 pins。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { categoryAllowed } from './site-policy.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const OVERRIDES_PATH = path.join(here, 'site-overrides.json');
export const PIN_CHANNELS = ['sources', 'metadata'];

const isKey = key => typeof key === 'string' && /^[A-Za-z0-9_-]+$/.test(key);

export function loadOverrides(file = OVERRIDES_PATH) {
  if (!fs.existsSync(file)) return { pins: {}, hidden: [] };
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`读取 ${path.basename(file)} 失败：${e.message}`);
  }
  const pins = raw && raw.pins && typeof raw.pins === 'object' && !Array.isArray(raw.pins) ? raw.pins : {};
  const hidden = Array.isArray(raw?.hidden) ? raw.hidden.filter(k => typeof k === 'string' && k.trim()) : [];
  return { pins, hidden };
}

export function saveOverrides(overrides, file = OVERRIDES_PATH) {
  const normalized = {
    pins: overrides.pins || {},
    hidden: [...new Set(overrides.hidden || [])],
  };
  fs.writeFileSync(file, JSON.stringify(normalized, null, 2) + '\n', 'utf8');
}

export function validateOverrides(overrides) {
  for (const [key, pin] of Object.entries(overrides.pins)) {
    if (!isKey(key)) throw new Error(`site-overrides.json 的 pin key 无效：${key}`);
    if (!pin || !PIN_CHANNELS.includes(pin.channel) || !pin.entry || typeof pin.entry !== 'object') {
      throw new Error(`site-overrides.json 的 pin 无效：${key}`);
    }
    const entry = pin.entry;
    if (entry.key !== key) throw new Error(`site-overrides.json 的 pin ${key} 条目的 key 不一致：${entry.key}`);
    if (!isKey(entry.key) || typeof entry.version !== 'string' || typeof entry.sha256 !== 'string' || typeof entry.url !== 'string') {
      throw new Error(`site-overrides.json 的 pin ${key} 缺少必要字段（key/version/sha256/url）`);
    }
    if (!categoryAllowed(pin.channel, entry.category)) {
      throw new Error(`site-overrides.json 的 pin ${key} 分类 ${entry.category} 不在 ${pin.channel} 频道发布白名单`);
    }
  }
  for (const key of overrides.hidden) {
    if (!isKey(key)) throw new Error(`site-overrides.json 的 hidden key 无效：${key}`);
  }
  const overlap = overrides.hidden.filter(k => Object.prototype.hasOwnProperty.call(overrides.pins, k));
  if (overlap.length) throw new Error(`site-overrides.json 同时 pin 和 hide 了：${overlap.join(', ')}`);
}

/** 发布构建时需要跳过的所有 key（被钉住或下线的站点不再参与上游清单校验与输出）。 */
export function overrideKeySet(overrides) {
  return new Set([...Object.keys(overrides.pins), ...overrides.hidden]);
}

/**
 * 把 pins / hidden 应用到已生成的频道索引上（就地返回新对象，不改入参）。
 * - 所有频道先移除 hidden 与已 pin 的 key；
 * - 再按 pin.channel 把快照条目追加回对应频道（即使上游已删除该站点也保留）。
 */
export function applyOverrides(indexes, overrides) {
  const hidden = new Set(overrides.hidden);
  const pinned = new Set(Object.keys(overrides.pins));
  const pinsByChannel = new Map();
  for (const [key, pin] of Object.entries(overrides.pins)) {
    if (hidden.has(key)) continue; // hidden 优先
    if (!pinsByChannel.has(pin.channel)) pinsByChannel.set(pin.channel, []);
    pinsByChannel.get(pin.channel).push(pin.entry);
  }
  const out = {};
  for (const [channel, index] of Object.entries(indexes)) {
    const sources = (index.sources || []).filter(entry => !hidden.has(entry.key) && !pinned.has(entry.key));
    const extra = pinsByChannel.get(channel) || [];
    out[channel] = { ...index, sources: [...sources, ...extra.map(entry => ({ ...entry }))] };
  }
  return out;
}
