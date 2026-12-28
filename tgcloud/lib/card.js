/** @param {unknown} value @param {number} limit */
function clean(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\u0000-\u0020\u202a-\u202e\u2066-\u2069\s]+/gu, ' ').trim();
  const chars = Array.from(text);
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : text;
}

/**
 * @param {string} id
 * @param {unknown} title
 * @param {unknown} snippet
 * @param {unknown} url
 * @param {import("./search.js").Mode} [mode]
 * @returns {import('@grammyjs/types').InlineQueryResultArticle | null}
 */
export function card(id, title, snippet, url, mode = 'web') {
  if (typeof url !== 'string' || url.length > 2048 || /[\s\\\x00-\x1f]/u.test(url)) return null;
  const host = /^https?:\/\/([a-z0-9.-]+)(?:[/?#]|$)/i.exec(url)?.[1];
  const heading = clean(title, 120);
  if (!host || !host.includes('.') || !heading) return null;
  const body = clean(snippet, 480);
  /** @type {import('@grammyjs/types').InputRichMessageContent} */
  const content = {
    rich_message: {
      skip_entity_detection: true,
      blocks: [
        { type: 'heading', size: 3, text: heading },
        ...(body ? [{ type: /** @type {const} */ ('paragraph'), text: body }] : []),
        { type: 'paragraph', text: { type: 'url', text: host, url } }
      ]
    }
  };
  const action = { web: 'Открыть сайт', img: 'Открыть оригинал', news: 'Читать новость', video: 'Смотреть видео' }[mode];
  return {
    type: 'article', id, title: heading, url,
    ...(mode === 'img' && { thumbnail_url: url }),
    description: body ? host + ' · ' + clean(body, 140) : host,
    input_message_content: content,
    reply_markup: { inline_keyboard: [[{ text: action + ' ↗', url }]] }
  };
}
