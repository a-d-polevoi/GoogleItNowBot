import { fetch, kv, cache } from 'sdk';
import { excerpt, rank } from './relevance.js';
import { card, sourceHost } from './card.js';

/** @typedef {'web'|'img'|'news'|'video'} Mode */
const videoDomains = ['youtube.com', 'youtu.be', 'rutube.ru', 'vimeo.com', 'vkvideo.ru'];
const monthlyLimit = 900;

/** @param {string} text */
export function parseQuery(text) {
  const full = text.trim().replace(/\s+/gu, ' ');
  const prefix = /^!(img|video|news)(?: |$)/i.exec(full);
  const mode = /** @type {Mode} */ (prefix?.[1].toLowerCase() ?? 'web');
  return { mode, query: full.slice(prefix?.[0].length ?? 0) };
}

/** @param {Mode} mode @param {string} query */
export function fallback(mode, query) {
  const tab = { web: '', img: '&tbm=isch', news: '&tbm=nws', video: '&tbm=vid' };
  const url = 'https://www.google.com/search?q=' + encodeURIComponent(query) + tab[mode];
  return card('google-' + mode, query, '', url);
}

/** @param {Mode} mode @param {string} query @param {string} key */
async function lookup(mode, query, key) {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query, search_depth: 'basic', max_results: 20,
      topic: mode === 'news' ? 'news' : 'general',
      ...(mode === 'web' && { include_favicon: true }),
      ...(mode === 'news' && { time_range: 'week' }),
      ...(mode === 'img' && { include_images: true }),
      ...(mode === 'video' && { include_domains: videoDomains })
    })
  });
  if (!res.ok) throw new Error('Search unavailable');
  const data = await res.json();
  if (!data || typeof data !== 'object') throw new Error('Invalid search response');
  const list = mode === 'img' ? 'images' in data && data.images : 'results' in data && data.results;
  if (!Array.isArray(list)) throw new Error('Missing results');

  /** @type {Array<import('@grammyjs/types').InlineQueryResultArticle | import('@grammyjs/types').InlineQueryResultPhoto>} */
  const results = [];
  const seen = new Set();
  const candidates = list.slice(0, 20);
  const ordered = mode === 'web' ? rank(query, candidates.filter(item =>
    sourceHost(item?.url) && typeof item.title === 'string' && !/^https?:\/\//i.test(item.title)
  )) : candidates;
  for (const item of ordered) {
    const url = typeof item === 'string' ? item : item?.url;
    if (typeof url !== 'string' || seen.has(url)) continue;
    if (mode === 'img' && !url.startsWith('https://')) continue;
    if (mode === 'video') {
      const host = url.split('/')[2]?.toLowerCase();
      if (!videoDomains.some(d => host === d || host?.endsWith('.' + d))) continue;
    }
    const title = mode === 'img' ? item.description || query : item.title;
    if (typeof title !== 'string') continue;
    const date = mode === 'news' && typeof item.published_date === 'string' ? item.published_date + ' · ' : '';
    const body = date + (typeof item.content === 'string' ? excerpt(item.content, title, query) : '');
    const result = card(mode + '-' + results.length, title, body, url, mode);
    if (!result) continue;
    if (mode === 'web' && sourceHost(item.favicon) && item.favicon.startsWith('https://')) {
      result.thumbnail_url = item.favicon;
    }
    seen.add(url);
    // Inline rich media requires an existing Telegram file_id. Only the photo
    // result type accepts an external JPEG. Other formats keep the linked card.
    if (mode === 'img' && /\.jpe?g(?:[?#]|$)/i.test(url)) {
      results.push({
        type: 'photo', id: result.id, photo_url: url, thumbnail_url: url,
        title: result.title, caption: result.title, reply_markup: result.reply_markup
      });
    } else {
      results.push(result);
    }
  }
  return results;
}

/** @param {Mode} mode @param {string} query @param {number} page @param {number} userId */
export async function search(mode, query, page, userId) {
  const slot = 'last:v2:' + mode + ':' + userId;
  const hit = await cache.get(slot).catch(() => null);
  if (hit && typeof hit === 'object' && 'query' in hit && hit.query === query &&
      'results' in hit && Array.isArray(hit.results)) {
    return { results: hit.results.slice((page - 1) * 10, page * 10), more: page === 1 && hit.results.length > 10 };
  }
  // An expired or superseded continuation must never consume another credit.
  if (page > 1) return { results: [] };
  const key = await kv.get('tavily.key');
  if (typeof key !== 'string' || !key) throw new Error('Search not configured');
  const count = await cache.incr('search:' + userId, 1, { ttl: 60 });
  if (count > 10) return { limited: 'Попробуйте через минуту' };
  const month = new Date().toISOString().slice(0, 7);
  const used = await kv.incr('budget:' + month, 1);
  if (used > monthlyLimit) return { limited: 'Месячный лимит исчерпан' };

  const results = await lookup(mode, query, key);
  // Telegram cache values are capped at 64 KB. Keep the first page usable on failure.
  const stored = await cache.set(slot, { query, results }, { ttl: 600 }).catch(() => false);
  return { results: results.slice(0, 10), more: stored && results.length > 10 };
}
