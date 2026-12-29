import { sourceHost } from './sources.js';
/** @typedef {import('./search.js').Mode} Mode */

/** @param {unknown} value @param {number} limit */
function clean(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\u0000-\u0020\u202a-\u202e\u2066-\u2069\s]+/gu, ' ').trim();
  return text.length <= limit ? text : '';
}

/** @param {string} title */
function listTitle(title) {
  if (title.length < 60) return title;
  const first = title.split(/\s+[|—–]\s+|:\s+/u)[0];
  return first.length >= 24 ? first : title;
}

/**
 * @param {string} id
 * @param {unknown} title
 * @param {unknown} snippet
 * @param {unknown} url
 * @param {import("./search.js").Mode} [mode]
 * @param {{facts?: [string,string][], entity?: string, website?:string, wiki?:boolean, date?:string, price?:string}} [meta]
 * @returns {import('@grammyjs/types').InlineQueryResultArticle | null}
 */
export function card(id, title, snippet, url, mode = 'web', meta = {}) {
  const host = sourceHost(url);
  const heading =
    clean(title, 512).replace(/^(?:\p{Extended_Pictographic}\ufe0f?\s*)+/u, '') || clean(title, 512);
  if (!host || typeof url !== 'string' || !heading) return null;
  const fallback = id.startsWith('google-');
  const facts = (meta.facts ?? []).slice();
  const birth = facts.findIndex(([key]) => key === 'Дата рождения');
  const place = facts.findIndex(([key]) => key === 'Место рождения');
  if (birth >= 0 && place >= 0) {
    facts[birth] = ['Рождение', facts[birth][1] + ', ' + facts[place][1]];
    facts.splice(place, 1);
  }
  let body = clean(snippet, 600);
  if (meta.price && body.includes(meta.price) && body.length < meta.price.length + 18) body = '';
  if (meta.price && !body.includes(meta.price)) facts.push(['Цена', meta.price]);
  const lead = mode === 'web' && /^(.{2,65}?)( — | – | is )(.+)$/u.exec(body);
  const definition =
    lead &&
    (meta.wiki || host.endsWith('.wikipedia.org') || heading.toLowerCase().startsWith(lead[1].toLowerCase()));
  /** @type {import('@grammyjs/types').InputRichBlock<never>[]} */
  const blocks = [];
  if (lead && definition) {
    blocks.push({ type: 'paragraph', text: [{ type: 'bold', text: lead[1] }, lead[2] + lead[3]] });
    body = lead[3];
  } else {
    blocks.push({ type: 'heading', size: 3, text: heading });
    if (body && body !== heading) blocks.push({ type: 'paragraph', text: body });
  }
  if (facts.length)
    blocks.push({
      type: 'list',
      items: facts.map(([key, value]) => ({
        blocks: [{ type: 'paragraph', text: [{ type: 'bold', text: key }, ' · ' + clean(value, 512)] }],
      })),
    });

  const source = meta.wiki ? 'Википедия' : host;
  /** @type {import('@grammyjs/types').RichText[]} */
  const links = [{ type: 'url', text: source, url }];
  if (meta.date) links.push(' · ' + meta.date);
  if (meta.entity && facts.length)
    links.push(' · ', {
      type: 'url',
      text: 'Викиданные',
      url: 'https://www.wikidata.org/wiki/' + meta.entity,
    });
  if (meta.website) links.push(' · ', { type: 'url', text: sourceHost(meta.website), url: meta.website });
  blocks.push({ type: 'paragraph', text: links });

  const preview = meta.price || previewText(body);
  /** @type {import('@grammyjs/types').InlineQueryResultArticle} */
  const result = {
    type: 'article',
    id,
    title: listTitle(heading),
    description: [source, meta.date, preview].filter(Boolean).join(' · '),
    input_message_content: { rich_message: { skip_entity_detection: true, blocks } },
  };
  if (mode === 'img') result.thumbnail_url = url;
  if (fallback) result.url = url;
  return result;
}

// Only the inline list has a space budget. Never shorten the message body.
/** @param {string} text */
function previewText(text) {
  const limit = 155;
  if (text.length <= limit) return text;
  const prefix = text.slice(0, limit - 1);
  const open = prefix.lastIndexOf('(');
  if (open > prefix.lastIndexOf(')') && open > 0) return prefix.slice(0, open).trimEnd();
  const boundary = prefix.lastIndexOf(' ');
  if (boundary > 0) return prefix.slice(0, boundary).replace(/[,;:–—-]+$/, '') + '…';
  // A single unbroken token may contain surrogate pairs.
  return prefix.replace(/[\uD800-\uDBFF]$/, '') + '…';
}

// Tavily supplies RFC 1123 news timestamps. Display dates in UTC consistently.
/** @param {unknown} value */
function newsDate(value) {
  if (typeof value !== 'string') return undefined;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return undefined;
  const [year, month, day] = new Date(time).toISOString().slice(0, 10).split('-');
  return [day, month, year].join('.');
}

/** @param {Mode} mode @param {import('./relevance.js').Page[]} pages */
export function render(mode, pages) {
  /** @type {Array<import('@grammyjs/types').InlineQueryResultArticle | import('@grammyjs/types').InlineQueryResultPhoto>} */
  const results = [];
  for (const item of pages) {
    const { url, title, snippet, content: raw } = item;
    const date = mode === 'news' ? newsDate(item.published_date) : undefined;
    const price =
      mode === 'web' && /купить|цена|заказать|стоимость/i.test(title)
        ? raw.match(
            /(?:цена|стоимость)\s*[:–—-]?\s*((?:от )?\d[\d \u00a0]*(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|€|\$))/i,
          )?.[1]
        : undefined;
    const heading =
      mode === 'news' && title.toLowerCase().endsWith(sourceHost(url))
        ? title.replace(/(?:: [^:]{1,32}){2,}$/, '')
        : title;
    const result = card(mode + '-' + results.length, heading, snippet, url, mode, {
      ...item.meta,
      date,
      price,
    });
    if (!result) continue;
    if (mode === 'web' && sourceHost(item.favicon) && item.favicon?.startsWith('https://')) {
      result.thumbnail_url = item.favicon;
    }
    if (mode === 'video' && /^(?:www\.|m\.)?(?:youtube\.com|youtu\.be)$/.test(sourceHost(url))) {
      const videoId = /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})(?:[?&#/]|$)/.exec(url)?.[1];
      if (videoId) result.thumbnail_url = 'https://i.ytimg.com/vi/' + videoId + '/mqdefault.jpg';
    }
    // Inline rich media requires an existing Telegram file_id. Only the photo
    // result type accepts an external JPEG. Other formats keep the linked card.
    if (mode === 'img' && /\.jpe?g(?:[?#]|$)/i.test(url)) {
      results.push({
        type: 'photo',
        id: result.id,
        photo_url: url,
        thumbnail_url: url,
        title: result.title,
        caption: result.title,
        caption_entities: [{ type: 'text_link', offset: 0, length: result.title.length, url }],
      });
    } else {
      results.push(result);
    }
  }
  return results;
}
