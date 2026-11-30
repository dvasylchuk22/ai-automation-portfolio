import { SPHERES, T, R } from './schema.js';
import { queryAll, createPage, prop, toTask } from './notion.js';
import { send, esc } from './telegram.js';
import { writeReview } from './ai.js';
import { today, addDays, fmtDate, fmtShort, daysSince } from './time.js';
import { dueMark } from './cards.js';

const NOT_DONE = { property: T.done, checkbox: { equals: false } };

export async function weekStats(env) {
  const t = today();
  const from = addDays(t, -6);
  const prevFrom = addDays(t, -13);
  const [done14, open, captured] = await Promise.all([
    queryAll(env, env.TASKS_DB, {
      and: [{ property: T.done, checkbox: { equals: true } }, { property: T.doneAt, date: { on_or_after: prevFrom } }],
    }).then((r) => r.map(toTask)),
    queryAll(env, env.TASKS_DB, NOT_DONE).then((r) => r.map(toTask)),
    queryAll(env, env.TASKS_DB, { timestamp: 'created_time', created_time: { on_or_after: from } }).then((r) => r.length),
  ]);
  const done = done14.filter((x) => x.doneAt >= from);
  const prevDone = done14.filter((x) => x.doneAt < from);
  const pts = (arr) => arr.reduce((s, x) => s + (x.diff || 1), 0);
  const bySphere = Object.values(SPHERES).map((s) => ({
    sphere: s,
    count: done.filter((x) => x.sphere === s).length,
    points: pts(done.filter((x) => x.sphere === s)),
  }));
  return {
    today: t, from,
    done, prevDone, points: pts(done), prevPoints: pts(prevDone), bySphere,
    hardest: done.filter((x) => (x.diff || 0) >= 4),
    overdue: open.filter((x) => x.due && x.due < t),
    captured,
  };
}

const trend = (a, b) => (a > b ? '↑' : a < b ? '↓' : '→');

export function statsText(s) {
  const lines = [
    `📊 <b>Тиждень ${fmtDate(s.from)} – ${fmtDate(s.today)}</b>`,
    '',
    `✅ Зроблено: <b>${s.done.length}</b> ${trend(s.done.length, s.prevDone.length)} (мин. тиждень ${s.prevDone.length})`,
    `⚙️ Очки складності: <b>${s.points}</b> ${trend(s.points, s.prevPoints)} (мин. ${s.prevPoints})`,
    s.bySphere.map((b) => `${b.sphere} ${b.count}`).join(' · '),
    `📥 Записано нового: ${s.captured}`,
  ];
  if (s.hardest.length) lines.push(`💪 Найважче: ${s.hardest.slice(0, 5).map((x) => esc(x.title)).join('; ')}`);
  return lines.join('\n');
}

function hygieneText(s) {
  const lines = ['🧹 <b>Перед новим тижнем</b>'];
  if (s.overdue.length) lines.push(`🔴 Прострочено: ${s.overdue.slice(0, 6).map((x) => `${esc(x.title)} (${fmtShort(x.due)})`).join('; ')}`);
  else lines.push('Нічого простроченого ✔️');
  return lines.join('\n');
}

export async function runWeeklyReview(env) {
  const s = await weekStats(env);
  const facts = {
    period: `${s.from} — ${s.today}`,
    done: s.done.map((x) => ({ title: x.title, sphere: x.sphere, difficulty: x.diff })),
    done_previous_week: s.prevDone.length,
    points: s.points,
    points_previous_week: s.prevPoints,
    overdue: s.overdue.map((x) => x.title),
  };

  let ai = null;
  try {
    ai = await writeReview(env, facts);
  } catch (e) {
    console.error('review AI failed', e);
  }

  const parts = [`🗓 <b>Тижневий огляд</b>`, '', statsText(s)];
  if (ai) {
    parts.push('', `🏆 <b>Чого досягнув</b>\n${esc(ai.achievements)}`);
    if (ai.focus_next_week?.length) parts.push('', `🧭 <b>Фокус на наступний тиждень</b>\n${ai.focus_next_week.map((x) => `• ${esc(x)}`).join('\n')}`);
  } else if (s.done.length) {
    parts.push('', `🏆 <b>Зроблено</b>\n${s.done.slice(0, 15).map((x) => `• ${esc(x.title)}`).join('\n')}`);
  }
  parts.push('', hygieneText(s));
  if (ai?.questions?.length) {
    parts.push('', `💬 <b>Для рефлексії</b>\n${ai.questions.map((q, i) => `${i + 1}. ${esc(q)}`).join('\n')}`);
  }
  parts.push('', '<i>Відповідай (reply) на це повідомлення — збережу як рефлексію тижня в Notion.</i>');

  const text = parts.join('\n');
  const msg = await send(env, text);

  if (env.REVIEWS_DB) {
    const plain = text.replace(/<[^>]+>/g, '');
    await createPage(env, env.REVIEWS_DB, {
      [R.title]: prop.title(`Огляд ${fmtDate(s.from)} – ${fmtDate(s.today)}`),
      [R.week]: prop.date(s.from),
      [R.summary]: prop.text(plain),
      [R.tgMsg]: prop.num(msg?.message_id),
      [R.doneCount]: prop.num(s.done.length),
      [R.points]: prop.num(s.points),
    }).catch((e) => console.error('save review failed', e));
  }
}

export async function runMorning(env) {
  const t = today();
  const next = (await queryAll(env, env.TASKS_DB, NOT_DONE)).map(toTask);
  if (!next.length) return;
  const line = (x) => `• ${dueMark(x.due, t)}${esc(x.title)}${x.due ? ` <i>до ${fmtShort(x.due)}</i>` : ''} <i>(${daysSince(x.created, t)} дн.)</i>`;
  const lines = ['☀️ <b>Доброго ранку! Ось що треба закрити сьогодні</b>'];
  for (const sph of Object.values(SPHERES)) {
    const group = next.filter((x) => x.sphere === sph).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    if (!group.length) continue;
    lines.push('', `<b>${sph}</b>`, ...group.map(line));
  }
  if (env.NOTION_URL) lines.push('', `📓 <a href="${env.NOTION_URL}">Відкрити в Notion</a>`);
  if (env.PUBLIC_URL && env.DASH_KEY) lines.push(`📊 <a href="${env.PUBLIC_URL}/#k=${env.DASH_KEY}">Дашборд</a>`);
  return send(env, lines.join('\n'), null, { disable_notification: true });
}
