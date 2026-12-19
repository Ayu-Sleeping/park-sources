// 统一构建发布索引（dist 与 ops/report 共用）：
//   - 频道仅 sources / metadata（reverse-search 已停用）
//   - 发布侧白名单裁剪（site-policy.mjs，与 Jvine 宿主同口径）
//   - 单站覆盖（overrides.mjs：pins 回滚 / hidden 下线）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PUBLISHED_CHANNELS, categoryAllowed } from './site-policy.mjs';
import { applyOverrides, loadOverrides, overrideKeySet, validateOverrides } from './overrides.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(here, '..');

export async function buildPublishedIndexes({ root = defaultRoot, commit, overridesFile } = {}) {
  const overrides = loadOverrides(overridesFile);
  validateOverrides(overrides);
  const skipped = overrideKeySet(overrides);
  const { generateIndex } = await import(pathToFileURL(path.join(root, 'tools', 'publish_sources.mjs')).href);

  const localPath = path.join(root, 'assets', 'sources', 'index.json');
  const localIndex = JSON.parse(fs.readFileSync(localPath, 'utf8'));
  const channelOf = entry => (entry?.metadataOnly ? 'metadata' : entry?.reverseSearchOnly ? 'reverse-search' : 'sources');
  const excludedByPolicy = localIndex.sources
    .filter(entry => channelOf(entry) === 'sources' && !categoryAllowed('sources', entry.category))
    .map(entry => entry.key);

  const raw = {};
  for (const channel of PUBLISHED_CHANNELS) {
    raw[channel] = await generateIndex({
      root, commit, channel,
      filter: entry => categoryAllowed(channel, entry?.category) && !skipped.has(String(entry?.key ?? '')),
    });
  }
  const indexes = applyOverrides(raw, overrides);

  return {
    indexes,
    overrides,
    stats: {
      excludedByPolicy,
      hidden: [...overrides.hidden],
      pinned: Object.entries(overrides.pins).map(([key, pin]) => ({ key, channel: pin.channel, version: pin.entry.version })),
    },
  };
}
