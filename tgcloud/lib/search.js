import { fetch, kv, cache } from 'sdk';
import { scope, matchesDomain, secondary } from './sources.js';
import { reference } from './reference.js';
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

// Tavily supplies RFC 1123 news timestamps. Display dates in UTC consistently.
/** @param {unknown} value */
function newsDate(value) {
  if (typeof value !== 'string') return undefined;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return undefined;
  const [year,month,day] = new Date(time).toISOString().slice(0,10).split('-');
  return [day,month,year].join('.');
}

/** @param {Mode} mode @param {string} query @param {string} key */
async function lookup(mode, query, key) {
  const request = mode === 'web' ? scope(query) : {query};
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query:request.query, search_depth: 'basic', max_results: 20,
      topic: mode === 'news' ? 'news' : 'general',
      ...(mode === 'web' && { include_favicon: true }),
      ...(mode === 'news' && { time_range: 'week' }),
      ...(mode === 'img' && { include_images: true }),
      ...(request.domains && { include_domains: request.domains }),
      ...(mode === 'video' && { include_domains: videoDomains })
    })
  });
  if (!res.ok) throw new Error('Search unavailable');
  const data = await res.json();
  if (!data || typeof data !== 'object') throw new Error('Invalid search response');
  const list = mode === 'img' ? 'images' in data && data.images : 'results' in data && data.results;
  if (!Array.isArray(list)) throw new Error('Missing results');

  return list;
}

/** @param {Mode} mode @param {string} query @param {any[]} list @param {string[]} [domains] */
function format(mode, query, list, domains) {
  /** @type {Array<import('@grammyjs/types').InlineQueryResultArticle | import('@grammyjs/types').InlineQueryResultPhoto>} */
  const results = [];
  const seen = new Set();
  const candidates = list.slice(0, 20).filter(item => !domains ||
    (matchesDomain(item?.url,domains) && !/%(?:0a|0d|00|20%20)/i.test(item.url)));
  const ordered = mode === 'web' || mode === 'news' ? rank(query, candidates.filter(item =>
    sourceHost(item?.url) && typeof item.title === 'string' && !/^https?:\/\//i.test(item.title)
  ), mode === 'news') : candidates;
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
    const date = mode === 'news' ? newsDate(item.published_date) : undefined;
    const raw = typeof item.content === 'string' ? item.content : '';
    const price = mode === 'web' && /купить|цена|заказать|стоимость/i.test(title)
      ? raw.match(/(?:цена|стоимость)\s*[:–—-]?\s*((?:от )?\d[\d \u00a0]*(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|€|\$))/i)?.[1] : undefined;
    const heading = mode === 'news' && title.toLowerCase().endsWith(sourceHost(url))
      ? title.replace(/(?:: [^:]{1,32}){2,}$/, '') : title;
    const result = card(mode + '-' + results.length, heading, excerpt(raw,title,query), url, mode, {date,price});
    if (!result) continue;
    if (mode === 'web' && sourceHost(item.favicon) && item.favicon.startsWith('https://')) {
      result.thumbnail_url = item.favicon;
    }
    if (mode === 'video' && /^(?:www\.|m\.)?(?:youtube\.com|youtu\.be)$/.test(sourceHost(url))) {
      const videoId = /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})(?:[?&#/]|$)/.exec(url)?.[1];
      if (videoId) result.thumbnail_url = 'https://i.ytimg.com/vi/' + videoId + '/mqdefault.jpg';
    }
    seen.add(url);
    // Inline rich media requires an existing Telegram file_id. Only the photo
    // result type accepts an external JPEG. Other formats keep the linked card.
    if (mode === 'img' && /\.jpe?g(?:[?#]|$)/i.test(url)) {
      results.push({
        type: 'photo', id: result.id, photo_url: url, thumbnail_url: url,
        title: result.title, caption: result.title, caption_entities: [{type:'text_link', offset:0, length:result.title.length, url}]
      });
    } else {
      results.push(result);
    }
  }
  return results;
}

// Ask Wikidata for the publisher only on short navigational queries.
/** @param {string} query */
function productName(query) {
  const match = /^(?:скачать|документация|download|docs|documentation) (.+)$|^(.+) (?:docs|documentation|download)$/i.exec(query);
  if (!match) return '';
  return match[1] || match[2];
}

/** @param {Mode} mode @param {string} query @param {number} page @param {number} userId */
export async function search(mode, query, page, userId) {
  const slot = 'last:rank2:' + mode + ':' + userId;
  const hit = await cache.get(slot).catch(() => null);
  if (hit && typeof hit === 'object' && 'query' in hit && hit.query === query &&
      'results' in hit && Array.isArray(hit.results)) {
    return { results: hit.results.slice((page - 1) * 10, page * 10), more: page === 1 && hit.results.length > 10 };
  }
  // An expired or superseded continuation must never consume another credit.
  if (page > 1) return { results: [] };
  const count = await cache.incr('search:' + userId, 1, { ttl: 60 });
  if (count > 10) return { limited: 'Попробуйте через минуту' };
  const policy = mode === 'web' ? scope(query) : null;
  const product = policy && !policy.domains ? productName(query) : '';
  // For a multi-word documentation query, a publisher match alone is
  // insufficient. Require the page title to match the remaining words.
  const [subject,...qualifiers] = product.split(' ');
  const [referenceHit, web] = await Promise.all([
    mode === 'web' && !policy?.domains ? reference(subject || query).catch(() => null) : null,
    provider(mode, query).catch(() => null)
  ]);
  const wiki = product ? null : referenceHit?.result;
  const list = web?.results ?? [];
  const results = format(mode, policy?.query ?? query, list, policy?.domains);
  if (product && referenceHit?.site) {
    const site = referenceHit.site;
    const host = sourceHost(referenceHit.website);
    const download = /(?:^| )(скачать|download)(?: |$)/i.test(query);
    const otherScript = /[^\p{Script=Cyrillic}\p{Script=Latin}\P{L}]/u;
    const index = results.findIndex(row => {
      const domain = row.description?.split(' · ')[0];
      if (!domain || !(domain === host || domain.endsWith('.'+host))) return false;
      const title = row.title ?? '';
      if (download && !/скача|загруз|download/i.test(title)) return false;
      if (!otherScript.test(query) && otherScript.test(title)) return false;
      const tokens = new Set(title.toLowerCase().match(/[\p{L}\d]+/gu));
      return qualifiers.every(word=>tokens.has(word.toLowerCase()));
    });
    if (index >= 0) results.unshift(...results.splice(index,1));
    else if (!qualifiers.length) results.unshift(site);
    results.splice(20);
  }
  if (policy && !wiki && !results.length && !policy.domains && !/[@&=:]/.test(query)) {
    const backup = await secondary(query).catch(() => []);
    results.push(...format('web',query,backup));
  }
  if (!wiki && !results.length && !web) throw new Error('Search unavailable');
  if (!wiki && !results.length && web?.limited) return { limited: web.limited };
  if (wiki) {
    // Replace the matching encyclopedia result without hiding unrelated pages.
    const normalized = (/** @type {string} */ title) =>
      title.toLowerCase().split(/ [—–-] /)[0].split(/[^\p{L}\d]+/u).filter(Boolean).sort().join(' ');
    const site = referenceHit?.site;
    for (let i = results.length - 1; i >= 0; i--) {
      const row = results[i];
      const sameTitle = normalized(row.title ?? '') === normalized(wiki.title);
      const sameSite = site && row.description?.split(' · ')[0] === site.description;
      if (sameTitle && (sameSite || row.description?.includes('wikipedia.org'))) results.splice(i,1);
    }
    results.unshift(wiki);
    if (site) results.splice(/официальный сайт|official website/i.test(query) ? 0 : 1,0,site);
    results.splice(20);
  }
  // Telegram cache values are capped at 64 KB. Keep the first page usable on failure.
  const stored = await cache.set(slot, { query, results }, { ttl: 600 }).catch(() => false);
  return { results: results.slice(0, 10), more: stored && results.length > 10 };
}

/** @param {Mode} mode @param {string} query */
async function provider(mode, query) {
  const key = await kv.get('tavily.key');
  if (typeof key !== 'string' || !key) throw new Error('Search not configured');
  const month = new Date().toISOString().slice(0, 7);
  const used = await kv.incr('budget:' + month, 1);
  if (used > monthlyLimit) return { limited: 'Месячный лимит исчерпан' };
  return { results: await lookup(mode, query, key) };
}
