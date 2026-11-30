import type { Env } from "./types";

export async function tg(env: Env, method: string, payload: Record<string, unknown>): Promise<any> {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const j = (await r.json()) as any;
  if (!j.ok) console.error(`telegram ${method} failed:`, j.description);
  return j;
}

export const sendHtml = (env: Env, chatId: string, html: string, extra: Record<string, unknown> = {}) =>
  tg(env, "sendMessage", { chat_id: chatId, text: html, parse_mode: "HTML", ...extra });
