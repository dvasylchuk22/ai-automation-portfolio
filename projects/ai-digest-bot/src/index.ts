import { collectStage, publishStage, scoreStage } from "./pipeline";
import { sendHtml, tg } from "./telegram";
import type { Env, ItemRow } from "./types";
import { escapeHtml, nowSec } from "./util";
import { writePost } from "./writer";

function parsePostParts(postText: string | null): string[] {
  if (!postText) return [];
  try {
    const parsed = JSON.parse(postText);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {
    // старі записи зберігали post_text як звичайний HTML-рядок
  }
  return [postText];
}

type Stage = "collect" | "score" | "publish";
const STAGES: Record<Stage, (env: Env) => Promise<unknown>> = {
  collect: collectStage,
  score: scoreStage,
  publish: publishStage,
};
// хвилина в cron-виразі визначає етап (див. wrangler.toml)
const STAGE_BY_MINUTE: Record<string, Stage> = { "0": "collect", "10": "score", "20": "publish" };

async function handleTelegram(env: Env, update: any) {
  // /id — підказує chat id (для налаштування ADMIN_CHAT_ID і CHANNEL_ID)
  const msg = update.message ?? update.channel_post;
  if (msg?.text?.trim() === "/id") {
    await sendHtml(env, String(msg.chat.id), `chat id: <code>${msg.chat.id}</code>`);
    return;
  }

  const cq = update.callback_query;
  if (!cq) return;
  const answer = (text: string) => tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text });
  if (String(cq.from?.id) !== env.ADMIN_CHAT_ID) return answer("Немає доступу");

  const [action, id] = String(cq.data ?? "").split(":");
  if (action === "noop") return answer("");
  const row = await env.DB.prepare(`SELECT * FROM items WHERE id=?`).bind(id).first<ItemRow>();
  if (!row || row.status !== "review") return answer("Вже оброблено");

  const setLabel = (label: string) =>
    tg(env, "editMessageReplyMarkup", {
      chat_id: cq.message.chat.id,
      message_id: cq.message.message_id,
      reply_markup: { inline_keyboard: [[{ text: label, callback_data: "noop" }]] },
    });

  if (action === "p") {
    const parts = parsePostParts(row.post_text);
    for (const part of parts) {
      const r = await sendHtml(env, env.CHANNEL_ID, part);
      if (!r.ok) return answer(`Помилка: ${r.description ?? "невідомо"}`.slice(0, 190));
    }
    await env.DB.prepare(`UPDATE items SET status='published', updated_at=? WHERE id=?`).bind(nowSec(), id).run();
    await setLabel("✅ Опубліковано");
    return answer("Опубліковано");
  }
  if (action === "r") {
    await env.DB.prepare(`UPDATE items SET status='rejected', updated_at=? WHERE id=?`).bind(nowSec(), id).run();
    await setLabel("❌ Відхилено");
    return answer("Відхилено — бот це врахує");
  }
}

export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const stage = STAGE_BY_MINUTE[controller.cron.split(" ")[0]];
    if (stage) ctx.waitUntil(STAGES[stage](env));
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/telegram" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      const update = await request.json();
      ctx.waitUntil(handleTelegram(env, update).catch((e) => console.error("tg handler", e)));
      return new Response("ok");
    }

    // Ручний запуск етапу для тестів: /run?stage=collect&key=ADMIN_KEY
    if (url.pathname === "/run") {
      if (url.searchParams.get("key") !== env.ADMIN_KEY) return new Response("forbidden", { status: 403 });
      const stage = url.searchParams.get("stage");

      // /run?stage=list&key=... — останні 10 записів зі статусом scored/review/published, щоб обрати id для preview
      if (stage === "list") {
        const rows = (
          await env.DB.prepare(
            `SELECT id, score, title, status FROM items WHERE status IN ('scored','review','published') ORDER BY updated_at DESC LIMIT 10`,
          ).all<{ id: string; score: number | null; title: string; status: string }>()
        ).results;
        return Response.json(rows);
      }

      // /run?stage=preview&id=<item_id>&key=... — перегенерувати пост і надіслати в ADMIN_CHAT_ID без кнопок і без зміни статусу
      if (stage === "preview") {
        const id = url.searchParams.get("id");
        if (!id) return new Response("потрібен ?id=<item_id>", { status: 400 });
        const row = await env.DB.prepare(`SELECT * FROM items WHERE id=?`).bind(id).first<ItemRow>();
        if (!row) return new Response("запис не знайдено", { status: 404 });
        try {
          const res = await writePost(env, row);
          if (res.skip) {
            await sendHtml(env, env.ADMIN_CHAT_ID, `⚠️ <b>ПРЕВ'Ю</b> — ${escapeHtml(row.title)}\nмодель пропустила: ${escapeHtml(res.reason)}`);
            return Response.json({ skip: true, reason: res.reason });
          }
          for (let i = 0; i < res.html.length; i++) {
            const body = i === 0 ? `🔍 <b>ПРЕВ'Ю</b>\n\n${res.html[i]}` : res.html[i];
            await sendHtml(env, env.ADMIN_CHAT_ID, body);
          }
          return Response.json({ ok: true, parts: res.html.length });
        } catch (e) {
          return Response.json({ error: String(e) }, { status: 500 });
        }
      }

      if (!stage || !(stage in STAGES)) return new Response("stage має бути collect | score | publish | preview | list", { status: 400 });
      try {
        return Response.json(await STAGES[stage as Stage](env));
      } catch (e) {
        return Response.json({ error: String(e) }, { status: 500 });
      }
    }

    return new Response("ai-digest-bot is running");
  },
};
