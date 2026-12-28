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

/** @param {unknown} url */
export function sourceHost(url) {
  if (typeof url !== 'string' || url.length > 2048 || /[\s\\\x00-\x1f]/u.test(url)) return '';
  const host = /^https?:\/\/([a-z0-9.-]+)(?:[/?#]|$)/i.exec(url)?.[1];
  return host?.includes('.') ? host.toLowerCase().replace(/^www\./,'') : '';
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
  const heading = clean(title, 512).replace(/^(?:\p{Extended_Pictographic}\ufe0f?\s*)+/u,'') || clean(title,512);
  if (!host || typeof url !== 'string' || !heading) return null;
  const fallback = id.startsWith('google-');
  const facts = (meta.facts ?? []).slice();
  const birth = facts.findIndex(([key]) => key === 'Дата рождения');
  const place = facts.findIndex(([key]) => key === 'Место рождения');
  if (birth >= 0 && place >= 0) {
    facts[birth] = ['Рождение', facts[birth][1] + ', ' + facts[place][1]];
    facts.splice(place,1);
  }
  let body = clean(snippet, 600);
  if (meta.price && body.includes(meta.price) && body.length < meta.price.length + 18) body = '';
  if (meta.price && !body.includes(meta.price)) facts.push(['Цена',meta.price]);
  const lead = mode === 'web' && /^(.{2,65}?)( — | – | is )(.+)$/u.exec(body);
  const definition = lead && (meta.wiki || host.endsWith('.wikipedia.org') || heading.toLowerCase().startsWith(lead[1].toLowerCase()));
  /** @type {import('@grammyjs/types').InputRichBlock<never>[]} */
  const blocks = [];
  if (lead && definition) {
    blocks.push({type:'paragraph', text:[{type:'bold',text:lead[1]},lead[2]+lead[3]]});
    body = lead[3];
  } else {
    blocks.push({type:'heading',size:3,text:heading});
    if (body && body !== heading) blocks.push({type:'paragraph',text:body});
  }
  if (facts.length) blocks.push({type:'list',items:facts.map(([key,value]) => ({
    blocks:[{type:'paragraph',text:[{type:'bold',text:key},' · '+clean(value,512)]}]
  }))});

  const source = meta.wiki ? 'Википедия' : host;
  /** @type {import('@grammyjs/types').RichText[]} */
  const links = [{type:'url',text:source,url}];
  if (meta.date) links.push(' · '+meta.date);
  if (meta.entity && facts.length) links.push(' · ',{type:'url',text:'Викиданные',url:'https://www.wikidata.org/wiki/'+meta.entity});
  if (meta.website) links.push(' · ',{type:'url',text:sourceHost(meta.website),url:meta.website});
  blocks.push({type:'paragraph',text:links});

  const preview = meta.price || clean(body, 155);
  /** @type {import('@grammyjs/types').InlineQueryResultArticle} */
  const result = {
    type:'article', id, title:listTitle(heading),
    description:[source,meta.date,preview].filter(Boolean).join(' · '),
    input_message_content:{rich_message:{skip_entity_detection:true,blocks}}
  };
  if (mode === 'img') result.thumbnail_url = url;
  if (fallback) result.url = url;
  return result;
}
