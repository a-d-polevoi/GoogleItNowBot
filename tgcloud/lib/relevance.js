/** @param {string} text @returns {string[]} */
function words(text) {
  return text.toLowerCase().replace(/ё/g, 'е').replace(/\u0301/g, '')
    .match(/[\p{L}\d]+/gu) ?? [];
}

/** @param {string} text */
function terms(text) {
  return words(text).filter(w => !['кто','что','такой','такая','такое','это','как','где','в','на','и','the','is','what','who'].includes(w));
}

/** @param {string} text @param {string} title @param {string} query */
export function excerpt(text, title, query) {
  const clean = text
    .replace(/\u0301/g, '')
    .replace(/^ *#{1,6}\s+.*$/gm, '')
    .replace(/^ *(?:Image|Изображение) \d+:.*$/gim, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[?\s*править(?: код)?\s*\]|\[(?:\d+|\.{3}|…)\]|[*_]{2}|`/gi, '')
    .replace(/\s*\([^()\n]*(?:МФА:|о файле|встречается написание|произношение)[^()\n]*\)/gi, '')
    .replace(/https?:\/\/\S+|#{2,}[^#\n]*/gi, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  const target = terms(query);
  const titleKey = words(title).join(' ');
  const howTo = /^(как |how (to|do) )/i.test(query);
  let best = '', bestScore = -Infinity;
  for (const line of clean.split(/\n/)) {
    const paragraph = line.replace(/\s+/g,' ').trim();
    if (!paragraph || /^[|#]|^(?:Содержание|Ответ на вопрос|Читайте также|Перейти к|В Википедии есть статьи|Cookie|Войти|Регистрация|Меню|Поделиться)(?:\s|$)/i.test(paragraph)) continue;
    for (const part of paragraph.split(/(?<=[.!?])\s+(?=[\p{Lu}\d])/u)) {
      const key = words(part).join(' ');
      if (!key || key === titleKey || (key.length < 45 && titleKey.startsWith(key + ' '))) continue;
      const tokens = key.split(' ');
      const matches = target.filter(t => tokens.includes(t)).length;
      const instruction = /^(?:[-•\d. ]+)?(?:скачайте|откройте|выполните|установите|запустите|перейдите|чтобы|для установки|download|open|run|install)\s/i.test(part);
      const score = matches * 2 + (/ — | является | is /i.test(part) ? 1 : 0)
        + (part.length >= 35 ? 2 : 0) + (/[.!?]$/.test(part) ? 1 : 0)
        + (howTo && instruction ? 3 : 0)
        - (/^что здесь происходит|^[-*] |--\w+.+--\w+/i.test(part) ? 2 : 0)
        - (part.length > 210 ? 3 : 0);
      if (score > bestScore) { best = part; bestScore = score; }
    }
  }
  return best;
}

/** @typedef {{url:string,title:string,content?:string,score?:number,favicon?:string,published_date?:string}} Hit */

/** @param {string} query @param {Hit[]} hits */
export function rank(query, hits) {
  const target = terms(query);
  const intent = words(query);
  const russian = /[а-яё]/i.test(query);
  const ranked = hits.map((hit, index) => {
    const host = hit.url.split('/')[2].toLowerCase().replace(/^www\./, '');
    const title = words(hit.title);
    const coverage = target.filter(t => title.includes(t) ||
      (t === 'установить' && title.includes('установка'))
    ).length / Math.max(1, target.length);
    const exact = coverage === 1 && target.length > 0;
    const wiki = /(^|\.)wikipedia\.org$/.test(host);
    // Keep provider confidence as the baseline. Reward direct answers to short
    // queries without preferring a generic biography on more specific searches.
    let score = (hit.score ?? 0.5) + coverage * 0.18 - index * 0.003;
    if (exact && title.length <= target.length + 1) score += 0.10;
    if (exact && wiki && !/^(как |how )/i.test(query)) score += 0.21;
    if (exact && /^(как |how )/i.test(query)) score += 0.10;
    if (exact && title.includes('официальный')) score += 0.08;
    if (russian && /[а-яё]/i.test(hit.title)) score += 0.04;
    if (target.includes(host.split('.')[0])) score += 0.10;
    if (title.some(t => /^(книг|скачать|купить|магазин|каталог|реферат|абсурдопедия|гороскоп)/.test(t)
        && !intent.some(i => i.startsWith(t.slice(0,4))))) score -= 0.4;
    if (/^(docs|developer|support|learn|help)\./.test(host) && /^(как |how )/i.test(query)) score += 0.13;
    if (/^(?:архивы|тег|метка|результаты поиска) /i.test(hit.title)) score -= 0.28;
    if (host.endsWith('.livejournal.com') && !intent.includes('livejournal')) score -= 0.12;
    if (/^(vk\.com|ok\.ru|pinterest\.com|t\.me)$/.test(host) && !intent.includes(host.split('.')[0])) score -= 0.14;
    if (!hit.content) score -= 0.06;
    return {hit, host, score};
  }).sort((a,b) => b.score - a.score);

  const hosts = new Set(), titles = new Set(), urls = new Set();
  /** @type {{hit: Hit, score: number}[]} */
  const unique = [];
  for (const {hit, host, score} of ranked) {
    const key = words(hit.title).join(' ');
    const [path, params] = hit.url.split('#')[0].split('?');
    const useful = params?.split('&').filter(p => !/^(?:utm_\w+|gclid|fbclid|yclid)=/i.test(p)).join('&');
    const url = path.replace(/\/$/, '') + (useful ? '?' + useful : '');
    if (urls.has(url) || (key.length > 12 && titles.has(key))) continue;
    urls.add(url);
    titles.add(key);
    unique.push({hit, score: score - (hosts.has(host) ? 0.12 : 0)});
    hosts.add(host);
  }
  return unique.sort((a,b) => b.score - a.score).map(entry => entry.hit);
}
