#!/usr/bin/env node
// Помічник для ШІ та людей: надсилає запити до API ThinkLab Tasks. Без залежностей, Node >= 18.
//
// Змінні середовища: THINKLAB_API_URL, THINKLAB_API_TOKEN, (необов'язково) THINKLAB_USER.
//
// Приклади:
//   node tools/thinklab.mjs add --task "Написати агенду" --assignee Марта --deadline "13.10.2026 18:00" \
//        --description "…" --expected "Файл" --quote "дослівні слова користувача" --source "чат із ШІ"
//   node tools/thinklab.mjs list --assignee Максим
//   node tools/thinklab.mjs complete --id TL-0007 --result "Готово" --file ./agenda.docx
//   node tools/thinklab.mjs attach --id TL-0007 --file ./budget.xlsx --toKnowledgeBase true --category Бюджет --title "Бюджет заходу"
//   node tools/thinklab.mjs kb_add --title "Дизайн" --category Дизайн --file ./design.pdf --description "…"
//   node tools/thinklab.mjs kb_list --query бюджет

import { readFileSync, existsSync, statSync } from 'node:fs';
import { basename, extname } from 'node:path';

const ACTIONS = ['add', 'complete', 'list', 'attach', 'kb_add', 'kb_list'];
const MIME = {
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.zip': 'application/zip'
};
const MAX_BYTES = 25 * 1024 * 1024;

function fail(msg, code = 1) {
  console.error(JSON.stringify({ ok: false, error: msg }));
  process.exit(code);
}

export function parseArgs(argv) {
  const [action, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) fail('Несподіваний аргумент: ' + a);
    const key = a.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) { flags[key] = true; } else { flags[key] = next; i++; }
  }
  return { action, flags };
}

export function buildBody(action, flags, env = process.env) {
  const body = { action };
  const BOOLEAN_FLAGS = ['toKnowledgeBase'];
  for (const [k, v] of Object.entries(flags)) {
    if (k === 'file' || k === 'json') continue;
    if (v === true && !BOOLEAN_FLAGS.includes(k)) fail('Для --' + k + ' потрібне значення.');
    body[k] = v === 'true' ? true : v === 'false' ? false : v;
  }
  if (flags.json) Object.assign(body, JSON.parse(readFileSync(flags.json, 'utf8')));
  if (flags.file) {
    if (!existsSync(flags.file)) fail('Файл не знайдено: ' + flags.file);
    if (statSync(flags.file).size > MAX_BYTES) fail('Файл більший за 25 МБ: завантажте його в спільну папку Drive й передайте --link.');
    body.filename = body.filename || basename(flags.file);
    body.mimeType = body.mimeType || MIME[extname(flags.file).toLowerCase()] || 'application/octet-stream';
    body.contentBase64 = readFileSync(flags.file).toString('base64');
  }
  if (!body.by && env.THINKLAB_USER) body.by = env.THINKLAB_USER;
  body.token = env.THINKLAB_API_TOKEN;
  return body;
}

async function main() {
  const { action, flags } = parseArgs(process.argv.slice(2));
  if (!ACTIONS.includes(action)) fail('Використання: thinklab.mjs <' + ACTIONS.join('|') + '> [--поле значення …] [--file шлях]');
  const url = process.env.THINKLAB_API_URL;
  if (!url) fail('Не задано THINKLAB_API_URL.');
  if (!process.env.THINKLAB_API_TOKEN) fail('Не задано THINKLAB_API_TOKEN.');
  const body = buildBody(action, flags);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body)
    });
  } catch (err) {
    fail('Не вдалося з\'єднатися з API: ' + err.message);
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (err) { fail('Відповідь API не JSON (HTTP ' + res.status + '): ' + text.slice(0, 200)); }
  console.log(JSON.stringify(json, null, 2));
  if (!json.ok) process.exit(2);
}

if (import.meta.url === new URL(process.argv[1], 'file://').href || process.argv[1].endsWith('thinklab.mjs')) {
  main();
}
