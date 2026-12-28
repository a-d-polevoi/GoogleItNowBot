/** @param {unknown} value @param {number} limit */
function clean(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\u0000-\u0020\u202a-\u202e\u2066-\u2069\s]+/gu, ' ').trim();
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const cut = chars.slice(0, limit - 1).join('');
  const space = cut.lastIndexOf(' ');
  return (space > limit * 0.65 ? cut.slice(0, space) : cut) + '…';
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
  const heading = clean(title, 96);
  if (!host || typeof url !== 'string' || !heading) return null;
  const body = clean(snippet, 210);
  /** @type {import('@grammyjs/types').InputRichBlock<never>[]} */
  const blocks = [{type:'heading',size:3,text:heading}];
  const fallback = id.startsWith('google-');
  const label = meta.price ? 'Товар' : {web:'', video:'Видео', img:'Изображение', news:'Новость'}[mode];
  const caption = [label, meta.date].filter(Boolean).join(' · ');
  if (caption) blocks.push({type:'paragraph', text:{type:'italic',text:caption}});
  if (body && !(meta.price && body.includes(meta.price) && body.length < meta.price.length + 18)) {
    const lead = /^(.{2,65}?)( — | – | is )(.+)$/u.exec(body);
    blocks.push({type:'paragraph', text: lead && (meta.wiki || mode === 'web')
      ? [{type:'bold', text:lead[1]},lead[2]+lead[3]] : body});
  }
  const facts = (meta.facts ?? []).slice();
  if (meta.price) facts.push(['Цена в источнике',meta.price]);
  if (facts.length) blocks.push({type:'list', items:facts.map(([key,value]) => ({
    blocks:[{type:'paragraph',text:[{type:'bold',text:key},' · '+clean(value,100)]}]
  }))});
  /** @type {import('@grammyjs/types').RichText[]} */
  const links = [{type:'url',text:meta.wiki ? 'Википедия' : host,url}];
  if (meta.entity) links.push(' · ',{type:'url',text:'Викиданные',url:'https://www.wikidata.org/wiki/'+meta.entity});
  if (meta.website) links.push(' · ',{type:'url',text:'Сайт',url:meta.website});
  if (!fallback && mode === 'web') {
    // Use the public title so a private search query never leaks into the message.
    links.push(' · ',{type:'url',text:'Другие результаты',url:'https://www.google.com/search?q='+encodeURIComponent(heading)});
  }
  if (body || facts.length) blocks.push({type:'divider'});
  blocks.push({type:'paragraph',text:links});
  /** @type {import('@grammyjs/types').InlineQueryResultArticle} */
  const result = {
    type:'article', id, title:clean(heading,64),
    description:[meta.wiki ? 'Википедия' : host,meta.date,meta.price,clean(body,95)].filter(Boolean).join(' · '),
    input_message_content:{rich_message:{skip_entity_detection:true,blocks}}
  };
  if (mode === 'img') result.thumbnail_url = url;
  if (fallback) result.url = url;
  if (fallback || mode !== 'web') {
    const action = {web:'Открыть поиск',img:'Открыть оригинал',news:'Читать новость',video:'Смотреть видео'}[mode];
    result.reply_markup = {inline_keyboard:[[{text:action+' ↗',url}]]};
  }
  return result;
}
