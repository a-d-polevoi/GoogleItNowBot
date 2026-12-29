import { cache } from 'sdk';
import { scope, provider, secondary } from './sources.js';
import { reference } from './reference.js';
import { prepare, mergeReference } from './relevance.js';
import { card, render } from './card.js';

/** @typedef {'web'|'img'|'news'|'video'} Mode */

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

/** @param {Mode} mode @param {string} query @param {number} page @param {number} userId */
export async function search(mode, query, page, userId) {
  const slot = 'last:pages1:' + mode + ':' + userId;
  const hit = await cache.get(slot).catch(() => null);
  if (
    hit &&
    typeof hit === 'object' &&
    'query' in hit &&
    hit.query === query &&
    'results' in hit &&
    Array.isArray(hit.results)
  ) {
    return {
      results: hit.results.slice((page - 1) * 10, page * 10),
      more: page === 1 && hit.results.length > 10,
    };
  }
  // An expired or superseded continuation must never consume another credit.
  if (page > 1) return { results: [] };
  const count = await cache.incr('search:' + userId, 1, { ttl: 60 });
  if (count > 10) return { limited: 'Попробуйте через минуту' };
  const request = mode === 'web' ? scope(query) : { query };
  const unrestricted = mode === 'web' && !request.domains;
  const product = request.product;
  const [info, web] = await Promise.all([
    unrestricted ? reference(product || query).catch(() => null) : null,
    provider(mode, request).catch(() => null),
  ]);
  let pages = prepare(mode, request, web?.results ?? []);
  if (info) pages = mergeReference(pages, info, request);
  if (!pages.length && unrestricted && !/[@&=:]/.test(query)) {
    const backup = await secondary(query).catch(() => []);
    pages = prepare(mode, request, backup);
  }
  const results = render(mode, pages.slice(0, 20));
  if (!results.length && !web) throw new Error('Search unavailable');
  if (!results.length && web?.limited) return { limited: web.limited };
  // Telegram cache values are capped at 64 KB. Keep the first page usable on failure.
  const stored = await cache.set(slot, { query, results }, { ttl: 600 }).catch(() => false);
  return { results: results.slice(0, 10), more: stored && results.length > 10 };
}
