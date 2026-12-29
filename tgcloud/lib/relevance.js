/** @param {string} text @returns {string[]} */
function words(text) {
  return text.toLowerCase().replace(/ё/g, 'е').replace(/\u0301/g, '')
    .match(/[\p{L}\d]+/gu) ?? [];
}

/** @param {string} text */
function terms(text) {
  return words(text).filter(w => !['кто','что','такой','такая','такое','это','как','где','в','на','и','the','is','what','who'].includes(w));
}

/** @param {string} paragraph */
export function sentences(paragraph) {
  return paragraph.split(/(?<!\b[A-Z]\.)(?<!\s[А-Я]\.)(?<!\sг\.)(?<=[.!?])\s+(?=[\p{Lu}«])/u);
}

const promotion = /(?:посетите|попробуйте|выберите|купите|оформите) наш[а-яё]* |по промокоду |используйте промокод|sign up for free|try our /i;

/** @param {string} text @param {string} title @param {string} query */
export function excerpt(text, title, query) {
  const clean = text
    .replace(/\u0301/g, '')
    .replace(/^ *#{1,6}\s+.*$/gm, '')
    .replace(/^ *(?:Image|Изображение) \d+:.*$/gim, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[(?:\.{3}|…)\]/g, '\n')
    .replace(/\[?\s*править(?: код)?\s*\]|\[\d+\]|[*_]{2}|`/gi, '')
    .replace(/\s*\([^()\n]*(?:МФА:|о файле|встречается написание|произношение)[^()\n]*\)/gi, '')
    .replace(/#{2,}[^#\n]*/gi, '\n')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  const target = terms(query);
  const titleKey = words(title).join(' ');
  const howTo = /^(как |how (to|do) )/i.test(query);
  let best = '', bestScore = -Infinity;
  for (const line of clean.split(/\n/)) {
    const paragraph = line.replace(/\s+/g,' ').trim();
    if (!paragraph || /^[|#]|^(?:Содержание|Ответ на вопрос|Читайте также|Перейти к|В Википедии есть статьи|Cookie|Войти|Регистрация|Меню|Поделиться)(?:\s|$)/i.test(paragraph)) continue;
    // Do not split dates, initials or sentences inside parenthetical remarks.
    for (const part of sentences(paragraph)) {
      if (promotion.test(part) || /^(?:\d+\.\s+\d+\.|Note:|Примечание:)/i.test(part)) continue;
      if (/^[+*>]|^[-•]\s| » |^(об этом|по его словам|по её словам|ранее|далее|затем|на следующем этапе|после этого|здесь|в этом случае)[, ]/i.test(part)) continue;
      if (part.length > 600 || /(?:\.{2,}|…|[,;:–—-])$|^…|https?:\/\/|^(?:реклама|подпишитесь|читайте также|в этой статье|в этом видео|нажмите здесь)/i.test(part)) continue;
      if (part.split('(').length !== part.split(')').length) continue;
      if (part.split('«').length !== part.split('»').length || part.split('"').length % 2 === 0) continue;
      if (part.length > 80 && !/[.!?][»")]*$/u.test(part)) continue;
      const key = words(part).join(' ');
      if (!key || (key.length < 12 && key.split(' ').length < 3) || key === titleKey || (key.length < 45 && titleKey.startsWith(key + ' '))) continue;
      const tokens = key.split(' ');
      const matches = target.filter(t => tokens.includes(t)).length;
      if (target.length && !matches && part.length > 40 && !/ — | is /i.test(part) && !howTo) continue;
      const instruction = /^(?:[-•\d. ]+)?(?:скачайте|откройте|выполните|установите|запустите|перейдите|чтобы|для установки|download|open|run|install)\s/i.test(part);
      if (howTo && !instruction && /^(Добавление пункта|Рисунок |Шаг \d|Выбор пункта)/i.test(part)) continue;
      const score = matches * 2 + (/ — | является | is /i.test(part) ? 1 : 0)
        + (part.length >= 35 ? 2 : 0) + (/[.!?]$/.test(part) ? 1 : 0)
        + (howTo && instruction ? 3 : 0)
        - (/^что здесь происходит|^[-*] |--\w+.+--\w+/i.test(part) ? 2 : 0)
        + (paragraph.startsWith(part) ? 1 : 0)
        - (part.length > 280 ? 2 : 0);
      if (score > bestScore) { best = part; bestScore = score; }
    }
  }
  return best;
}

/** @typedef {{url:string,title:string,content?:string,score?:number,favicon?:string,published_date?:string}} Hit */

/** @param {string} query @param {Hit[]} hits */
export function rank(query, hits, news = false) {
  const newest = news ? Math.max(0,...hits.map(hit => Date.parse(hit.published_date ?? '') || 0)) : 0;
  // Weight query words by their rarity in this result set. Repetition within
  // a page cannot raise its score. The provider handles semantic matches.
  const target = [...new Set(terms(query))];
  const pages = hits.map(hit => {
    const host = hit.url.split('/')[2].toLowerCase().replace(/^www\./, '');
    const title = new Set(words(hit.title));
    const content = typeof hit.content === 'string' ? hit.content : '';
    const evidence = new Set([...title,...words(content)]);
    return {hit,host,title,content,evidence};
  });
  const weights = target.map(term => {
    const count = pages.filter(p=>p.evidence.has(term)).length;
    return {term, weight: Math.log(1 + (pages.length + 1)/(count + 1))};
  });
  const total = weights.reduce((sum,w)=>sum+w.weight,0) || 1;
  const ranked = pages.map(({hit,host,title,content,evidence}) => {
    let coverage = 0;
    for (const {term,weight} of weights) {
      coverage += weight * (title.has(term) ? 1 : evidence.has(term) ? 0.5 : 0);
    }
    const snippet = excerpt(content,hit.title,query);
    let score = 0.55 * (hit.score ?? 0.5) + 0.35 * coverage / total + (snippet ? 0.10 : 0);
    if (news && newest) {
      const published = Date.parse(hit.published_date ?? '') || 0;
      const ageDays = (newest - published) / 86400000;
      score -= Math.min(7,ageDays) * 0.045;
    }
    return {hit,host,score};
  }).sort((a,b) => b.score - a.score);

  const hosts = new Set(), titles = new Set(), urls = new Set(), snippets = new Set();
  /** @type {{hit: Hit, score: number}[]} */
  const unique = [];
  for (const {hit, host, score} of ranked) {
    const key = words(hit.title).join(' ');
    const [path, params] = hit.url.split('#')[0].split('?');
    const useful = params?.split('&').filter(p => !/^(?:utm_\w+|gclid|fbclid|yclid)=/i.test(p)).join('&');
    const url = path.replace(/\/$/, '') + (useful ? '?' + useful : '');
    const signature = words(typeof hit.content === 'string' ? hit.content : '').slice(0,22).join(' ');
    if (signature.length > 85 && snippets.has(signature)) continue;
    if (urls.has(url) || (key.length > 12 && titles.has(key))) continue;
    snippets.add(signature);
    urls.add(url);
    titles.add(key);
    unique.push({hit, score: score - (hosts.has(host) ? 0.12 : 0)});
    hosts.add(host);
  }
  return unique.sort((a,b) => b.score - a.score).map(entry => entry.hit);
}
