// Use the pinned CLI's run API directly: the interactive "run" command prints its arguments.
import { resolveToken } from '../node_modules/@tgcloud/cli/src/core/credentials.js';
import { askPassword, closePrompts } from '../node_modules/@tgcloud/cli/src/utils/prompt.js';
import { runFunction } from '../node_modules/@tgcloud/cli/src/api/endpoints.js';

if (process.env.TGCLOUD_DEBUG || process.env.TG_CLOUD_API_URL || process.env.TGCLOUD_BETA) {
  throw Error('Отключите отладку и переопределения адреса tgcloud.');
}
const token = await resolveToken();
const key = (process.env.TAVILY_API_KEY || await askPassword('Tavily API key: '))?.trim();
closePrompts();
if (!key) throw Error('Нужен ключ Tavily');

// This one-off task is never deployed or exposed as an endpoint.
const name = 'tasks/configure';
const source = `
import { kv } from 'sdk';
export default async function configure({ key }) {
  await kv.set('tavily.key', key);
  return true;
}`;
try {
  const response = await runFunction(token, name, { [name]: source }, { key });
  if (response.result !== true) throw Error();
  console.log('Ключ сохранён в Telegram KV.');
} catch {
  console.error('Запись ключа не подтверждена. Проверьте доступ к Telegram Serverless.');
  process.exitCode = 1;
}
