import { fetch, kv } from 'sdk';
/** @typedef {import('./search.js').Mode} Mode */
export const videoDomains = ['youtube.com', 'youtu.be', 'rutube.ru', 'vimeo.com', 'vkvideo.ru'];
const monthlyLimit = 900;

/** @param {unknown} url */
export function sourceHost(url) {
  if (typeof url !== 'string' || url.length > 2048 || /[\s\\\x00-\x1f]/u.test(url)) return '';
  const host = /^https?:\/\/([a-z0-9.-]+)(?:[/?#]|$)/i.exec(url)?.[1];
  return host?.includes('.') ? host.toLowerCase().replace(/^www\./, '') : '';
}

/** @param {string} query */
export function scope(query) {
  const site = /(?:^|\s)site:((?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,})(?=\s|$)/i.exec(query);
  if (site) {
    const domain = site[1].toLowerCase().replace(/^www\./, '');
    return { query: query.replace(site[0], ' ').trim() || domain, domains: [domain] };
  }
  const match =
    /^(скачать|документация|download|docs|documentation) (.+)$|^(.+) (docs|documentation|download)$/i.exec(
      query,
    );
  if (!match) return { query };
  const action = match[1] || match[4];
  return { query, product: match[2] || match[3], download: /^(скачать|download)$/i.test(action) };
}

/** @param {unknown} url @param {string[]} domains */
export function matchesDomain(url, domains) {
  const host = sourceHost(url);
  return domains.some((domain) => host === domain || host.endsWith('.' + domain));
}

/** @param {unknown} chunks */
function flatten(chunks) {
  return Array.isArray(chunks)
    ? chunks.map((chunk) => (typeof chunk?.value === 'string' ? chunk.value : '')).join('')
    : '';
}

/** @param {string} query */
export async function secondary(query) {
  const response = await fetch('https://api.mwmbl.org/search/?s=' + encodeURIComponent(query), {
    headers: { 'User-Agent': 'GoogleItNowBot/1.0 (https://t.me/GoogleItNowBot)' },
  });
  if (!response.ok) return [];
  const data = await response.json();
  if (!Array.isArray(data)) return [];
  // Mwmbl can return partial matches even when the main subject is missing.
  const terms = query.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
  if (!terms.length) return [];
  return data
    .map((hit) => ({
      url: hit?.url,
      title: flatten(hit?.title),
      content: flatten(hit?.extract),
    }))
    .filter((hit) => {
      if (!sourceHost(hit.url) || !hit.title) return false;
      const tokens = new Set((hit.title + ' ' + hit.content).toLowerCase().match(/[\p{L}\d]+/gu));
      const title = new Set(hit.title.toLowerCase().match(/[\p{L}\d]+/gu));
      return terms.some((t) => title.has(t)) && terms.every((t) => tokens.has(t));
    });
}

/** @param {Mode} mode @param {ReturnType<typeof scope>} request @param {string} key */
async function lookup(mode, request, key) {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: request.query,
      search_depth: 'basic',
      max_results: 20,
      topic: mode === 'news' ? 'news' : 'general',
      ...(mode === 'web' && { include_favicon: true }),
      ...(mode === 'news' && { time_range: 'week' }),
      ...(mode === 'img' && { include_images: true }),
      ...(request.domains && { include_domains: request.domains }),
      ...(mode === 'video' && { include_domains: videoDomains }),
    }),
  });
  if (!res.ok) throw new Error('Search unavailable');
  const data = await res.json();
  if (!data || typeof data !== 'object') throw new Error('Invalid search response');
  const list = mode === 'img' ? 'images' in data && data.images : 'results' in data && data.results;
  if (!Array.isArray(list)) throw new Error('Missing results');

  return list;
}

/** @param {Mode} mode @param {ReturnType<typeof scope>} request */
export async function provider(mode, request) {
  const key = await kv.get('tavily.key');
  if (typeof key !== 'string' || !key) throw new Error('Search not configured');
  const month = new Date().toISOString().slice(0, 7);
  const used = await kv.incr('budget:' + month, 1);
  if (used > monthlyLimit) return { limited: 'Месячный лимит исчерпан' };
  return { results: await lookup(mode, request, key) };
}
