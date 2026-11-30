import { MAX_AGE_HOURS, MAX_PER_SOURCE_PER_RUN } from "./config";
import { prefilter, scoreBatch } from "./filter";
import { collectAll } from "./sources";
import { sendHtml } from "./telegram";
import type { Env, ItemRow } from "./types";
import { chunk, escapeHtml, makeId, normalizeTitle, nowSec, sleep, truncate } from "./util";
import { writePost } from "./writer";

// ---------- Етап A: збір ----------
export async function collectStage(env: Env) {
  const raw = await collectAll(env);
  const { keep, drop } = prefilter(raw);
  const now = nowSec();
  const stmts: D1PreparedStatement[] = [];
  const insert = env.DB.prepare(
    `INSERT OR IGNORE INTO items (id, source, kind, title, url, title_norm, body, engagement, published_at, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const [list, status] of [[keep, "new"], [drop, "dropped"]] as const) {
    for (const it of list) {
      stmts.push(
        insert.bind(
          await makeId(it.url), it.source, it.kind, truncate(it.title, 300), it.url, normalizeTitle(it.title),
          truncate(it.body, 4000), it.engagement, it.publishedAt, status, now, now,
        ),
      );
    }
  }
  for (const part of chunk(stmts, 100)) await env.DB.batch(part);
  const summary = { collected: raw.length, passedPrefilter: keep.length };
  console.log("collect", summary);
  return summary;
}

// ---------- Етап B: оцінка ----------
export async function scoreStage(env: Env) {
  const now = nowSec();
  const cutoff = now - MAX_AGE_HOURS * 3600;
  await env.DB.prepare(`UPDATE items SET status='dropped', updated_at=? WHERE status IN ('new','scored') AND published_at < ?`)
    .bind(now, cutoff).run();

  const rows = (
    await env.DB.prepare(
      `SELECT * FROM items WHERE status='new'
       ORDER BY CASE WHEN source LIKE 'youtube:%' OR kind='article' THEN 0 ELSE 1 END, engagement DESC LIMIT ?`,
    ).bind(Number(env.MAX_TO_SCORE)).all<ItemRow>()
  ).results;
  if (!rows.length) return { scored: 0 };

  const published = (
    await env.DB.prepare(`SELECT title FROM items WHERE status='published' ORDER BY updated_at DESC LIMIT 30`).all<{ title: string }>()
  ).results.map((r) => r.title);
  const rejected = (
    await env.DB.prepare(`SELECT title FROM items WHERE status='rejected' ORDER BY updated_at DESC LIMIT 15`).all<{ title: string }>()
  ).results.map((r) => r.title);

  const minScore = Number(env.MIN_SCORE);
  let scored = 0;
  let good = 0;
  for (const batch of chunk(rows, 10)) {
    try {
      const scores = await scoreBatch(env, batch, published, rejected);
      const upd = env.DB.prepare(`UPDATE items SET status=?, score=?, score_reason=?, updated_at=? WHERE id=?`);
      await env.DB.batch(
        scores.map((s) => upd.bind(s.total >= minScore ? "scored" : "low_score", s.total, s.reason, nowSec(), s.id)),
      );
      scored += scores.length;
      good += scores.filter((s) => s.total >= minScore).length;
    } catch (e) {
      console.error("scoring batch failed, will retry next run", e);
      break; // решта лишається 'new' до наступного запуску
    }
    await sleep(4000); // не впираємося в ліміт запитів за хвилину
  }
  const summary = { toScore: rows.length, scored, aboveThreshold: good };
  console.log("score", summary);
  return summary;
}

// ---------- Етап C: написання постів і відправка ----------
export async function publishStage(env: Env) {
  const now = nowSec();
  const dayStart = Math.floor(now / 86400) * 86400; // доба за UTC
  const sentToday =
    (await env.DB.prepare(`SELECT COUNT(*) AS n FROM items WHERE sent_at >= ?`).bind(dayStart).first<{ n: number }>())?.n ?? 0;
  const quota = Math.min(Number(env.PER_RUN_MAX), Number(env.DAILY_MAX) - sentToday);
  if (quota <= 0) return { sent: 0, note: "денний ліміт вичерпано" };

  const candidates = (
    await env.DB.prepare(`SELECT * FROM items WHERE status='scored' AND score >= ? ORDER BY score DESC LIMIT 20`)
      .bind(Number(env.MIN_SCORE)).all<ItemRow>()
  ).results;

  const perSource: Record<string, number> = {};
  let sent = 0;
  let attempts = 0;
  let lastError: string | null = null;
  for (const it of candidates) {
    if (sent >= quota || attempts >= quota + 3) break;
    if ((perSource[it.source] ?? 0) >= MAX_PER_SOURCE_PER_RUN) continue;
    attempts++;
    try {
      const res = await writePost(env, it);
      if (res.skip) {
        await env.DB.prepare(`UPDATE items SET status='low_score', score_reason=?, updated_at=? WHERE id=?`)
          .bind(`після читання: ${res.reason}`, nowSec(), it.id).run();
        continue;
      }
      if (env.MODE === "auto") {
        let allOk = true;
        for (const part of res.html) {
          const r = await sendHtml(env, env.CHANNEL_ID, part);
          if (!r.ok) { allOk = false; break; }
        }
        if (!allOk) continue;
        await env.DB.prepare(`UPDATE items SET status='published', post_text=?, sent_at=?, updated_at=? WHERE id=?`)
          .bind(JSON.stringify(res.html), nowSec(), nowSec(), it.id).run();
      } else {
        const header = `🔎 <b>${it.score?.toFixed(1)}/10</b> · ${escapeHtml(it.score_reason ?? "")}\n\n`;
        const keyboard = {
          reply_markup: {
            inline_keyboard: [[
              { text: "✅ Опублікувати", callback_data: `p:${it.id}` },
              { text: "❌ Відхилити", callback_data: `r:${it.id}` },
            ]],
          },
        };
        let allOk = true;
        for (let i = 0; i < res.html.length; i++) {
          const isLast = i === res.html.length - 1;
          const body = i === 0 ? header + res.html[i] : res.html[i];
          const r = await sendHtml(env, env.ADMIN_CHAT_ID, body, isLast ? keyboard : {});
          if (!r.ok) { allOk = false; break; }
        }
        if (!allOk) continue;
        await env.DB.prepare(`UPDATE items SET status='review', post_text=?, sent_at=?, updated_at=? WHERE id=?`)
          .bind(JSON.stringify(res.html), nowSec(), nowSec(), it.id).run();
      }
      perSource[it.source] = (perSource[it.source] ?? 0) + 1;
      sent++;
    } catch (e) {
      lastError = String(e instanceof Error ? e.message : e).slice(0, 1500);
      console.error("write/send failed", it.id, e);
    }
    await sleep(3000);
  }
  const summary = { candidates: candidates.length, sent, mode: env.MODE, lastError };
  console.log("publish", summary);
  return summary;
}
