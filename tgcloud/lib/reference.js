import { cache, fetch } from 'sdk';
import { sourceHost } from './sources.js';
import { excerpt, sentences } from './text.js';

const wikidata = 'https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&';
const headers = { 'User-Agent': 'GoogleItNowBot/1.0 (https://t.me/GoogleItNowBot)' };

/** @param {string} url @returns {Promise<any>} */
async function read(url) {
  const response = await fetch(url, { headers });
  if (!response.ok) throw Error('Reference source unavailable');
  return response.json();
}

/** @param {any} date */
function dateText(date) {
  const match = /^\+(\d{4})-(\d\d)-(\d\d)T/.exec(date?.time);
  if (!match || date.precision < 9 || !date.calendarmodel?.endsWith('/Q1985727')) return '';
  const [, year, month, day] = match;
  const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(
    ' ',
  );
  return date.precision >= 11 && months[+month - 1] ? +day + ' ' + months[+month - 1] + ' ' + year : year;
}

/** @typedef {{facts: [string,string][], person: boolean, website?:string}} Details */
/** @param {string} id @returns {Promise<Details>} */
async function details(id) {
  const key = 'entity:2:' + id;
  const hit = await cache.get(key).catch(() => null);
  if (hit) return /** @type {Details} */ (hit);
  const claims = (await read(wikidata + 'props=claims&ids=' + id)).entities[id].claims;
  /** @param {string} prop @returns {any[]} */
  function values(prop) {
    const rows = claims[prop] ?? [];
    const rank = rows.some((/** @type {any} */ r) => r.rank === 'preferred') ? 'preferred' : 'normal';
    return rows
      .filter((/** @type {any} */ r) => r.rank === rank && !r.qualifiers?.P582)
      .map((/** @type {any} */ r) => r.mainsnak.datavalue?.value)
      .filter(Boolean);
  }
  const person = values('P31').some((v) => v.id === 'Q5');
  const founded = dateText(values('P571')[0]);
  const fields = person
    ? { P19: 'Место рождения', P800: 'Известные работы', P106: 'Род занятий' }
    : founded || values('P159').length
      ? { P159: 'Штаб-квартира', P112: 'Основатели', P452: 'Отрасль' }
      : { P17: 'Страна', P50: 'Автор', P178: 'Разработчик' };
  const groups = Object.entries(fields).map(([prop, label]) => ({
    label,
    ids: values(prop)
      .map((v) => v.id)
      .filter((k) => /^Q\d+$/.test(k))
      .slice(0, 3),
  }));
  const ids = groups.flatMap((g) => g.ids);
  const labels = ids.length
    ? (await read(wikidata + 'props=labels&languages=ru%7Cen&ids=' + ids.join('%7C'))).entities
    : {};
  /** @type {Details} */
  const info = { person, facts: [] };
  const date = person ? dateText(values('P569')[0]) : founded;
  if (date) info.facts.push([person ? 'Дата рождения' : 'Основание', date]);
  for (const { label, ids } of groups) {
    const names = ids
      .map((k) => labels[k]?.labels?.ru?.value || labels[k]?.labels?.en?.value)
      .filter(Boolean);
    if (names.length && info.facts.length < 3) info.facts.push([label, names.join(', ')]);
  }
  const site = values('P856')[0];
  if (!person && sourceHost(site) && site.startsWith('https://')) info.website = site;
  await cache.set(key, info, { ttl: 86400 }).catch(() => false);
  return info;
}

/** @param {string} text @returns {string[]} */
function tokens(text) {
  return (
    text
      .toLowerCase()
      .replace(/ё/g, 'е')
      .match(/[\p{L}\d+#]+/gu) ?? []
  );
}

/** @param {string} query */
export async function reference(query) {
  const subject = query
    .replace(/(?:^|\s)(?:официальный сайт|official website)(?:\s|$)/i, ' ')
    .trim()
    .replace(/^(?:кто (?:такой |такая )?|что такое |who is |what is )/i, '')
    .replace(/\?$/, '')
    .trim();
  const parts = tokens(subject);
  if (
    subject.length < 3 ||
    parts.length > 5 ||
    !parts.length ||
    /[@/:=]|^(?:как |где |купить |скачать |how )/i.test(subject)
  )
    return null;
  const lang = /^(who is|what is) /i.test(query) ? 'en' : 'ru';
  const base = 'https://' + lang + '.wikipedia.org';
  const data = await read(
    base +
      '/w/api.php?action=query&generator=search&gsrlimit=3&gsrsearch=' +
      encodeURIComponent(subject) +
      '&prop=extracts%7Cpageprops%7Cpageimages&exlimit=3&exintro=1&explaintext=1&exchars=1200&piprop=thumbnail&pithumbsize=144&format=json&formatversion=2',
  );
  const pages = /** @type {any[]} */ (data.query?.pages ?? []);
  const page = pages
    .sort((a, b) => a.index - b.index)
    .find((p) => {
      if (!p.extract || p.pageprops?.disambiguation !== undefined) return false;
      const name = tokens(p.title);
      if (name.join(' ') === parts.join(' ')) return true;
      return (
        parts.length > 1 &&
        p.title.includes(',') &&
        name.length <= parts.length + 1 &&
        parts.every((t) => name.includes(t))
      );
    });
  if (!page) return null;
  const id = page.pageprops?.wikibase_item;
  const info = /^Q\d+$/.test(id) ? await details(id).catch(() => null) : null;
  const title = info?.person ? page.title.replace(/^([^,]+), (.+)$/, '$2 $1') : page.title;
  const intro = page.extract.replace(/\u0301/g, '').replace(/\s*\([^()\n]{1,200}\)(?= [—–])/g, '');
  const first = sentences(intro)[0];
  const summary = excerpt(first, title, subject);
  if (!summary && !info?.facts.length && !info?.website) return null;
  const url = base + '/wiki/' + encodeURIComponent(page.title.replace(/ /g, '_'));
  /** @type {import('./relevance.js').Page} */
  const article = {
    title,
    url,
    snippet: summary,
    content: '',
    meta: {
      facts: info?.facts,
      entity: info?.facts.length ? id : undefined,
      website: info?.website,
      wiki: true,
    },
  };
  if (sourceHost(page.thumbnail?.source).endsWith('.wikimedia.org')) article.favicon = page.thumbnail.source;
  const site = info?.website
    ? { title: title + ' · Официальный сайт', url: info.website, content: '', snippet: '' }
    : null;
  return { article, site };
}
