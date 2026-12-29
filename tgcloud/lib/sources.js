import { fetch, cache } from 'sdk';
import { card, sourceHost } from './card.js';

// Scope only navigational searches. A review or comparison needs independent sources.
const publishers = [
  {name:/^(?:mozilla )?firefox$/, download:['Скачать Firefox · выбор платформы и языка','https://www.firefox.com/ru/download/all/'], domains:['firefox.com','mozilla.org']},
  {name:/^(?:google )?chrome$/, domains:['google.com']},
  {name:/^git$/, docs:['Git · документация','https://git-scm.com/doc'], domains:['git-scm.com']},
  {name:/^python(?: [23])?$/, download:['Скачать Python','https://www.python.org/downloads/'], domains:['python.org']},
  {name:/^node(?:\.?js)?$/, docs:['Node.js · документация','https://nodejs.org/api/'], domains:['nodejs.org']},
  {name:/^react(?:\.?js)?$/, domains:['react.dev']},
  {name:/^telegram bot api$/, docs:['Telegram Bot API · документация','https://core.telegram.org/bots/api'], domains:['core.telegram.org']},
  {name:/^(?:telegram|телеграм)$/, domains:['telegram.org']},
  {name:/^(?:visual studio code|vs ?code)$/, download:['Скачать Visual Studio Code','https://code.visualstudio.com/Download'], domains:['code.visualstudio.com']},
  {name:/^docker$/, docs:['Docker · документация','https://docs.docker.com/'], domains:['docker.com']},
  {name:/^ubuntu$/, domains:['ubuntu.com']},
  {name:/^vlc$/, domains:['videolan.org']},
  {name:/^obs(?: studio)?$/, domains:['obsproject.com']},
  {name:/^blender$/, domains:['blender.org']},
  {name:/^7-?zip$/, domains:['7-zip.org']},
  {name:/^rust$/, domains:['rust-lang.org']},
  {name:/^postgresql$/, domains:['postgresql.org']},
  {name:/^typescript$/, domains:['typescriptlang.org']}
];

/** @param {string} query */
export function scope(query) {
  const site = /(?:^|\s)site:((?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,})(?=\s|$)/i.exec(query);
  if (site) {
    const domain = site[1].toLowerCase();
    return {query:query.replace(site[0],' ').trim() || domain,domains:[domain]};
  }
  if (/^(?:официальный )?курс .+ (?:цб(?: рф)?|банка россии)$/i.test(query)) {
    return {query,domains:['cbr.ru'],currency:query.toLowerCase().split('курс ')[1].split(/ (?:цб|банка)/)[0]};
  }
  const action = /(?:^|\s)(?:скачать|установить|установка|документация|официальный сайт|download|install|docs|documentation)(?=\s|$)/i;
  if (!action.test(query)) return {query};
  const subject = query.toLowerCase().replace(action,' ').trim()
    .replace(/^(?:как |how to )/,'').replace(/ (?:для |на |for |on )?(?:windows|linux|macos|android|ios)(?: \d+)?\??$/,'')
    .replace(/\s+/g,' ').trim();
  const publisher = publishers.find(p=>p.name.test(subject));
  const page = /(?:^| )(скачать|download)(?: |$)/i.test(query) ? publisher?.download
    : /(?:^| )(docs|documentation|документация)(?: |$)/i.test(query) ? publisher?.docs : undefined;
  return {query, domains:publisher?.domains, page:/windows|linux|macos|android|ios/i.test(query) ? undefined : page};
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

/** @type {Map<string,string>} */
const currencies = new Map([
  ['евро','EUR'],['доллара','USD'],['доллара сша','USD'],['юаня','CNY'],
  ['фунта','GBP'],['иены','JPY'],['тенге','KZT'],['лиры','TRY']
]);

/** @param {string} currency */
async function rate(currency) {
  const code = currencies.get(currency) ?? currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return null;
  const slot = 'cbr:daily';
  let xml = await cache.get(slot).catch(() => null);
  if (typeof xml !== 'string') {
    const response = await fetch('https://www.cbr.ru/scripts/XML_daily.asp');
    if (!response.ok) return null;
    xml = await response.text();
    if (typeof xml !== 'string' || !xml.includes('</ValCurs>')) return null;
    await cache.set(slot, xml, {ttl:900}).catch(() => false);
  }
  // The XML uses Windows-1251. Only read ASCII fields, including the nominal.
  const date = /<ValCurs Date="(\d{2}\.\d{2}\.\d{4})"/.exec(xml)?.[1];
  const row = xml.split('</Valute>').find(part=>part.includes('<CharCode>'+code+'</CharCode>'));
  const nominal = /<Nominal>(\d+)<\/Nominal>/.exec(row ?? '')?.[1];
  const value = /<Value>(\d+,\d+)<\/Value>/.exec(row ?? '')?.[1];
  if (!date || !nominal || !value) return null;
  return card('rate-'+code, nominal+' '+code+' = '+value+' ₽', '', 'https://www.cbr.ru/currency_base/daily/', 'web', {date});
}

/** @param {ReturnType<typeof scope>} policy */
export async function direct(policy) {
  if (policy.page) return card('official',policy.page[0],'',policy.page[1]);
  if (policy.currency) return rate(policy.currency);
  return null;
}
