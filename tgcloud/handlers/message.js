import { api } from 'sdk';

/** @param {import('@grammyjs/types').Message} message */
export default async function messageHandler(message) {
  if (message.chat.type !== 'private') return;
  const command = /^\/(start|help|privacy)(?:@\w+)?(?:\s+(\S+))?(?:\s|$)/.exec(message.text ?? '');
  if (!command) return;
  const chat_id = message.chat.id;
  if (command[1] === 'privacy') {
    await api.sendMessage({
      chat_id,
      text: 'При наборе бот может передать запрос от трёх символов в Tavily, а при пустой выдаче — в Mwmbl. Telegram ID не передаётся. Для справок используются Википедия и Викиданные.\n\nПоследний запрос и результаты каждого режима хранятся до 10 минут. Не вводите личные данные.'
    });
    return;
  }
  const help = command[1] === 'help' || command[2] === 'help';
  const {username} = await api.getMe();
  await api.sendMessage({
    chat_id,
    parse_mode: 'HTML',
    text: help ? [
      '<code>@'+username+' Байкал</code>',
      '<code>site:python.org asyncio</code> — поиск по сайту',
      '<code>!img Байкал</code> — фото',
      '<code>!video Байкал</code> — видео',
      '<code>!news Байкал</code> — новости',
    ].join('\n') : 'В любом чате введите\n<code>@'+username+' Байкал</code>',
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[{
      text: help ? 'Искать здесь' : 'Попробовать',
      switch_inline_query_current_chat: 'Байкал'
    }]] }
  });
}
