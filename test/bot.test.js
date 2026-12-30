import { registerHooks } from 'node:module';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const sdk = { api: {}, kv: {}, cache: {} };
globalThis.testSdk = sdk;
const stub = 'data:text/javascript,export const {api,kv,fetch,cache}=globalThis.testSdk';
let calls, answers, messages, items;
function reset() {
  calls = []; answers = []; messages = [];
  items = [{ title: 'Пример <b>&', content: 'Текст   статьи.', url: 'https://example.org/a?x=1&y=2' }];
  sdk.api.answerInlineQuery = async value => answers.push(value);
  sdk.api.getMe = async () => ({username:'TestBot'});
  sdk.api.sendMessage = async value => messages.push(value);
  sdk.kv.get = async () => 'fixture';
  sdk.cache.incr = async () => 1;
  sdk.kv.incr = async () => 1;
  const store = new Map();
  sdk.cache.get = async slot => store.get(slot);
  sdk.cache.set = async (slot, value) => { store.set(slot, value); return true; };
}
reset();
let request;
sdk.fetch = (...args) => request(...args);
beforeEach(() => {
  reset();
  request = async (url, init) => {
    if (url.includes('.wikipedia.org/')) return {ok:true, json:async () => ({query:{pages:[]}})};
    calls.push({url, ...init});
    return {ok: true, json: async () => ({results: items, images: items})};
  };
});
registerHooks({resolve(name, context, next) {
  return name === 'sdk' ? {url: stub, shortCircuit: true} : next(name, context);
}});
const {default: inline} = await import('../tgcloud/handlers/inline_query.js');
const {default: message} = await import('../tgcloud/handlers/message.js');
async function ask(query = '  тест   поиска ', offset = '') {
  await inline({query, offset, id: 'abc', from: {id: 42}});
  assert.equal(answers.length, 1);
  assert.equal(answers[0].inline_query_id, 'abc');
  return answers[0];
}

test('короткий запрос не отправляется провайдеру', async () => {
  assert.equal((await ask('😀я')).button, undefined);
  assert.equal(calls.length, 0);
});
test('запрос, фильтрация ссылок и нативные rich-блоки', async () => {
  items.push(items[0], null, ...['javascript:alert(1)', 'https://a.ru@b.ru/', 'tg://a.ru'].map(link => ({url:link,title:'x'})));
  const answer = await ask();
  assert.equal(calls[0].url, 'https://api.tavily.com/search');
  assert.equal(calls[0].headers.Authorization, 'Bearer fixture');
  assert.deepEqual(JSON.parse(calls[0].body), {query:'тест поиска',topic:'general',max_results:20,search_depth:'basic',include_favicon:true});
  assert.equal(answer.results.length, 1);
  assert.deepEqual(answer.results[0].input_message_content.rich_message.blocks, [
    {type:'heading',size:3,text:items[0].title},
    {type:'paragraph',text:'Текст статьи.'},
    {type:'paragraph',text:[{type:'url',text:'example.org',url:items[0].url}]}
  ]);
  assert.equal(answer.is_personal, true);
});
test('две страницы и повтор запроса используют один кредит', async () => {
  items = Array.from({length:20}, (_,i) => ({title:'x',url:'https://example.org/'+i}));
  const first = await ask();
  assert.equal(first.next_offset, '2');
  answers = [];
  const second = await ask('тест поиска', '2');
  assert.equal(second.next_offset, '');
  assert.equal(new Set([...first.results, ...second.results].map(r => r.id)).size, 20);
  answers = [];
  await ask();
  assert.equal(calls.length, 1);
});
test('просроченная страница не расходует кредит', async () => {
  assert.deepEqual((await ask('xyz', '2')).results, []);
  assert.equal(calls.length, 0);
});
test('картинки с описанием и без него', async () => {
  items = ['https://example.org/a.jpg', {url:'https://example.org/b.webp',description:'Фото'}];
  const {results} = await ask('!IMG  море');
  const body = JSON.parse(calls[0].body);
  assert.equal(body.query, 'море');
  assert.equal(body.include_images, true);
  assert.equal(body.include_image_descriptions, undefined);
  assert.equal(results[0].thumbnail_url, items[0]);
  assert.equal(results[0].type, 'photo');
  assert.equal(results[0].photo_url, items[0]);
  assert.equal(results[1].type, 'article');
  assert.equal(results[1].thumbnail_url, items[1].url);
  assert.ok(results[1].input_message_content.rich_message.blocks.every(b => b.type !== 'photo'));
  assert.equal(results[1].title, 'Фото');
});
test('видео ограничено видеоплощадками', async () => {
  items.push({title:'Клип',url:'https://www.youtube.com/watch?v=abc'});
  const {results} = await ask('!video кошки');
  assert.ok(JSON.parse(calls[0].body).include_domains.includes('youtube.com'));
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Клип');
});
test('новости содержат дату', async () => {
  items[0].published_date = '2026-03-15';
  const {results} = await ask('!news космос');
  assert.equal(JSON.parse(calls[0].body).topic, 'news');
  assert.equal(JSON.parse(calls[0].body).time_range, 'week');
  assert.match(results[0].description, /15\.03\.2026/);
});
test('префикс не входит в минимальную длину запроса', async () => {
  assert.deepEqual((await ask('!video я')).results, []);
  assert.equal(calls.length, 0);
});
test('месячный лимит останавливает запросы и сохраняет категорию', async () => {
  sdk.kv.incr = async () => 901;
  const {results} = await ask('!news космос');
  assert.match(results[0].url, /tbm=nws/);
  assert.match(results[0].description, /Месячный/);
  assert.equal(calls.length, 0);
});
test('неверная страница', async () => {
  assert.deepEqual((await ask('abc','-2')).results,[]);
  assert.equal(calls.length,0);
});
for (const mode of ['quota','empty','offline','key','http']) test('запасная ссылка — ' + mode, async () => {
  if (mode === 'quota') sdk.cache.incr = async () => 21;
  if (mode === 'empty') items = [];
  if (mode === 'offline') request = async () => {throw Error()};
  if (mode === 'key') sdk.kv.get = async () => null;
  if (mode === 'http') request = async () => ({ok:false});
  const result = await ask('a&b');
  assert.equal(result.results[0].url,'https://www.google.com/search?q=a%26b');
  assert.equal(result.cache_time,0);
  if (['quota','key'].includes(mode)) assert.equal(calls.length,0);
});
test('ошибка Telegram не вызывает повторную отправку', async () => {
  sdk.api.answerInlineQuery = async value => { answers.push(value); throw Error('expired'); };
  await assert.rejects(ask(), /expired/);
  assert.equal(answers.length,1);
});
test('справка в личном чате', async () => {
  for (const type of ['group','private']) await message({chat:{id:5,type},text:'/start help'});
  assert.equal(messages.length,1);
  assert.ok(messages[0].reply_markup.inline_keyboard[0][0].switch_inline_query_current_chat);
});

test('поиск человека ставит биографию выше каталога и очищает текст', async () => {
  const wiki = {
    title: 'Торвальдс, Линус — Википедия', url: 'https://ru.wikipedia.org/wiki/Torvalds',
    favicon: 'https://ru.wikipedia.org/favicon.ico', score: 0.778,
    content: '# Торвальдс, Линус\nЛи́нус Бенедикт То́рвальдс (швед. Linus Benedict Torvalds МФА: о файле) — программист, создатель ядра Linux. Ещё текст. [...]\n## Биография\nправить код]\nРодился в Хельсинки.'
  };
  items = [
    { title: 'Торвальдс Линус. Книги онлайн', url: 'https://example.org/books', score: 0.815 },
    { title: 'Линус Торвальдс — Абсурдопедия', url: 'https://example.com/joke', score: 0.80 },
    wiki, {...wiki, url:wiki.url + '#section'}
  ];
  const {results} = await ask('Линус Торвальдс');
  assert.equal(results.length, 3);
  const first = results[0];
  assert.equal(first.title, wiki.title);
  assert.equal(first.thumbnail_url, wiki.favicon);
  assert.equal(first.url, undefined);
  assert.equal(first.reply_markup, undefined);
  const blocks = first.input_message_content.rich_message.blocks;
  assert.deepEqual(blocks[0].text, [{type:'bold',text:'Линус Бенедикт Торвальдс'},' — программист, создатель ядра Linux.']);
  assert.equal(blocks.at(-1).text[0].url, wiki.url);
  answers = [];
  assert.match((await ask('Линус Торвальдс книги')).results[0].title, /Книги/);
});

test('инструкции сохраняют действие и не показывают разметку', async () => {
  items[0].url = 'https://git-scm.com/install/windows';
  items[0].content = '## Инструкция\nImage 1: logo\nЧто здесь происходит: --id Git.Git --source winget.\nСкачайте **Git** для [Windows](https://example.org) с официального сайта.';
  const {results} = await ask('как установить Git на Windows');
  assert.equal(results[0].input_message_content.rich_message.blocks[1].text,
    'Скачайте Git для Windows с официального сайта.');
});

test('неизвестный источник миниатюры и пустой заголовок не ломают выдачу', async () => {
  items[0].favicon = 'javascript:example';
  items.push({url:'https://example.com'}, {url:'https://example.net',title:'https://example.net'});
  const {results} = await ask();
  assert.equal(results.length, 1);
  assert.equal(results[0].thumbnail_url, undefined);
});

function mockReference(title, extract, claims, names = {}) {
  const provider = request;
  request = async (url, init) => {
    if (url.startsWith('https://api.tavily.com/')) return provider(url, init);
    const page = {pageid:123,title,extract,pageprops:{wikibase_item:'Q42'}};
    if (url.includes('.wikipedia.org/')) return {ok:true,json:async()=>({query:{pages:[page]}})};
    if (url.includes('props=labels')) return {ok:true,json:async()=>({entities:names})};
    return {ok:true,json:async()=>({entities:{Q42:{claims}}})};
  };
}
const claim = value => [{rank:'normal',mainsnak:{datavalue:{value}}}];

test('биография без Tavily показывает факты, подтверждённые Викиданными', async () => {
  sdk.kv.incr = async () => 901;
  mockReference('Торвальдс, Линус','Линус Торвальдс — создатель ядра Linux.',{
    P31:claim({id:'Q5'}), P19:claim({id:'Q1757'}),
    P569:claim({time:'+1969-12-28T00:00:00Z',precision:11,calendarmodel:'http://www.wikidata.org/entity/Q1985727'})
  },{Q1757:{labels:{ru:{value:'Хельсинки'}}}});
  const {results} = await ask('Кто такой Линус Торвальдс?');
  assert.equal(results[0].title,'Линус Торвальдс');
  const blocks = results[0].input_message_content.rich_message.blocks;
  assert.deepEqual(blocks.map(b=>b.type),['paragraph','list','paragraph']);
  assert.deepEqual(blocks[1].items.map(i=>i.blocks[0].text[1]),[' · 28 декабря 1969, Хельсинки']);
  assert.ok(blocks.at(-1).text.some(link=>link.url==='https://www.wikidata.org/wiki/Q42'));
  assert.equal(calls.length,0);
});

test('поиск сайта организации ставит адрес из Викиданных первым',async()=>{
  mockReference('Example','Example — компания.',{P856:claim('https://example.org/')});
  const {results} = await ask('Example официальный сайт');
  assert.equal(results[0].description,'example.org');
  assert.equal(results[1].title,'Example');
  assert.ok(!results[1].input_message_content.rich_message.blocks.some(b=>b.type==='list'));
});

test('похожее название статьи не подменяет конкретный запрос',async()=>{
  mockReference('Пример','Пример — понятие.',{});
  assert.equal((await ask('Пример книги')).results[0].id,'web-0');
});

test('разные трекеры не дублируют страницу',async()=>{
  items.push({title:'Другое название',url:items[0].url+'&utm_source=test'});
  assert.equal((await ask()).results.length,1);
});

test('цена появляется только при явном указании в источнике',async()=>{
  items=[{title:'Купить монитор',url:'https://example.org/1',content:'Цена: 15 990 ₽.'},
    {title:'Купить ноутбук',url:'https://example.org/2',content:'Кэшбэк до 500 ₽.'}];
  const {results}=await ask('купить монитор');
  assert.equal(results[0].input_message_content.rich_message.blocks.find(b=>b.type==='list').items[0].blocks[0].text[1],' · 15 990 ₽');
  assert.ok(!results[1].input_message_content.rich_message.blocks.some(b=>b.type==='list'));
});

test('длинное определение приходит целиком, без повторного заголовка', async () => {
  const definition = 'Фотосинтез — процесс преобразования энергии света в энергию химических связей органических веществ при участии фотосинтетических пигментов (хлорофилл у растений, бактериохлорофилл у бактерий и бактериородопсин у архей и некоторых других организмов).';
  mockReference('Фотосинтез',definition,{});
  const {results} = await ask('что такое фотосинтез');
  const blocks = results[0].input_message_content.rich_message.blocks;
  assert.equal(blocks[0].text[0].text + blocks[0].text[1],definition);
  assert.equal(blocks.length,2);
  assert.doesNotMatch(JSON.stringify(results[0]),/…|Другие результаты/);
});

test('пропускает оборванный фрагмент, навигацию и рекламу', async () => {
  items[0].content = 'Главная » Linux » Новости\nПодпишитесь на новости Linux.\nLinux (появился в [...]\nLinux — ядро операционной системы.';
  const {results} = await ask('Linux');
  assert.equal(results[0].input_message_content.rich_message.blocks[1].text,'Linux — ядро операционной системы.');
});

test('инструкция для нужной платформы выше статей про другой продукт', async () => {
  items = [
    {title:'Установка Windows на ноутбук',url:'https://git-scm.com/a',score:0.96},
    {title:'Как установить Git на Linux',url:'https://git-scm.com/b',score:0.89},
    {title:'Как установить Git на Windows',url:'https://git-scm.com/c',score:0.73}
  ];
  const {results} = await ask('как установить Git на Windows');
  assert.equal(results[0].title,items[2].title);
});

test('старт, справка и приватность разделены', async () => {
  for (const text of ['/start','/help','/privacy']) await message({chat:{id:5,type:'private'},text});
  assert.match(messages[0].text,/@TestBot/);
  assert.equal(messages[0].reply_markup.inline_keyboard.flat().length,1);
  assert.doesNotMatch(messages[0].text,/Tavily|кэш|github/);
  assert.match(messages[1].text,/!img/);
  assert.doesNotMatch(messages[1].text,/Tavily|github|кэш|Mwmbl/);
  assert.match(messages[2].text,/Tavily/);
});

test('новая статья выше старой рубрики, нет обрывка цитаты', async () => {
  items = [
    {title:'Космос',url:'https://example.com/tags/space',score:0.91,published_date:'2026-03-10'},
    {title:'Космос сегодня',url:'https://example.org/a',score:0.85,published_date:'2026-03-15',content:'«Космос уже не тот. Мы привыкли к открытиям».'}
  ];
  const {results}=await ask('!news космос');
  assert.equal(results[0].title,'Космос сегодня');
  assert.doesNotMatch(JSON.stringify(results[0]),/«Космос/);
});

test('новость без рубрикатора и фразы без контекста', async () => {
  items=[{url:'https://example.org/a',title:'Запуск ракеты: Космос: Наука: Example.org',content:'Об этом сообщает РИА Новости. Запуск ракеты состоится в мае.'}];
  const {results}=await ask('!news запуск');
  assert.equal(results[0].title,'Запуск ракеты');
  assert.match(results[0].description,/состоится в мае/);
});

test('site ограничивает домен и отбрасывает подделки', async () => {
  items = ['docs.python.org','python.org.evil.net','evilpython.org','python.org@evil.net']
    .map(host=>({title:host,url:'https://'+host+'/'}));
  const {results}=await ask('asyncio site:Python.org');
  const body=JSON.parse(calls[0].body);
  assert.deepEqual(body.include_domains,['python.org']);
  assert.equal(body.query,'asyncio');
  assert.deepEqual(results.map(i=>i.title),['docs.python.org']);
});

for (const query of ['скачать Firefox для Android','документация Telegram Bot API','курс иены ЦБ РФ','!news скачать Firefox','отзывы о Firefox','скачать Firefox или Chrome']) {
  test('обычный поиск без ручной подстановки для '+query, async () => {
    const {results}=await ask(query);
    assert.equal(JSON.parse(calls[0].body).include_domains,undefined);
    assert.equal(results[0].title,items[0].title);
  });
}

test('резерв без ключа отсекает неполные совпадения и случайные упоминания', async () => {
  sdk.kv.get=async()=>null;
  request=async url=>({ok:url.startsWith('https://api.mwmbl.org/'),json:async()=>[
    {title:[{value:'Москва'}],extract:[{value:'Линус Торвальдс'}],url:'https://a.org'},
    {title:[{value:'Линус'}],url:'https://b.org'},
    {title:[{value:'Линус '},{value:'Торвальдс'}],url:'https://c.org'}
  ]});
  assert.deepEqual((await ask('Линус Торвальдс')).results.map(i=>i.title),['Линус Торвальдс']);
});

test('реклама и нумерация оглавления пропускаются', async () => {
  items[0].content='6. 1.6 Настройка Git\nДля настройки Git посетите нашу страницу.\nОткройте настройки Git.';
  const {results}=await ask('настройки Git');
  assert.equal(results[0].input_message_content.rich_message.blocks[1].text,'Откройте настройки Git.');
});

const {rank} = await import('../tgcloud/lib/relevance.js');
test('редкое уточнение важнее повторов общего слова', () => {
  const hits = ['Лодки лодки лодки','Лодки и катера','Лодки из фанеры','Лодки надувные']
    .map((title,i)=>({title,url:'https://site'+i+'.org/',score:i===2?0.68:0.8}));
  assert.equal(rank('лодки фанеры',hits)[0],hits[2]);
});

test('замена доменов сохраняет порядок результатов', () => {
  const hits = ['Обзор телескопа','Обзор телескопа для детей']
    .map((title,i)=>({title,url:'https://site'+i+'.org/',score:0.7}));
  const renamed = hits.map((h,i)=>({...h,url:i?'https://vk.com/x':'https://docs.example.org/x'}));
  const order = rows=>rank('обзор телескопа для детей',rows).map(h=>h.title);
  assert.deepEqual(order(hits),order(renamed));
});

test('сайт из Викиданных поднимает найденную страницу издателя без удаления альтернатив', async()=>{
  mockReference('Widget','Widget — редактор.',{P856:claim('https://widget.org/')});
  items=[
    {title:'Скачать Widget',url:'https://widget.org.example.net/',score:1},
    {title:'Widget downloads',url:'https://releases.widget.org/download',score:0.6}
  ];
  const {results}=await ask('скачать Widget');
  assert.deepEqual(results.map(r=>r.title),['Widget downloads','Скачать Widget']);
});

test('посторонний раздел сайта и неподходящая письменность не получают приоритет', async()=>{
  mockReference('Widget','Widget — редактор.',{P856:claim('https://widget.org/')});
  items=[
    {title:'Widget SDK',url:'https://guide.example.net/',score:1},
    {title:'Widget SDK 설치',url:'https://widget.org/ko/',score:0.6},
    {title:'Widget News',url:'https://widget.org/news',score:0.5}
  ];
  assert.equal((await ask('документация Widget SDK')).results[0].title,'Widget SDK');
});

const {card} = await import('../tgcloud/lib/card.js');
const {excerpt} = await import('../tgcloud/lib/text.js');

for (const length of [155,156,600]) test('превью и полное сообщение при длине '+length, () => {
  const content = 'Северное сияние '+ 'яркое '.repeat(100).slice(0,length-17) + '.';
  assert.equal(content.length,length);
  const row = card('test','Аврора',content,'https://sky.example/');
  assert.match(row.description,/Северное сияние/);
  assert.equal(row.input_message_content.rich_message.blocks[1].text,content);
  if(length===155) assert.ok(row.description.endsWith(content));
  else assert.match(row.description,/яркое…$/);
});

test('превью не разделяет эмодзи и не отбрасывает длинное слово',()=>{
  const text = '🌍'.repeat(100);
  const row = card('test','Земля',text,'https://sky.example/');
  assert.match(row.description,/ · 🌍+…$/u);
});

test('обрывок без точки и продолжение после пропуска не попадают в ответ',()=>{
  assert.equal(excerpt('Поиск работает благодаря тому что','Обзор','поиск'),'');
  assert.equal(excerpt('Поиск работает [...] на основе индекса.','Обзор','поиск'),'');
});

test('полное название продукта определяет сайт издателя',async()=>{
  mockReference('North Star','North Star — приложение.',{P856:claim('https://star.example/')});
  items=[
    {title:'Скачать North Star',url:'https://mirror.example/',score:1},
    {title:'North Star downloads',url:'https://star.example/download',score:0.6}
  ];
  assert.equal((await ask('скачать North Star')).results[0].title,'North Star downloads');
});

test('упоминание сайта в тексте не превращает страницу в дубль Википедии',async()=>{
  mockReference('Комета','Комета — небольшое небесное тело.',{});
  items=[{title:'Комета',url:'https://sky.example/',content:'Комета описана на wikipedia.org.'}];
  assert.equal((await ask('Комета')).results.length,2);
});

test('ранжирование и рендер используют уже выбранный фрагмент', async()=>{
  const {prepare}=await import('../tgcloud/lib/relevance.js');
  const {render}=await import('../tgcloud/lib/card.js');
  const pages=prepare('web',{query:'комета'},[
    {url:'https://cosmos.example/',title:'Небо',content:'Комета видна утром.'}
  ]);
  assert.equal(pages[0].snippet,'Комета видна утром.');
  pages[0].content='Комета видна вечером.';
  const [row]=render('web',rank('комета',pages));
  assert.equal(row.input_message_content.rich_message.blocks[1].text,'Комета видна утром.');
});

test('без полного совпадения нельзя повысить сайт первого слова',async()=>{
  mockReference('North','North — компания.',{P856:claim('https://north.example/')});
  items=[
    {title:'Скачать North Star',url:'https://mirror.example/',score:1},
    {title:'Скачать North Star',url:'https://north.example/',score:0.1}
  ];
  assert.equal((await ask('скачать North Star')).results[0].description,'mirror.example');
});

test('равные результаты сохраняют исходный порядок',()=>{
  const rows=['z','a','b'].map(id=>({title:'Документ',url:'https://example.org/'+id,score:0.7}));
  assert.deepEqual(rank('документ',rows),rows);
});

test('для документации точное название продукта по HTTPS выше обзора и HTTP-копии',async()=>{
  items=[
    {title:'Документация Atlas Charts',url:'https://third.example/',score:1},
    {title:'Atlas Charts',url:'http://mirror.example/',score:0.9},
    {title:'Atlas Charts',url:'https://docs.example/',score:0.8}
  ];
  const {results}=await ask('документация Atlas Charts');
  assert.equal(results[0].description,'docs.example');
});

test('при одинаковом совпадении предпочтительна письменность запроса',()=>{
  const rows=['Atlas 설치','Atlas руководство'].map((title,i)=>({title,url:'https://example.org/'+i,score:1-i/2}));
  assert.equal(rank('Atlas',rows)[0],rows[1]);
  assert.equal(rank('Atlas 설치',rows)[0],rows[0]);
});

test('пропуск в середине источника не портит соседние предложения',()=>{
  const text='Океан хранит тепло. Незавершённый фрагмент [...] отдельного текста. Океан влияет на климат.';
  assert.equal(excerpt(text,'География','климат океан'),'Океан влияет на климат.');
});

test('короткий обрывок без конца предложения не попадает в карточку', async () => {
  items[0].content = 'Поиск работает благодаря';
  const {results} = await ask('поиск');
  const blocks = results[0].input_message_content.rich_message.blocks;
  assert.equal(blocks.length, 2);
  assert.equal(blocks.at(-1).text[0].url, items[0].url);
  assert.doesNotMatch(JSON.stringify(results[0]), /благодаря/);
});

test('после обрывка выбирается следующее целое предложение', () => {
  assert.equal(excerpt('Поиск работает благодаря\nПоиск использует индекс.', 'Обзор', 'поиск'),
    'Поиск использует индекс.');
});
