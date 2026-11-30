// Smoke-тест з фейковими Telegram / Notion / Gemini — перевіряє всі основні потоки без мережі.
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { handleUpdate } from '../src/bot.js';
import { dashboardData } from '../src/dashboard.js';
import { tasksSchema, reviewsSchema, T } from '../src/schema.js';
import { today } from '../src/time.js';

const env = {
  TELEGRAM_TOKEN: 'x', NOTION_TOKEN: 'x', GEMINI_KEY: 'x', ELEVENLABS_KEY: 'x', WEBHOOK_SECRET: 'sec', DASH_KEY: 'dk',
  PUBLIC_URL: 'https://gtd.test', CHAT_ID: '42', GEMINI_MODEL: 'gemini-test',
  TASKS_DB: 'a'.repeat(32), REVIEWS_DB: 'd'.repeat(32),
};
const schemas = {
  [env.TASKS_DB]: tasksSchema(), [env.REVIEWS_DB]: reviewsSchema(),
};

// ── Fake Notion ──
const pages = new Map();
let seq = 0;
const newId = () => (++seq).toString(16).padStart(32, '0');
function hydrate(dbId, props) {
  const out = {};
  for (const [name, def] of Object.entries(schemas[dbId])) {
    const type = Object.keys(def)[0];
    const v = props[name];
    if (type === 'created_time') continue;
    if (!v) { out[name] = { type, [type]: type === 'title' || type === 'rich_text' || type === 'multi_select' || type === 'relation' ? [] : null }; continue; }
    const val = v[type];
    if (type === 'title' || type === 'rich_text') out[name] = { type, [type]: val.map((x) => ({ plain_text: x.text.content })) };
    else out[name] = { type, [type]: val };
  }
  return out;
}
function matches(p, f) {
  if (!f) return true;
  if (f.and) return f.and.every((x) => matches(p, x));
  if (f.or) return f.or.some((x) => matches(p, x));
  if (f.timestamp === 'created_time') return p.created_time.slice(0, 10) >= f.created_time.on_or_after;
  const prop = p.properties[f.property];
  assert.ok(prop, `filter on unknown property "${f.property}"`);
  if (f.select) return (prop.select?.name ?? null) === f.select.equals;
  if (f.number) return prop.number === f.number.equals;
  if (f.checkbox) return !!prop.checkbox === f.checkbox.equals;
  if (f.date) { const d = prop.date?.start; return !!d && d >= f.date.on_or_after; }
  throw new Error('unsupported filter ' + JSON.stringify(f));
}
function notionFake(method, path, body) {
  let m;
  if (method === 'POST' && (m = path.match(/^\/databases\/(\w+)\/query$/))) {
    const res = [...pages.values()].filter((p) => !p.archived && p.parent.database_id === m[1] && matches(p, body.filter));
    return { results: res, has_more: false };
  }
  if (method === 'POST' && path === '/pages') {
    const dbId = body.parent.database_id;
    for (const k of Object.keys(body.properties)) assert.ok(schemas[dbId][k], `unknown property "${k}"`);
    const id = newId();
    const p = { id, url: 'https://notion.so/' + id, parent: { database_id: dbId }, created_time: new Date().toISOString(), properties: hydrate(dbId, body.properties) };
    pages.set(id, p);
    return p;
  }
  if ((m = path.match(/^\/pages\/(\w+)$/))) {
    const p = pages.get(m[1].replace(/-/g, ''));
    if (!p) return { __status: 404, message: 'not found' };
    if (method === 'PATCH') {
      if (body.archived) p.archived = true;
      if (body.properties) {
        for (const k of Object.keys(body.properties)) assert.ok(schemas[p.parent.database_id][k], `unknown property "${k}"`);
        Object.assign(p.properties, hydrate(p.parent.database_id, { ...Object.fromEntries(Object.entries(p.properties).map(([k, v]) => [k, reverse(v)])), ...body.properties }));
      }
    }
    return p;
  }
  throw new Error('unhandled notion ' + method + ' ' + path);
}
function reverse(v) {
  const type = v.type;
  if (type === 'title' || type === 'rich_text') return { [type]: v[type].map((x) => ({ text: { content: x.plain_text } })) };
  return { [type]: v[type] };
}

// ── Fake ElevenLabs ──
let nextTranscript = null;

// ── Fake Gemini ──
let nextClassify = null;
const geminiCalls = [];
function geminiFake(body) {
  geminiCalls.push(body);
  const sys = body.systemInstruction.parts[0].text;
  const out = sys.includes('коуч')
    ? { achievements: 'Добрий тиждень.', focus_next_week: ['Фокус 1'], questions: ['Що вдалось?', 'Що заважало?', 'Що змінити?'] }
    : nextClassify;
  return { candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] };
}

// ── Fake Telegram ──
const sent = [];
let msgId = 100;
function tgFake(method, body) {
  sent.push({ method, body });
  if (method === 'sendMessage') return { ok: true, result: { message_id: ++msgId } };
  if (method === 'getFile') return { ok: true, result: { file_path: 'voice/1.ogg' } };
  return { ok: true, result: true };
}

globalThis.fetch = async (url, init = {}) => {
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
  const json = (j, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
  if (url.startsWith('https://api.notion.com/v1')) {
    const r = notionFake(init.method, url.slice('https://api.notion.com/v1'.length), body);
    return json(r, r.__status || 200);
  }
  if (url.includes('generativelanguage')) return json(geminiFake(body));
  if (url === 'https://api.elevenlabs.io/v1/speech-to-text') return json({ text: nextTranscript });
  if (url.startsWith('https://api.telegram.org/file/')) return new Response(new Uint8Array([1, 2, 3]));
  if (url.startsWith('https://api.telegram.org/')) return json(tgFake(url.split('/').pop(), body));
  throw new Error('unexpected fetch ' + url);
};

const lastSends = (n) => sent.filter((s) => s.method === 'sendMessage').slice(-n).map((s) => s.body);
const msg = (text, extra = {}) => ({ message: { message_id: 1, chat: { id: 42, type: 'private' }, text, ...extra } });
const t = today();

// 1. Чужий чат ігнорується
await handleUpdate({ message: { chat: { id: 7 }, text: 'hi' } }, env);
assert.equal(sent.length, 0);

// 2. Кілька задач в одному повідомленні + делеговане як примітка
nextClassify = { items: [
  { action: 'create', title: 'Надіслати Олені звіт по SPARC', sphere: 'work', difficulty: 2, due: t },
  { action: 'create', title: 'Курс про AI для студентів', sphere: 'side', difficulty: 3 },
  { action: 'create', title: 'Отримати договір', sphere: 'work', difficulty: 1, notes: '⏳ Чекаю від Івана' },
] };
await handleUpdate(msg('багато всього'), env);
assert.equal([...pages.values()].filter((p) => p.parent.database_id === env.TASKS_DB).length, 3);
console.log('✓ capture: multiple tasks, delegated-as-note');

// 3. Кнопка «Зроблено»
const sparc = [...pages.values()].find((p) => p.properties[T.title]?.title?.[0]?.plain_text === 'Надіслати Олені звіт по SPARC');
await handleUpdate({ callback_query: { id: 'cq', data: `d:${sparc.id}`, message: { message_id: 5, chat: { id: 42 } } } }, env);
assert.equal(sparc.properties[T.done].checkbox, true);
assert.equal(sparc.properties[T.doneAt].date.start, t);
// Сфера циклічно
await handleUpdate({ callback_query: { id: 'cq', data: `s:${sparc.id}`, message: { message_id: 5, chat: { id: 42 } } } }, env);
assert.notEqual(sparc.properties[T.sphere].select.name, '💼 Робота');
console.log('✓ callbacks: done, sphere');

// 4. «Я зробив» → match на відкриту задачу
const idea = [...pages.values()].find((p) => p.properties[T.title]?.title?.[0]?.plain_text === 'Курс про AI для студентів');
nextClassify = { items: [{ action: 'complete', title: 'Курс про AI для студентів', sphere: 'side', difficulty: 2, match_ref: 'T1' }] };
const before = geminiCalls.length;
await handleUpdate(msg('зробив курс'), env);
const tprompt = geminiCalls[before].contents[0].parts[0].text;
const tRef = tprompt.match(/T(\d+): Курс про AI для студентів/);
assert.ok(tRef, 'open task listed in context');
if (tRef[1] !== '1') { // перезапуск з правильним ref
  nextClassify.items[0].match_ref = 'T' + tRef[1];
  await handleUpdate(msg('зробив курс'), env);
}
assert.equal(idea.properties[T.done].checkbox, true);
console.log('✓ complete by match');

// 5. Дублікат — action=update мерджить, а не створює новий
const dup = [...pages.values()].find((p) => p.properties[T.title]?.title?.[0]?.plain_text === 'Отримати договір');
nextClassify = { items: [{ action: 'update', title: 'Отримати підписаний договір від Івана', sphere: 'work', difficulty: 1, notes: '⏳ Чекаю від Івана, обіцяв до п\'ятниці', match_ref: 'T1' }] };
const beforeCount = pages.size;
await handleUpdate(msg('нагадування про договір з Іваном'), env);
const dupPrompt = geminiCalls.at(-1).contents[0].parts[0].text;
const dupRef = dupPrompt.match(/T(\d+): Отримати договір/);
if (dupRef && dupRef[1] !== '1') {
  nextClassify.items[0].match_ref = 'T' + dupRef[1];
  await handleUpdate(msg('нагадування про договір з Іваном'), env);
}
assert.equal(pages.size, beforeCount, 'no new page created on update');
assert.match(dup.properties[T.title].title[0].plain_text, /підписаний договір/);
console.log('✓ dedup via update');

// 6. Голосове — розшифровка через ElevenLabs, класифікація через Gemini з готовим текстом
nextTranscript = 'купити квитки до Львова';
nextClassify = { items: [{ action: 'create', title: 'Купити квитки до Львова', sphere: 'personal', difficulty: 1 }] };
await handleUpdate({ message: { message_id: 2, chat: { id: 42, type: 'private' }, voice: { file_id: 'f', mime_type: 'audio/ogg' } } }, env);
assert.match(geminiCalls.at(-1).contents[0].parts[0].text, /купити квитки до Львова/);
assert.match(lastSends(2)[0].text, /купити квитки/);
console.log('✓ voice');

// 7. Gemini зламався → записав як є
nextClassify = null;
await handleUpdate(msg('щось незрозуміле'), env);
assert.match(lastSends(1)[0].text, /записав як є/);

// 8. Команди
for (const c of ['/help', '/today', '/today робота', '/week', '/dashboard']) {
  const n = sent.length;
  await handleUpdate(msg(c), env);
  assert.ok(sent.length > n, c + ' sent nothing');
}
const todayMsg = sent.filter((s) => s.method === 'sendMessage').find((s) => s.body.text.startsWith('📋'));
assert.ok(todayMsg.body.reply_markup.inline_keyboard.length);
const ld = todayMsg.body.reply_markup.inline_keyboard[0][0].callback_data;
assert.ok(Buffer.byteLength(ld) <= 64);
await handleUpdate({ callback_query: { id: 'cq', data: ld, message: { message_id: 9, chat: { id: 42 } } } }, env);
console.log('✓ commands');

// 9. Тижневий огляд + рефлексія
await handleUpdate(msg('/review'), env);
const review = lastSends(1)[0];
assert.match(review.text, /Тижневий огляд/);
assert.match(review.text, /Добрий тиждень/);
const revId = msgId;
await handleUpdate(msg('Тиждень був норм', { reply_to_message: { message_id: revId } }), env);
const revPage = [...pages.values()].find((p) => p.parent.database_id === env.REVIEWS_DB);
assert.match(revPage.properties['Рефлексія'].rich_text[0].plain_text, /норм/);
console.log('✓ weekly review + reflection');

// 10. Дашборд
const dd = await dashboardData(env);
assert.ok(dd.tasks.length >= 5);
const r401 = await worker.fetch(new Request('https://x/api/data'), env, { waitUntil() {} });
assert.equal(r401.status, 401);
const r200 = await worker.fetch(new Request('https://x/api/data', { headers: { 'x-key': 'dk' } }), env, { waitUntil() {} });
assert.equal(r200.status, 200);
const html = await (await worker.fetch(new Request('https://x/'), env, { waitUntil() {} })).text();
assert.match(html, /GTD Dashboard/);
// Webhook secret
const bad = await worker.fetch(new Request('https://x/tg', { method: 'POST', body: '{}' }), env, { waitUntil() {} });
assert.equal(bad.status, 401);
console.log('✓ dashboard + auth');

// 11. Cron: п'ятниця 20:00 Києва (літо = 17:00 UTC)
const waits = [];
const ctx = { waitUntil: (p) => waits.push(p) };
await worker.scheduled({ cron: '0 17,18 * * 5', scheduledTime: Date.parse('2026-09-25T17:00:00Z') }, env, ctx);
assert.equal(waits.length, 1);
await worker.scheduled({ cron: '0 17,18 * * 5', scheduledTime: Date.parse('2026-09-25T18:00:00Z') }, env, ctx);
assert.equal(waits.length, 1, 'літом о 18 UTC (21:00) не запускається');
await worker.scheduled({ cron: '0 17,18 * * 5', scheduledTime: Date.parse('2026-11-06T18:00:00Z') }, env, ctx);
assert.equal(waits.length, 2, 'взимку 18 UTC = 20:00');
await worker.scheduled({ cron: '30 5,6 * * *', scheduledTime: Date.parse('2026-09-25T05:30:00Z') }, env, ctx);
assert.equal(waits.length, 3);
await Promise.all(waits);
console.log('✓ cron timezone logic');

console.log('\nALL OK');
const errs = sent.filter((s) => /Не зміг|Помилка|⚠️ Notion|⚠️ Telegram/.test(s.body?.text || s.body?.text || '') || /^⚠️/.test(s.body?.text || ''));
assert.equal(errs.length, 0, JSON.stringify(errs));
const toasts = sent.filter((s) => s.method === 'answerCallbackQuery' && /^⚠️/.test(s.body.text || ''));
assert.equal(toasts.length, 0, JSON.stringify(toasts));
if (process.env.DUMP) for (const s of sent.filter((s) => s.method === 'sendMessage')) console.log('-----\n' + s.body.text);
console.log('no errors surfaced');
