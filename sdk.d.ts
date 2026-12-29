// Subset of Telegram Serverless SDK used by the handlers.
declare module "sdk" {
  type Options = import("@grammyjs/types").Opts<never>
  export const api: {
    getMe(): Promise<{username:string}>
    answerInlineQuery(args: Options["answerInlineQuery"]): Promise<true>
    sendMessage(args: Options["sendMessage"]): Promise<unknown>
  }
  export function fetch(url: string, init?: {
    method?: string
    headers?: Record<string, string>
    body?: string
  }): Promise<{ok: boolean, text(): Promise<string>, json(): Promise<unknown>}>
}
declare module "sdk" {
  export const kv: {
    get(key: string): Promise<unknown>
    incr(key: string, delta: number, options?: { ttl: number }): Promise<number>
  }
  export const cache: {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown, options: { ttl: number }): Promise<boolean>
    incr(key: string, delta: number, options: { ttl: number }): Promise<number>
  }
}
