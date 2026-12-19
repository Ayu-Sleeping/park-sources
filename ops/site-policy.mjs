// 发布侧白名单：与 Jvine SiteCatalogPolicy 同一口径（只约束 dist / 报告产物，不裁剪本地 assets 清单）。
// 站点频道只保留：视频族(jav/adult/anime/aiDrama/shortvideo/recording/live)、漫画同人(doujin)、小说(novel)、订阅动态(feed)；
// 资料频道(metadata)全部保留；reverse-search 频道已停用，不再发布。

export const ALLOWED_SOURCE_CATEGORIES = new Set([
  'jav', 'adult', 'anime', 'aidrama',
  'shortvideo', 'recording', 'live',
  'doujin', 'novel', 'feed',
]);

export const PUBLISHED_CHANNELS = ['sources', 'metadata'];

/** 频道条目的分类是否准入；分类匹配前统一 trim().toLowerCase()，与宿主同规则。 */
export function categoryAllowed(channel, category) {
  if (channel === 'metadata') return true;
  if (channel !== 'sources') return false;
  const normalized = String(category ?? '').trim().toLowerCase();
  return normalized.length > 0 && ALLOWED_SOURCE_CATEGORIES.has(normalized);
}
