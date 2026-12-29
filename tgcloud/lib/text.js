/** @param {string} text @returns {string[]} */
export function words(text) {
  return (
    text
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/\u0301/g, '')
      .match(/[\p{L}\d]+/gu) ?? []
  );
}

/** @param {string} text */
export function terms(text) {
  return words(text).filter(
    (w) =>
      ![
        'кто',
        'что',
        'такой',
        'такая',
        'такое',
        'это',
        'как',
        'где',
        'в',
        'на',
        'и',
        'the',
        'is',
        'what',
        'who',
      ].includes(w),
  );
}

/** @param {string} paragraph */
export function sentences(paragraph) {
  return paragraph.split(/(?<!\b[A-Z]\.)(?<!\s[А-Я]\.)(?<!\sг\.)(?<=[.!?])\s+(?=[\p{Lu}«])/u);
}

const promotion =
  /(?:посетите|попробуйте|выберите|купите|оформите) наш[а-яё]* |по промокоду |используйте промокод|sign up for free|try our /i;

/** @param {string} text */
function stripMarkup(text) {
  return (
    text
      .replace(/\u0301/g, '')
      .replace(/^ *#{1,6}\s+.*$/gm, '')
      .replace(/^ *(?:Image|Изображение) \d+:.*$/gim, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      // Mark the unfinished clause before a gap and skip a lowercase continuation.
      .replace(/[ \t]*\[(?:\.{3}|…)\](?:[ \t]*\p{Ll}[^.!?\n]*[.!?]?)?/gu, (gap, offset, input) =>
        /[.!?]/.test(input[offset - 1]) ? '\n' : '…\n',
      )
      .replace(/\[?\s*править(?: код)?\s*\]|\[\d+\]|[*_]{2}|`/gi, '')
      .replace(/\s*\([^()\n]*(?:МФА:|о файле|встречается написание|произношение)[^()\n]*\)/gi, '')
      .replace(/#{2,}[^#\n]*/gi, '\n')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
  );
}

/** @param {string} text @param {string} title @param {string} query */
export function excerpt(text, title, query) {
  const clean = stripMarkup(text);
  const target = [...new Set(terms(query))];
  const titleKey = words(title).join(' ');
  const howTo = /^(как |how (to|do) )/i.test(query);
  let best = '',
    bestMatches = -1,
    actionable = false;
  for (const line of clean.split(/\n/)) {
    const paragraph = line.replace(/\s+/g, ' ').trim();
    if (
      !paragraph ||
      /^[|#]|^(?:Содержание|Ответ на вопрос|Читайте также|Перейти к|В Википедии есть статьи|Cookie|Войти|Регистрация|Меню|Поделиться)(?:\s|$)/i.test(
        paragraph,
      )
    )
      continue;
    // Do not split dates, initials or sentences inside parenthetical remarks.
    for (const part of sentences(paragraph)) {
      if (promotion.test(part) || /^(?:\d+\.\s+\d+\.|Note:|Примечание:)/i.test(part)) continue;
      if (
        /^[+*>]|^[-•]\s| » |^(об этом|по его словам|по её словам|ранее|далее|затем|на следующем этапе|после этого|здесь|в этом случае)[, ]/i.test(
          part,
        )
      )
        continue;
      if (
        part.length > 600 ||
        /(?:\.{2,}|…|[,;:–—-])$|^…|https?:\/\/|^(?:реклама|подпишитесь|читайте также|в этой статье|в этом видео|нажмите здесь)/i.test(
          part,
        )
      )
        continue;
      if (part.split('(').length !== part.split(')').length) continue;
      if (part.split('«').length !== part.split('»').length || part.split('"').length % 2 === 0) continue;
      const tokens = words(part);
      const complete = /[.!?][»")]*$/u.test(part);
      // Allow short standalone labels, but not a cut-off clause.
      if (!complete && (tokens.length > 3 || /(?:^| )(?:что|и|или|но|в|на|для|that|and|the|of)$/i.test(part)))
        continue;
      const key = tokens.join(' ');
      if (
        !key ||
        (key.length < 12 && tokens.length < 3) ||
        key === titleKey ||
        (key.length < 45 && titleKey.startsWith(key + ' '))
      )
        continue;
      const matches = target.filter((t) => tokens.includes(t)).length;
      if (target.length && !matches && part.length > 40 && !/ — | is /i.test(part) && !howTo) continue;
      const instruction =
        /^(?:[-•\d. ]+)?(?:скачайте|откройте|выполните|установите|запустите|перейдите|чтобы|для установки|download|open|run|install)\s/i.test(
          part,
        );
      if (howTo && !instruction && /^(Добавление пункта|Рисунок |Шаг \d|Выбор пункта)/i.test(part)) continue;
      const action = howTo && instruction;
      if (actionable && !action) continue;
      if (action === actionable && matches <= bestMatches) continue;
      best = part;
      bestMatches = matches;
      actionable = action;
    }
  }
  return best;
}
