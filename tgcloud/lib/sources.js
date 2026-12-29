import { fetch } from 'sdk';
import { sourceHost } from './card.js';

/** @param {string} query */
export function scope(query) {
  const site = /(?:^|\s)site:((?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,})(?=\s|$)/i.exec(query);
  if (site) {
    const domain = site[1].toLowerCase().replace(/^www\./,'');
    return {query:query.replace(site[0],' ').trim() || domain,domains:[domain]};
  }
  return {query};
}

/** @param {unknown} url @param {string[]} domains */
export function matchesDomain(url, domains) {
  const host = sourceHost(url);
  return domains.some(domain => host === domain || host.endsWith('.'+domain));
}

/** @param {unknown} chunks */
function flatten(chunks) {
  return Array.isArray(chunks) ? chunks.map(chunk => typeof chunk?.value === 'string' ? chunk.value : '').join('') : '';
}

/** @param {string} query */
export async function secondary(query) {
  const response = await fetch('https://api.mwmbl.org/search/?s='+encodeURIComponent(query), {
    headers:{'User-Agent':'GoogleItNowBot/1.0 (https://t.me/GoogleItNowBot)'}
  });
  if (!response.ok) return [];
  const data = await response.json();
  if (!Array.isArray(data)) return [];
  // Mwmbl can return partial matches even when the main subject is missing.
  const terms = query.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
  if (!terms.length) return [];
  return data.map(hit => ({
    url:hit?.url, title:flatten(hit?.title), content:flatten(hit?.extract)
  })).filter(hit => {
    if (!sourceHost(hit.url) || !hit.title) return false;
    const tokens = new Set((hit.title+' '+hit.content).toLowerCase().match(/[\p{L}\d]+/gu));
    const title = new Set(hit.title.toLowerCase().match(/[\p{L}\d]+/gu));
    return terms.some(t=>title.has(t)) && terms.every(t=>tokens.has(t));
  });
}
