import { api } from 'sdk';
import { search, parseQuery, fallback } from '../lib/search.js';

/** @param {import('@grammyjs/types').InlineQuery} input */
export default async function inlineQuery(input) {
  const { mode, query } = parseQuery(input.query);
  const base = { inline_query_id: input.id, is_personal: true, cache_time: 0 };
  if (input.offset && input.offset !== "2") {
    return api.answerInlineQuery({ ...base, results: [] });
  }
  if ([...query].length < 3) {
    return api.answerInlineQuery({
      ...base, results: [],
      ...(query ? {} : { button: { text: 'Как пользоваться поиском', start_parameter: 'help' } })
    });
  }

  const page = Number(input.offset || 1);
  // Only provider failures should trigger fallback. Never answer a query twice.
  const response = await search(mode, query, page, input.from.id).catch(() => null);
  if (response?.results?.length) {
    return api.answerInlineQuery({
      ...base, results: response.results, cache_time: 300,
      next_offset: response.more ? String(page + 1) : ''
    });
  }
  if (page > 1) return api.answerInlineQuery({ ...base, results: [] });

  const reason = !response ? 'Поиск недоступен' :
    response.limited ?? 'Ничего не найдено';
  const link = fallback(mode, query);
  if (link) {
    link.title = 'Поделиться ссылкой на поиск Google';
    link.description = reason + ' · ' + query;
  }
  return api.answerInlineQuery({ ...base, results: link ? [link] : [] });
}
