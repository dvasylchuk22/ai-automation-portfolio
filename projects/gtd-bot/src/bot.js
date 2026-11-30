import { SPHERES, T, R } from './schema.js';
import {
  queryAll, createPage, updatePage, archivePage, getPage, prop, nid,
  toTask,
} from './notion.js';
import { tg, send, edit, esc, downloadFile } from './telegram.js';
import { classify } from './ai.js';
import { transcribe } from './speech.js';
import { today, fmtShort } from './time.js';
import { taskCard, taskKb, dueMark } from './cards.js';
import { runWeeklyReview, weekStats, statsText } from './review.js';

const SPHERE_ORDER = [SPHERES.work, SPHERES.study, SPHERES.side, SPHERES.personal, null];
const NOT_DONE = { property: T.done, checkbox: { equals: false } };
const clampInt = (n, lo, hi) => (Number.isFinite(Number(n)) ? Math.max(lo, Math.min(hi, Math.round(Number(n)))) : null);
const validDate = (d) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);

export async function handleUpdate(u, env) {
  const msg = u.message;
  const cq = u.callback_query;
  const chatId = msg?.chat?.id ?? cq?.message?.chat?.id;
  if (String(chatId) !== String(env.CHAT_ID)) return; // бот тільки для вас
  if (cq) return onCallback(cq, env);
  if (!msg) return;
  const text = msg.text || msg.caption || '';
  if (text.startsWith('/')) return onCommand(msg, env);
  if (msg.reply_to_message && (await maybeReflection(msg, env))) return;
  if (text || msg.voice || msg.audio || msg.video_note) return onCapture(msg, env);
}

// ─────────────── Захоплення ───────────────

async function loadContext(env) {
  const tasks = await queryAll(env, env.TASKS_DB, NOT_DONE, [{ timestamp: 'created_time', direction: 'descending' }], 150);
  const ctx = { refs: {}, tasks: [] };
  tasks.map(toTask).forEach((x, i) => {
    x.ref = `T${i + 1}`;
    ctx.refs[x.ref] = x.id;
    ctx.tasks.push(x);
  });
  return ctx;
}

async function onCapture(msg, env) {
  await tg(env, 'sendChatAction', { chat_id: env.CHAT_ID, action: 'typing' }).catch(() => {});
  const t = today();
  const ctx = await loadContext(env);
  let text = msg.text || msg.caption || '';

  const media = msg.voice || msg.audio || msg.video_note;
  if (media) {
    const mime = media.mime_type || (msg.video_note ? 'video/mp4' : 'audio/ogg');
    try {
      const bytes = await downloadFile(env, media.file_id);
      text = await transcribe(env, { bytes, mime });
    } catch (e) {
      console.error('transcribe failed', e);
      return send(env, `⚠️ Не вдалось розпізнати голосове: ${esc(e.message)}`);
    }
    if (text) await send(env, `🎙 <i>${esc(text)}</i>`);
  }

  let result = null;
  try {
    result = await classify(env, { text, ctx, today: t });
  } catch (e) {
    console.error('classify failed', e);
  }

  if (!result?.items?.length) {
    const page = await createPage(env, env.TASKS_DB, {
      [T.title]: prop.title(text || 'Голосове повідомлення (розібрати)'),
      [T.source]: prop.text(text),
    });
    const task = toTask(page);
    return send(env, `🤔 Не вдалось розібрати автоматично — записав як є.\n\n${taskCard(task)}`, taskKb(task));
  }

  const raw = text;

  for (const it of result.items) {
    try {
      await applyItem(env, it, ctx, raw, t);
    } catch (e) {
      await send(env, `⚠️ Не зміг зберегти «${esc(it.title)}»: ${esc(e.message)}`);
    }
  }
}

async function applyItem(env, it, ctx, raw, t) {
  const ref = (r) => (r && r.trim().toUpperCase().startsWith('T') ? ctx.refs[r.trim().toUpperCase()] : null);
  const sphere = SPHERES[it.sphere] || null;
  const diff = clampInt(it.difficulty, 1, 5);
  const due = validDate(it.due);

  if (it.action === 'complete') {
    const tid = ref(it.match_ref);
    if (tid) {
      const page = await updatePage(env, tid, { [T.done]: prop.checkbox(true), [T.doneAt]: prop.date(t) });
      const task = toTask(page);
      return send(env, `🎉 <b>Зараховано!</b>\n\n${taskCard(task)}`, taskKb(task));
    }
  }

  if (it.action === 'update') {
    const tid = ref(it.match_ref);
    if (tid) {
      const page = await updatePage(env, tid, {
        [T.title]: prop.title(it.title),
        [T.sphere]: prop.select(sphere),
        [T.diff]: prop.num(diff),
        [T.due]: prop.date(due),
        [T.note]: prop.text(it.notes),
      });
      const task = toTask(page);
      return send(env, `🔄 <b>Оновив дубль</b>\n\n${taskCard(task)}`, taskKb(task));
    }
  }

  const isDone = it.action === 'complete';
  const page = await createPage(env, env.TASKS_DB, {
    [T.title]: prop.title(it.title),
    [T.sphere]: prop.select(sphere),
    [T.diff]: prop.num(diff),
    [T.due]: prop.date(due),
    [T.done]: prop.checkbox(isDone),
    [T.doneAt]: prop.date(isDone ? t : null),
    [T.note]: prop.text(it.notes),
    [T.source]: prop.text(raw),
  });
  const task = toTask(page);
  const prefix = isDone ? '🎉 <b>Записав у досягнення тижня</b>\n\n' : '';
  return send(env, prefix + taskCard(task), taskKb(task));
}

// ─────────────── Кнопки ───────────────

const cycle = (list, cur) => list[(list.indexOf(cur) + 1) % list.length];

async function onCallback(cq, env) {
  const [op, id, arg] = (cq.data || '').split(':');
  const mid = cq.message.message_id;
  const t = today();
  let toast = '';
  try {
    if (op === 'ld') {
      // галочка у списку /today: arg = id
      await updatePage(env, arg, { [T.done]: prop.checkbox(true), [T.doneAt]: prop.date(t) });
      const view = await todayView(env, id === 'all' ? '' : id);
      await edit(env, mid, view.text, view.kb);
      toast = '🎉 Зроблено!';
    } else if (op === 'x') {
      await archivePage(env, id);
      await edit(env, mid, '🗑 <s>Видалено</s>', []);
      toast = 'Видалено';
    } else {
      const page = await getPage(env, id);
      let upd = null;
      if (op === 'd') { upd = { [T.done]: prop.checkbox(true), [T.doneAt]: prop.date(t) }; toast = '🎉 Зроблено!'; }
      if (op === 'u') upd = { [T.done]: prop.checkbox(false), [T.doneAt]: prop.date(null) };
      if (op === 's') {
        const cur = page.properties[T.sphere]?.select?.name;
        const nxt = cycle(Object.values(SPHERES), cur);
        upd = { [T.sphere]: prop.select(nxt) };
        toast = nxt;
      }
      if (op === 'h') {
        const cur = page.properties[T.diff]?.number || 0;
        const nxt = (cur % 5) + 1;
        upd = { [T.diff]: prop.num(nxt) };
        toast = `Складність ${nxt}/5`;
      }
      if (upd) {
        const np = await updatePage(env, id, upd);
        const task = toTask(np);
        await edit(env, mid, taskCard(task), taskKb(task));
      }
    }
  } catch (e) {
    toast = '⚠️ ' + e.message.slice(0, 150);
  }
  return tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: toast }).catch(() => {});
}

// ─────────────── Рефлексія на тижневий огляд ───────────────

async function maybeReflection(msg, env) {
  if (!env.REVIEWS_DB) return false;
  const mid = msg.reply_to_message.message_id;
  const rows = await queryAll(env, env.REVIEWS_DB, { property: R.tgMsg, number: { equals: mid } }, null, 1);
  if (!rows.length) return false;
  const page = rows[0];
  const prev = (page.properties[R.reflection]?.rich_text || []).map((x) => x.plain_text).join('');
  const add = msg.text || msg.caption || '';
  await updatePage(env, page.id, { [R.reflection]: prop.text((prev ? prev + '\n\n' : '') + add) });
  await send(env, '📝 Зберіг у рефлексію тижня. Гарних вихідних!');
  return true;
}

// ─────────────── Команди ───────────────

const HELP = `<b>Як користуватись</b>

Просто пиши або надиктовуй голосом задачі — я запишу список у Notion. ✔️ Готово або 🗑 в Telegram, або відмічай прямо в Notion.

<b>Приклади</b>
• «Завтра надіслати Олені звіт по SPARC»
• «Чекаю від Івана договір»
• «Зробив презентацію для Campus Platform» → зарахую

<b>Команди</b>
/today — відкриті задачі (можна /today робота, /today навчання)
/week — статистика тижня
/review — тижневий огляд зараз
/dashboard — дашборд

☀️ Щодня о 8:30 — ранковий список того, що треба закрити (беззвучно). 🗓 Щоп'ятниці о 20:00 — тижневий огляд.`;

async function onCommand(msg, env) {
  const [cmdRaw, ...rest] = (msg.text || '').trim().split(/\s+/);
  const cmd = cmdRaw.split('@')[0].toLowerCase();
  const arg = rest.join(' ');
  switch (cmd) {
    case '/start':
    case '/help':
      return send(env, HELP);
    case '/today':
    case '/next': {
      const v = await todayView(env, arg);
      return send(env, v.text, v.kb);
    }
    case '/week': {
      const s = await weekStats(env);
      return send(env, statsText(s));
    }
    case '/review':
      return runWeeklyReview(env);
    case '/dashboard':
      return send(env, `📊 <a href="${env.PUBLIC_URL}/#k=${env.DASH_KEY}">Відкрити дашборд</a>\n<i>Посилання приватне — нікому не пересилай.</i>`);
    default:
      return send(env, 'Не знаю такої команди. /help');
  }
}

function parseFilter(arg) {
  const a = (arg || '').toLowerCase().trim();
  if (!a) return { code: 'all', fn: () => true, label: '' };
  if (/роб|work/.test(a)) return { code: 'work', fn: (t) => t.sphere === SPHERES.work, label: SPHERES.work };
  if (/навч|study/.test(a)) return { code: 'study', fn: (t) => t.sphere === SPHERES.study, label: SPHERES.study };
  if (/додатков|side/.test(a)) return { code: 'side', fn: (t) => t.sphere === SPHERES.side, label: SPHERES.side };
  if (/особ|перс|pers/.test(a)) return { code: 'personal', fn: (t) => t.sphere === SPHERES.personal, label: SPHERES.personal };
  if (/легк|easy|швид/.test(a)) return { code: 'easy', fn: (t) => (t.diff || 3) <= 2, label: 'легкі' };
  return { code: 'all', fn: () => true, label: '' };
}

export async function todayView(env, arg) {
  const t = today();
  const f = parseFilter(arg);
  const all = (await queryAll(env, env.TASKS_DB, NOT_DONE)).map(toTask);
  const next = all
    .filter((x) => f.fn(x))
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (b.diff || 0) - (a.diff || 0));
  const shown = next.slice(0, 25);
  const lines = [`📋 <b>Відкриті задачі</b>${f.label ? ` · ${esc(f.label)}` : ''} (${next.length})`];
  const kb = [];
  let n = 0;
  for (const sph of SPHERE_ORDER) {
    const group = shown.filter((x) => (x.sphere || null) === sph);
    if (!group.length) continue;
    lines.push('', `<b>${sph || '❔ Без сфери'}</b>`);
    for (const x of group) {
      n++;
      const meta = [x.diff ? `⚙️${x.diff}` : '', x.due ? `📅${fmtShort(x.due)}` : ''].filter(Boolean).join(' · ');
      lines.push(`${n}. ${dueMark(x.due, t)}${esc(x.title)}${meta ? ` <i>${meta}</i>` : ''}`);
      x.n = n;
    }
  }
  const ordered = SPHERE_ORDER.flatMap((s) => shown.filter((x) => (x.sphere || null) === s));
  for (let i = 0; i < ordered.length; i += 5) {
    kb.push(ordered.slice(i, i + 5).map((x) => ({ text: `✔️ ${x.n}`, callback_data: `ld:${f.code}:${x.id}` })));
  }
  if (!next.length) lines.push('', 'Порожньо. Все зроблено 🎉');
  if (next.length > shown.length) lines.push('', `<i>…і ще ${next.length - shown.length}. Звузь: /today робота</i>`);
  return { text: lines.join('\n'), kb };
}

export { nid };
