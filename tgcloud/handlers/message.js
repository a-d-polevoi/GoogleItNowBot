import { api } from 'sdk';

/** @param {import('@grammyjs/types').Message} message */
export default async function messageHandler(message) {
  if (message.chat.type !== 'private' || !/^\/(start|help)(?:@\w+)?(?:\s|$)/.test(message.text ?? '')) return;
  await api.sendMessage({
    chat_id: message.chat.id,
    text: [
      'Введите имя бота через @ в любом чате, добавьте запрос и выберите карточку для отправки.',
      'Сайты · северное сияние\nКартинки · !img северное сияние\nВидео · !video полярная ночь\nНовости · !news космос',
      'От 3 символов запрос при наборе передаётся в Tavily. Для справок бот также ищет в Википедии и Викиданных. Последняя выдача каждого режима хранится в кэше до 10 минут. Не вводите личные данные.',
      'Автор оригинала — a-d-polevoi · https://github.com/a-d-polevoi/GoogleItNowBot'
    ].join('\n\n'),
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [
      [{ text: 'Сайты', switch_inline_query_current_chat: 'северное сияние' },
       { text: 'Картинки', switch_inline_query_current_chat: '!img северное сияние' }],
      [{ text: 'Видео', switch_inline_query_current_chat: '!video полярная ночь' },
       { text: 'Новости', switch_inline_query_current_chat: '!news космос' }],
      [{ text: 'Выбрать чат', switch_inline_query: '' }]
    ] }
  });
}
