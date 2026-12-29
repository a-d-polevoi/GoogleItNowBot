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
  const target = terms(query);
  const intent = words(query);
  const phrase = target.join(' ');
  const howTo = /^(как |how )/i.test(query);
  const russian = /[а-яё]/i.test(query);
  const ranked = hits.map((hit, index) => {
    const host = hit.url.split('/')[2].toLowerCase().replace(/^www\./, '');
    const title = words(hit.title);
    const coverage = target.filter(t => title.includes(t) ||
      (t === 'установить' && title.includes('установка'))
    ).length / Math.max(1, target.length);
    const exact = coverage === 1 && target.length > 0;
    const phraseMatch = target.length > 1 && terms(hit.title).join(' ').includes(phrase);
    const domain = host.split('.');
    const nativeDomain = target.some(t => t.length >= 3 && domain.at(-2) === t);
    const content = typeof hit.content === 'string' ? hit.content : '';
    const evidence = new Set([...title,...words(content),...domain]);
    const coverageAll = target.filter(t => evidence.has(t)).length / Math.max(1,target.length);
    const wiki = /(^|\.)wikipedia\.org$/.test(host);
    // Keep provider confidence as the baseline. Reward direct answers to short
    // queries without preferring a generic biography on more specific searches.
    let score = (hit.score ?? 0.5) * 0.65 + coverage * 0.30 + coverageAll * 0.20 - index * 0.003;
    if (news && newest) {
      const published = Date.parse(hit.published_date ?? '') || 0;
      const ageDays = (newest - published) / 86400000;
      score -= Math.min(7,ageDays) * 0.045;
      if (/\/(tags?|topics?|category|rubric)\//i.test(hit.url)) score -= 0.35;
    }
    if (phraseMatch) score += 0.11;
    if (target.length && !coverageAll) score -= 0.35;
    if (nativeDomain) score += 0.20;
    if (russian && !/[а-яё]/i.test(hit.title + content)) score -= 0.18;
    if (/^\p{Extended_Pictographic}|!{2,}/u.test(hit.title)) score -= 0.09;
    if (howTo && exact && /пошагов|инструкци|tutorial|guide/i.test(hit.title)) score += 0.10;
    if (exact && title.length <= target.length + 1) score += 0.10;
    if (exact && wiki && !/^(как |how )/i.test(query)) score += 0.21;
    if (exact && howTo) score += 0.10;
    if (howTo && title.some(t => ['windows','linux','macos','android','ios'].includes(t) && !intent.includes(t))
        && intent.some(t => ['windows','linux','macos','android','ios'].includes(t))) score -= 0.14;
    if (exact && title.includes('официальный')) score += 0.08;
    if (russian && /[а-яё]/i.test(hit.title)) score += 0.04;
    if (/^(?:www\.)?(?:youtube\.com|rutube\.ru)$/.test(host) && !intent.includes('видео')) score -= 0.06;
    if (title.some(t => /^(книг|скачать|купить|магазин|каталог|реферат|абсурдопедия|гороскоп)/.test(t)
        && !intent.some(i => i.startsWith(t.slice(0,4))))) score -= 0.4;
    if (/^(docs|developer|support|learn|help)\./.test(host) && /^(как |how )/i.test(query)) score += 0.13;
    if (/^(?:архивы|тег|метка|результаты поиска) /i.test(hit.title)) score -= 0.28;
    if (host.endsWith('.livejournal.com') && !intent.includes('livejournal')) score -= 0.12;
    if (/^(vk\.com|ok\.ru|pinterest\.com|t\.me)$/.test(host) && !intent.includes(host.split('.')[0])) score -= 0.14;
    if (promotion.test(content)) score -= 0.18;
    if (!hit.content) score -= 0.06;
    if (content && !excerpt(content,hit.title,query)) score -= 0.12;
    return {hit, host, score};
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
