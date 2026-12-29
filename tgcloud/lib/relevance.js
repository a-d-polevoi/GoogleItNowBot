import { matchesDomain, sourceHost, videoDomains } from './sources.js';
import { excerpt, words, terms } from './text.js';

/**
 * @typedef {object} Page
 * @property {string} url
 * @property {string} title
 * @property {string} content
 * @property {string} snippet
 * @property {string} [favicon]
 * @property {number} [score]
 * @property {string} [published_date]
 * @property {{facts?: [string,string][], entity?: string, website?:string, wiki?:boolean}} [meta]
 */

/** @param {import('./search.js').Mode} mode
 * @param {ReturnType<typeof import('./sources.js').scope>} request
 * @param {any[]} list */
export function prepare(mode, request, list) {
  const { query, domains } = request;
  /** @type {Page[]} */
  const pages = [];
  const seen = new Set();
  for (const raw of list.slice(0, 20)) {
    const item = typeof raw === 'string' ? { url: raw } : raw;
    const url = item?.url;
    if (!sourceHost(url) || /%(?:0a|0d|00)/i.test(url)) continue;
    const key = mode === 'web' || mode === 'news' ? canonical(url) : url;
    if (seen.has(key)) continue;
    if (domains && !matchesDomain(url, domains)) continue;
    if (mode === 'video' && !matchesDomain(url, videoDomains)) continue;
    if (mode === 'img' && !url.startsWith('https://')) continue;
    const title = mode === 'img' ? item.description || query : item.title;
    if (typeof title !== 'string' || !title.trim() || title.length > 512 || /^https?:\/\//i.test(title))
      continue;
    const content = typeof item.content === 'string' ? item.content : '';
    pages.push({
      url,
      title,
      content,
      snippet: excerpt(content, title, query),
      favicon: item.favicon,
      published_date: item.published_date,
      score: Number.isFinite(item.score) ? item.score : undefined,
    });
    seen.add(key);
  }
  const documentation = request.download ? undefined : request.product;
  return mode === 'web' || mode === 'news' ? rank(query, pages, mode === 'news', documentation) : pages;
}

/** @param {string} url */
function canonical(url) {
  const [path, params] = url.split('#')[0].split('?');
  const useful = params
    ?.split('&')
    .filter((p) => !/^(?:utm_\w+|gclid|fbclid|yclid)=/i.test(p))
    .join('&');
  return path.replace(/\/$/, '') + (useful ? '?' + useful : '');
}

// Prefer Russian and Latin-script results for the bot's default audience.
// Keep other scripts eligible when the user searched in that script.
const otherScript = /[^\p{Script=Cyrillic}\p{Script=Latin}\P{L}]/u;

/** @param {string} query @param {string} title */
function readable(query, title) {
  return otherScript.test(query) || !otherScript.test(title);
}

/** @param {string} query @param {Page[]} hits @param {string} [documentation] */
export function rank(query, hits, news = false, documentation) {
  const subject = words(documentation ?? '').join(' ');
  const target = [...new Set(terms(query))];
  const pages = hits.map((hit) => {
    const title = new Set(words(hit.title));
    const evidence = new Set([...title, ...words(hit.content ?? '')]);
    return { hit, title, evidence };
  });
  // Smoothed inverse document frequency. A word votes once per document.
  const weights = target.map((term) => {
    const count = pages.filter((p) => p.evidence.has(term)).length;
    return { term, weight: Math.log((1 + pages.length) / (1 + count)) + 1 };
  });
  /** @param {Set<string>} tokens */
  const coverage = (tokens) => weights.reduce((sum, w) => (tokens.has(w.term) ? sum + w.weight : sum), 0);
  const ranked = pages.map(({ hit, title, evidence }) => ({
    hit,
    coverage: coverage(evidence),
    heading: coverage(title),
    readable: readable(query, hit.title),
    exact: Boolean(subject && hit.url.startsWith('https://') && words(hit.title).join(' ') === subject),
    published: news ? Date.parse(hit.published_date ?? '') || 0 : 0,
  }));
  // Stable comparisons keep provider order for ties. Never add unrelated
  // units (timestamps, provider scores and word frequencies) together.
  ranked.sort(
    (a, b) =>
      Number(b.exact) - Number(a.exact) ||
      b.coverage - a.coverage ||
      b.published - a.published ||
      b.heading - a.heading ||
      Number(b.readable) - Number(a.readable) ||
      Number(Boolean(b.hit.snippet)) - Number(Boolean(a.hit.snippet)) ||
      (b.hit.score ?? 0) - (a.hit.score ?? 0),
  );

  const copies = new Set();
  return ranked.flatMap(({ hit }) => {
    const copy = hit.snippet && JSON.stringify([words(hit.title), hit.snippet]);
    if (copy && copies.has(copy)) return [];
    if (copy) copies.add(copy);
    return [hit];
  });
}

/** @param {string} title */
function normalized(title) {
  return words(title.split(/ [—–-] /)[0])
    .sort()
    .join(' ');
}

/** @param {Page[]} pages
 * @param {NonNullable<Awaited<ReturnType<typeof import('./reference.js').reference>>>} info
 * @param {ReturnType<typeof import('./sources.js').scope>} request */
export function mergeReference(pages, { article, site }, { query, product, download }) {
  const domain = sourceHost(site?.url);
  const remaining = pages.filter((page) => {
    if (site && canonical(page.url) === canonical(site.url)) return false;
    if (product) return true;
    return (
      canonical(page.url) !== canonical(article.url) &&
      !(matchesDomain(page.url, ['wikipedia.org']) && normalized(page.title) === normalized(article.title))
    );
  });
  if (product) {
    if (!site) return pages;
    const official = remaining.find(
      (page) =>
        matchesDomain(page.url, [domain]) &&
        (!download || /скача|загруз|download/i.test(page.title)) &&
        readable(query, page.title),
    );
    if (!official) return [site, ...remaining];
    return [official, ...remaining.filter((page) => page !== official)];
  }
  if (!site) return [article, ...remaining];
  return /официальный сайт|official website/i.test(query)
    ? [site, article, ...remaining]
    : [article, site, ...remaining];
}
