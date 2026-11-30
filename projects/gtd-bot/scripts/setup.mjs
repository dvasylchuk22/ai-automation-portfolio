#!/usr/bin/env node
// Майстер налаштування: перевіряє ключі, створює бази в Notion, деплоїть бота на Cloudflare
// і підключає Telegram. Ключі не залишають ваш комп'ютер — вони йдуть лише у ваш Cloudflare.
// Можна запускати повторно: вже створені бази не дублюються.

import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tasksSchema, reviewsSchema } from '../src/schema.js';

const CONFIG = '.gtd-config.json';
const cfg = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, 'utf8')) : {};
const save = () => writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));
const TTY = !!stdin.isTTY;
const rl = createInterface({ input: stdin, output: stdout });
const ask = async (q) => (await rl.question(q)).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Ключі можна покласти у файл .env (його не видно в git) — тоді setup працює без питань.
const ENV = {};
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2] && !m[2].startsWith('<')) ENV[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
async function key(name, question) {
  if (ENV[name]) { console.log(`  (${name} взято з .env)`); return ENV[name]; }
  if (!TTY) die(`Немає ${name} у файлі .env. Заповни .env (див. .env.example) і запусти ще раз.`);
  return ask(question);
}
const ok = (m) => console.log('  ✅ ' + m);
const step = (m) => console.log('\n\x1b[1m' + m + '\x1b[0m');
const die = (m) => { console.error('\n❌ ' + m); process.exit(1); };
const isWin = process.platform === 'win32';

function run(cmd, args, { capture = false, input } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: [input !== undefined ? 'pipe' : 'inherit', capture ? 'pipe' : 'inherit', 'inherit'], shell: isWin });
    let out = '';
    if (capture) p.stdout.on('data', (d) => { out += d; stdout.write(d); });
    if (input !== undefined) { p.stdin.write(input); p.stdin.end(); }
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} ${args.join(' ')} → код ${code}`))));
  });
}
const wrangler = (args, opts) => run('npx', ['wrangler', ...args], opts);

// ── API helpers ──
const tgApi = async (token, method, body) => {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
  });
  return r.json();
};
const notion = async (token, method, path, body) => {
  const r = await fetch('https://api.notion.com/v1' + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Notion ${r.status}: ${j.message}`);
  return j;
};

async function main() {
  console.log('\n🧭 Налаштування GTD-бота\n');
  const [major] = process.versions.node.split('.').map(Number);
  if (major < 18) die('Потрібен Node.js 18+ (nodejs.org → LTS).');

  // 1. Telegram
  step('1/6 Telegram');
  const tgToken = await key('TELEGRAM_TOKEN', '  Токен бота від @BotFather: ');
  const me = await tgApi(tgToken, 'getMe');
  if (!me.ok) die('Telegram не прийняв токен. Скопіюй його з @BotFather ще раз.');
  ok(`Бот @${me.result.username}`);
  await tgApi(tgToken, 'deleteWebhook', {});
  let chatId = cfg.chatId;
  for (let i = 0; !chatId; i++) {
    const up = await tgApi(tgToken, 'getUpdates', {});
    const m = [...(up.result || [])].reverse().find((u) => u.message?.chat?.type === 'private');
    if (m) { chatId = m.message.chat.id; break; }
    const hint = `  Відкрий https://t.me/${me.result.username} і напиши боту будь-що (напр. /start)`;
    if (TTY) { await ask(hint + ', потім Enter… '); continue; }
    if (i === 0) console.log(hint + ' — чекаю до 2 хвилин…');
    if (i > 40) die('Не дочекався повідомлення в боті. Напиши боту і запусти setup ще раз.');
    await sleep(3000);
  }
  cfg.chatId = chatId; save();
  ok(`Твій chat id: ${chatId} — бот відповідатиме лише тобі`);

  // 2. Notion
  step('2/6 Notion');
  const notionToken = await key('NOTION_TOKEN', '  Internal Integration Secret (ntn_…): ');
  try { await notion(notionToken, 'GET', '/users/me'); } catch { die('Notion не прийняв ключ. Перевір, що скопіював Internal Integration Secret.'); }
  ok('Ключ Notion працює');
  let pageId = cfg.pageId;
  if (!pageId || !cfg.pageUrl) {
    const link = await key('NOTION_PAGE_URL', '  Посилання на сторінку GTD у Notion: ');
    const seg = new URL(link).pathname.split('/').pop().replace(/-/g, '');
    pageId = seg.slice(-32);
    if (!/^[0-9a-f]{32}$/i.test(pageId)) die('Не вдалось знайти id сторінки в посиланні.');
    cfg.pageUrl = link; save();
  }
  try { await notion(notionToken, 'GET', `/pages/${pageId}`); } catch {
    die('Інтеграція не бачить сторінку. На сторінці: ••• → Connections → додай «GTD Bot», і запусти setup ще раз.');
  }
  cfg.pageId = pageId; save();
  ok('Сторінка доступна');

  // 3. Gemini
  step('3/6 Gemini');
  const geminiKey = await key('GEMINI_KEY', '  Gemini API key (aistudio.google.com/apikey): ');
  const mr = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': geminiKey } });
  if (!mr.ok) die('Gemini не прийняв ключ.');
  const models = ((await mr.json()).models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace('models/', ''));
  const stable = models
    .map((n) => ({ n, v: n.match(/^gemini-(\d+(?:\.\d+)?)-flash$/)?.[1] }))
    .filter((x) => x.v)
    .sort((a, b) => Number(b.v) - Number(a.v));
  const candidates = [...stable.map((x) => x.n), 'gemini-flash-latest', 'gemini-2.5-flash'];
  let model, lastErr;
  for (const c of candidates) {
    const test = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${c}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Скажи "ок"' }] }] }),
    });
    if (test.ok) { model = c; break; }
    lastErr = `Модель ${c} не відповідає: ${(await test.text()).slice(0, 200)}`;
  }
  if (!model) die(lastErr || 'Жодна модель Gemini не відповідає.');
  cfg.model = model; save();
  ok(`Модель: ${model}`);

  // 3.5 ElevenLabs (розшифровка голосових)
  step('3.5/6 ElevenLabs');
  const elevenKey = await key('ELEVENLABS_KEY', '  ElevenLabs API key (elevenlabs.io/app/settings/api-keys): ');
  const evr = await fetch('https://api.elevenlabs.io/v1/user', { headers: { 'xi-api-key': elevenKey } });
  if (!evr.ok) {
    const j = await evr.json().catch(() => ({}));
    // Обмежений ключ (лише права на Speech-to-Text) не має user_read — це нормально, /v1/user його й не перевіряє.
    if (evr.status === 401 && j.detail?.status === 'missing_permissions' && /user_read/.test(j.detail?.message || '')) {
      ok('Ключ ElevenLabs прийнято (обмежений, без user_read — це нормально)');
    } else {
      die(`ElevenLabs не прийняв ключ: ${j.detail?.message || evr.status}`);
    }
  } else {
    ok('Ключ ElevenLabs працює');
  }

  // 4. Бази Notion
  step('4/6 Створюю бази в Notion');
  const mkdb = async (title, icon, properties) => {
    const db = await notion(notionToken, 'POST', '/databases', {
      parent: { type: 'page_id', page_id: pageId },
      icon: { type: 'emoji', emoji: icon },
      title: [{ type: 'text', text: { content: title } }],
      properties,
    });
    ok(`${icon} ${title}`);
    return db.id.replace(/-/g, '');
  };
  cfg.tasksDb ||= await mkdb('Задачі', '✅', tasksSchema()); save();
  cfg.reviewsDb ||= await mkdb('Тижневі огляди', '🗓', reviewsSchema()); save();

  // 5. Cloudflare
  step('5/6 Cloudflare');
  const who = await wrangler(['whoami'], { capture: true }).catch(() => '');
  if (/not authenticated|You are not/i.test(who)) {
    console.log('  Відкриється браузер — увійди в Cloudflare і натисни Allow.');
    await wrangler(['login']);
  }
  let toml = readFileSync('wrangler.toml', 'utf8');
  const setVar = (k, v) => { toml = toml.replace(new RegExp(`^${k} = ".*"$`, 'm'), `${k} = "${v}"`); };
  setVar('TASKS_DB', cfg.tasksDb); setVar('REVIEWS_DB', cfg.reviewsDb);
  setVar('CHAT_ID', String(cfg.chatId)); setVar('GEMINI_MODEL', cfg.model);
  writeFileSync('wrangler.toml', toml);
  let url = '';
  if (TTY) {
    console.log('  Деплою… (якщо wrangler щось спитає — напр. вибрати акаунт чи піддомен workers.dev — відповідай)');
    await wrangler(['deploy']);
    while (!/^https:\/\/[^\s]+\.workers\.dev$/.test(url)) {
      const hint = cfg.url ? ` [Enter = ${cfg.url}]` : '';
      url = (await ask(`  Скопіюй з виводу вище адресу https://gtd-bot.….workers.dev і встав${hint}: `)).replace(/\/+$/, '') || cfg.url || '';
    }
  } else {
    console.log('  Деплою…');
    const out = await wrangler(['deploy'], { capture: true }).catch((e) =>
      die(e.message + '\nЯкщо у Cloudflare кілька акаунтів — додай account_id = "…" у wrangler.toml. Якщо немає піддомену workers.dev — один раз зайди в dash.cloudflare.com → Workers & Pages.'));
    url = out.match(/https:\/\/[^\s]+\.workers\.dev/)?.[0] || cfg.url;
    if (!url) die('Не знайшов адресу воркера у виводі wrangler.');
  }
  cfg.url = url; save();
  ok(`Задеплоєно: ${url}`);

  cfg.webhookSecret ||= randomBytes(24).toString('hex');
  cfg.dashKey ||= randomBytes(18).toString('base64url');
  save();
  const secrets = {
    TELEGRAM_TOKEN: tgToken, NOTION_TOKEN: notionToken, GEMINI_KEY: geminiKey, ELEVENLABS_KEY: elevenKey,
    WEBHOOK_SECRET: cfg.webhookSecret, DASH_KEY: cfg.dashKey, PUBLIC_URL: url, NOTION_URL: cfg.pageUrl,
  };
  writeFileSync('.secrets.tmp.json', JSON.stringify(secrets));
  try { await wrangler(['secret', 'bulk', '.secrets.tmp.json']); } finally { unlinkSync('.secrets.tmp.json'); }
  ok('Ключі збережено як секрети Cloudflare');

  // 6. Telegram webhook
  step('6/6 Підключаю Telegram');
  const wh = await tgApi(tgToken, 'setWebhook', {
    url: `${url}/tg`, secret_token: cfg.webhookSecret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true,
  });
  if (!wh.ok) die('setWebhook: ' + wh.description);
  await tgApi(tgToken, 'setMyCommands', {
    commands: [
      ['today', 'Відкриті задачі'], ['week', 'Статистика тижня'],
      ['review', 'Тижневий огляд зараз'], ['dashboard', 'Дашборд'], ['help', 'Як користуватись'],
    ].map(([command, description]) => ({ command, description })),
  });
  const dash = `${url}/#k=${cfg.dashKey}`;
  await tgApi(tgToken, 'sendMessage', {
    chat_id: cfg.chatId, parse_mode: 'HTML',
    text: `🧭 <b>Готово! Я твій асистент для задач.</b>\n\nПиши або надиктовуй сюди задачі — я запишу список у Notion. Відмічай зроблене там або тут кнопкою.\n\nЩодня о 8:30 — беззвучний список того, що треба закрити. Щоп'ятниці о 20:00 — тижневий огляд.\n📊 <a href="${dash}">Дашборд</a> · /help`,
  });
  ok('Webhook і команди встановлено');

  console.log(`\n🎉 Усе працює. Напиши боту першу задачу.\n📊 Дашборд (приватне посилання): ${dash}\n`);
  rl.close();
}

main().catch((e) => die(e.message));
