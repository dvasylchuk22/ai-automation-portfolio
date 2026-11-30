#!/usr/bin/env node
// Підключення за одну команду: node tools/connect.mjs
// Питає адресу API, токен і ваше ім'я, перевіряє з'єднання й зберігає змінні середовища
// (Windows: setx; Mac/Linux: блок у ~/.zshrc або ~/.bashrc). Без залежностей, Node >= 18.
//
// Прапорці: --url, --token, --user (інакше спитає), --dry-run (нічого не зберігати, лише показати),
//           --skip-check (не перевіряти API), --allow-any-url (для тестів).

import readline from 'node:readline/promises';
import { stdin, stdout, platform, env } from 'node:process';
import { homedir } from 'node:os';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const NAMES = ['Діма', 'Марта', 'Тарас', 'Максим', 'Олег', 'Ірина'];
const BEGIN = '# >>> thinklab >>>';
const END = '# <<< thinklab <<<';

function fail(msg) {
  console.error('Помилка: ' + msg);
  process.exit(1);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const k = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[k] = true; else { out[k] = next; i++; }
  }
  return out;
}

export function canonicalName(input) {
  const n = String(input || '').trim().toLowerCase();
  return NAMES.find(x => x.toLowerCase() === n) || '';
}

export function rcBlock(vars) {
  const lines = Object.entries(vars).map(([k, v]) => 'export ' + k + '="' + String(v).replace(/(["\\$`])/g, '\\$1') + '"');
  return BEGIN + '\n' + lines.join('\n') + '\n' + END + '\n';
}

export function mergeRc(existing, block) {
  const s = existing.indexOf(BEGIN);
  const e = existing.indexOf(END);
  if (s !== -1 && e !== -1 && e > s) return existing.slice(0, s) + block + existing.slice(e + END.length).replace(/^\n/, '');
  return existing + (existing && !existing.endsWith('\n') ? '\n' : '') + '\n' + block;
}

async function checkApi(url, token) {
  try {
    const res = await fetch(url, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ action: 'list', token })
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (e) { return { ok: false, why: 'API відповіло не JSON (перевірте адресу; вона має закінчуватись на /exec).' }; }
    if (json.ok) return { ok: true, count: (json.tasks || []).length };
    return { ok: false, why: json.error || 'API відхилило запит.' };
  } catch (e) {
    return { ok: false, why: 'Немає з\'єднання з API: ' + e.message };
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const rl = readline.createInterface({ input: stdin, output: stdout });
  async function ask(label, given) {
    if (given && given !== true) return String(given).trim();
    return (await rl.question(label)).trim();
  }

  console.log('Підключення до ThinkLab Tasks\n');
  const url = await ask('Адреса API (від адміна, закінчується на /exec): ', args.url);
  const token = await ask('Токен (від адміна): ', args.token);
  const userRaw = await ask('Ваше ім\'я (' + NAMES.join(', ') + '): ', args.user);
  rl.close();

  if (!args['allow-any-url'] && !/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) {
    fail('адреса має виглядати як https://script.google.com/macros/s/…/exec');
  }
  if (token.length < 20) fail('токен надто короткий. Скопіюйте його повністю.');
  const user = canonicalName(userRaw);
  if (!user) fail('ім\'я має бути одним із: ' + NAMES.join(', ') + '.');

  if (!args['skip-check']) {
    const r = await checkApi(url, token);
    if (!r.ok) fail(r.why);
    console.log('З\'єднання з таблицею працює (задач в активних: ' + r.count + ').');
  }

  const vars = { THINKLAB_API_URL: url, THINKLAB_API_TOKEN: token, THINKLAB_USER: user };
  const dry = !!args['dry-run'];

  if (platform === 'win32') {
    for (const [k, v] of Object.entries(vars)) {
      if (dry) { console.log('[dry-run] setx ' + k + ' <значення>'); continue; }
      const r = spawnSync('setx', [k, v], { encoding: 'utf8' });
      if (r.status !== 0) fail('setx ' + k + ' не вдалося: ' + (r.stderr || r.stdout || '').trim());
    }
    console.log('\nЗмінні збережено (Windows). ЗАКРИЙТЕ цей термінал і відкрийте новий.');
  } else {
    const rc = join(homedir(), (env.SHELL || '').includes('zsh') ? '.zshrc' : (existsSync(join(homedir(), '.zshrc')) && !existsSync(join(homedir(), '.bashrc')) ? '.zshrc' : '.bashrc'));
    if (dry) {
      console.log('[dry-run] запис у ' + rc + ':\n' + rcBlock({ ...vars, THINKLAB_API_TOKEN: '<токен>' }));
    } else {
      const existing = existsSync(rc) ? readFileSync(rc, 'utf8') : '';
      writeFileSync(rc, mergeRc(existing, rcBlock(vars)));
      console.log('\nЗмінні збережено в ' + rc + '. Виконайте: source ' + rc + ' (або відкрийте новий термінал).');
    }
  }
  console.log('\nГотово. Далі: cd у папку thinklab-tasks і запустіть claude (або gemini).');
}

if (process.argv[1] && process.argv[1].endsWith('connect.mjs')) main();
