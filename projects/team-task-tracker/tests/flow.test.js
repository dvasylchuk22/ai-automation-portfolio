// Прогін потоків Code.js на простому mock-середовищі Apps Script. Запуск: node tests/flow.test.js
// Це НЕ заміна перевірки в реальній таблиці: mock не відтворює квоти, права й поведінку Google.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

function makeSheet(name, headers, maxRows) {
  let cells = {};
  const sh = {
    name, maxRows: maxRows || 50, maxCols: headers.length + 5,
    getName: () => name,
    getMaxRows: () => sh.maxRows,
    getMaxColumns: () => sh.maxCols,
    getLastColumn: () => { let m = 0; Object.keys(cells).forEach(k => { const c = +k.split(',')[1]; if (cells[k] !== '' && c > m) m = c; }); return m; },
    getLastRow: () => { let m = 0; Object.keys(cells).forEach(k => { const r = +k.split(',')[0]; if (cells[k] !== '' && r > m) m = r; }); return m; },
    insertRowsBefore: (r, n) => { sh.maxRows += n; },
    insertColumnsAfter: (c, n) => { sh.maxCols += n; },
    deleteRow: (row) => {
      const next = {};
      Object.keys(cells).forEach(k => {
        const [r, c] = k.split(',').map(Number);
        if (r === row) return;
        next[(r > row ? r - 1 : r) + ',' + c] = cells[k];
      });
      cells = next; sh.cells = cells;
    },
    appendRow: (arr) => { const r = sh.getLastRow() + 1; arr.forEach((v, i) => { cells[r + ',' + (i + 1)] = v; }); },
    hideSheet: () => {}, setFrozenRows: () => {},
    cells,
    getRange(r, c, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      const rng = {
        getRow: () => r, getColumn: () => c, getNumRows: () => nr, getNumColumns: () => nc, getSheet: () => sh,
        getValue: () => (sh.cells[r + ',' + c] === undefined ? '' : sh.cells[r + ',' + c]),
        getValues: () => { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { const v = sh.cells[(r + i) + ',' + (c + j)]; row.push(v === undefined ? '' : v); } out.push(row); } return out; },
        setValue: (v) => { sh.cells[r + ',' + c] = v; return rng; },
        setValues: (vs) => { vs.forEach((row, i) => row.forEach((v, j) => { sh.cells[(r + i) + ',' + (c + j)] = v; })); return rng; },
        setNumberFormat: () => rng, insertCheckboxes: () => rng, setFontWeight: () => rng, setBackground: () => rng, setWrap: () => rng
      };
      return rng;
    }
  };
  headers.forEach((h, i) => { cells['1,' + (i + 1)] = h; });
  return sh;
}

function setup() {
  const props = {};
  const sheets = {};
  const ctx = {
    console, Date, JSON, Object, Array, String, Number, Boolean, Math, parseInt, Error,
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet(n, [])), toast: () => {}, getOwner: () => null }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: {
      formatDate: (d) => d.toISOString(),
      base64EncodeWebSafe: s => Buffer.from(String(s)).toString('base64'),
      base64Decode: s => Array.from(Buffer.from(String(s), 'base64')),
      newBlob: (bytes, mime, name) => ({ bytes, mime, name }),
      computeDigest: (a, s) => Array.from(Buffer.from(String(s))),
      DigestAlgorithm: { SHA_256: 'x' }
    },
    Session: { getActiveUser: () => ({ getEmail: () => '' }), getEffectiveUser: () => ({ getEmail: () => 'owner@x' }) },
    UrlFetchApp: {},
    DriveApp: (function () {
      function folder(name) {
        const subs = {}; const files = [];
        return { name, files, subs,
          getFoldersByName: n => { const arr = subs[n] ? [subs[n]] : []; let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; },
          createFolder: n => (subs[n] = folder(n)),
          createFile: blob => { const file = { getName: () => blob.name, getUrl: () => 'https://drive/' + blob.name, getId: () => 'id-' + blob.name, blob }; files.push(file); return file; },
          getUrl: () => 'https://drive/folder/' + name, getId: () => 'fid-' + name };
      }
      const root = folder('root');
      return { createFolder: () => root, getFolderById: () => root };
    })(),
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ _s: s, setMimeType() { return this; }, getContent() { return this._s; } }) },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://x/exec' }) }
  };
  vm.createContext(ctx);
  ['Core.js', 'Code.js'].forEach(f => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8'), ctx));
  vm.runInContext('this.__TASK_HEADERS=TASK_HEADERS; this.__INBOX_HEADERS=INBOX_HEADERS; this.__ARCHIVE_HEADERS=ARCHIVE_HEADERS; this.__KB_HEADERS=KB_HEADERS;', ctx);
  sheets['Задачі'] = makeSheet('Задачі', ctx.__TASK_HEADERS);
  sheets['Inbox'] = makeSheet('Inbox', ctx.__INBOX_HEADERS);
  sheets['Архів'] = makeSheet('Архів', ctx.__ARCHIVE_HEADERS);
  sheets['База знань'] = makeSheet('База знань', ctx.__KB_HEADERS);
  sheets['Лог'] = makeSheet('Лог', ['Час', 'Хто', 'Дія', 'ID', 'Поле', 'Було', 'Стало', 'Примітка']);
  sheets['Команда'] = makeSheet('Команда', ["Ім'я", 'Псевдоніми']);
  [['Діма', 'Дмитро, Dima'], ['Марта', ''], ['Максим', 'Maksym'], ['Олег', '']].forEach(r => sheets['Команда'].appendRow(r));
  // «На затвердження»: шапка в рядку 4, дані з рядка 5
  sheets['На затвердження'] = makeSheet('На затвердження', []);
  ['ID', 'Що затверджуємо', 'Категорія', 'Опис', 'Посилання на матеріал', 'Хто подав', 'Коли подано', 'Рішення',
    'Коментар керівника', 'Коли рішення', 'Хто вирішив'].forEach((h, i) => { sheets['На затвердження'].cells['4,' + (i + 1)] = h; });
  return { ctx, sheets, props };
}

function editEvent(sh, row, col, value, oldValue, email) {
  return { range: sh.getRange(row, col), value, oldValue, user: { getEmail: () => email } };
}
function colOf(sh, h) { for (let c = 1; c <= 40; c++) if (sh.cells['1,' + c] === h) return c; throw new Error('no col ' + h); }
function cellOf(sh, row, h) { return sh.cells[row + ',' + colOf(sh, h)]; }
function logActions(sheets) { const out = []; for (let r = 2; r <= sheets['Лог'].getLastRow(); r++) out.push(sheets['Лог'].cells[r + ',3']); return out; }

const TOKEN = 'secret-token-1234';
function api(s, body) {
  s.props['API_TOKEN'] = TOKEN;
  const out = s.ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ token: TOKEN }, body)) } });
  return JSON.parse(out.getContent());
}
const b64 = x => Buffer.from(x).toString('base64');

const FULL = { action: 'add', task: 'Зібрати ГО', assignee: 'maksym', deadline: '12.10.2026 23:59', description: 'Знайти ГО',
  expected: 'Список', quote: 'Максиме, зберіть ГО', source: 'чат', by: 'Діма' };

// створює задачу в Inbox через API й підтверджує галочкою
function approved(extra) {
  const s = setup();
  const r = api(s, Object.assign({}, FULL, extra || {}));
  assert.strictEqual(r.ok, true);
  const inbox = s.sheets['Inbox'];
  const ac = colOf(inbox, 'Підтверджено');
  inbox.cells[r.inboxRow + ',' + ac] = true;
  s.ctx.handleEdit(editEvent(inbox, r.inboxRow, ac, 'TRUE', 'FALSE', 'owner@x'));
  return s;
}

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

t('API add: Inbox, псевдонім -> ім\'я з Команди, нічого не вигадано', () => {
  const s = setup();
  const r = api(s, { action: 'add', task: 'Зробити X', assignee: 'maksym', by: 'Ірина', quote: 'нехай Максим зробить X' });
  assert.strictEqual(r.ok, true);
  assert.ok(!r.missing.some(m => m.indexOf('Дедлайн') === 0)); // дедлайн необов'язковий
  assert.ok(r.missing.some(m => m.indexOf('Опис') === 0));
  const inbox = s.sheets['Inbox'];
  assert.strictEqual(cellOf(inbox, 2, 'Відповідальний'), 'Максим');
  assert.strictEqual(cellOf(inbox, 2, 'Дедлайн'), '');
  assert.strictEqual(cellOf(inbox, 2, 'Опис'), '');
  assert.strictEqual(cellOf(inbox, 2, 'Хто поставив'), 'Ірина (через API)');
  assert.strictEqual(s.sheets['Задачі'].getLastRow(), 1);
});

t('API: без токена або з чужим — відмова', () => {
  const s = setup();
  s.props['API_TOKEN'] = TOKEN;
  const bad = JSON.parse(s.ctx.doPost({ postData: { contents: JSON.stringify({ action: 'list' }) } }).getContent());
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(api(s, { token: 'x', action: 'list' }).ok, false);
});

t('підтвердження повного запису -> Задачі з ID, Inbox = Перенесено, повторна галочка без дубля', () => {
  const s = approved();
  const tasks = s.sheets['Задачі'];
  assert.strictEqual(cellOf(tasks, 2, 'ID'), 'TL-0001');
  assert.strictEqual(cellOf(tasks, 2, 'Дедлайн'), '12.10.2026 23:59');
  assert.strictEqual(cellOf(tasks, 2, 'Хто поставив'), 'Діма (через API)');
  const inbox = s.sheets['Inbox'];
  assert.strictEqual(cellOf(inbox, 2, 'Статус'), 'Перенесено');
  s.ctx.handleEdit(editEvent(inbox, 2, colOf(inbox, 'Підтверджено'), 'TRUE', 'FALSE', 'owner@x'));
  assert.strictEqual(tasks.getLastRow(), 2);
});

t('неповний запис не переноситься, галочка знімається', () => {
  const s = setup();
  const r = api(s, { action: 'add', task: 'Без дедлайну', assignee: 'Марта', quote: 'q', by: 'Діма' });
  const inbox = s.sheets['Inbox'];
  const ac = colOf(inbox, 'Підтверджено');
  inbox.cells[r.inboxRow + ',' + ac] = true;
  s.ctx.handleEdit(editEvent(inbox, r.inboxRow, ac, 'TRUE', 'FALSE', 'owner@x'));
  assert.strictEqual(s.sheets['Задачі'].getLastRow(), 1);
  assert.strictEqual(inbox.cells[r.inboxRow + ',' + ac], false);
  assert.ok(String(cellOf(inbox, r.inboxRow, 'Статус')).startsWith('Неповне'));
});

t('complete без open: результат записано, задача ПЕРЕНЕСЕНА В АРХІВ', () => {
  const s = approved();
  const r = api(s, { action: 'complete', id: 'TL-0001', result: 'Готово: 12 ГО', link: 'https://x', by: 'Максим' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.archived, true);
  assert.strictEqual(s.sheets['Задачі'].getLastRow(), 1);
  const arch = s.sheets['Архів'];
  assert.strictEqual(cellOf(arch, 2, 'ID'), 'TL-0001');
  assert.strictEqual(cellOf(arch, 2, 'Фактичний результат'), 'Готово: 12 ГО');
  assert.strictEqual(cellOf(arch, 2, 'Виконано'), true);
  assert.ok(cellOf(arch, 2, 'Хто архівував').indexOf('Максим') === 0);
});

t('list: за замовчуванням лише активні; archived/all показують архів', () => {
  const s = approved();
  api(s, Object.assign({}, FULL, { task: 'Друга' }));
  api(s, { action: 'complete', id: 'TL-0001', result: 'Готово' });
  assert.strictEqual(api(s, { action: 'list' }).tasks.length, 0);
  const a = api(s, { action: 'list', status: 'archived' });
  assert.strictEqual(a.tasks.length, 1);
  assert.strictEqual(a.tasks[0].archived, true);
  assert.strictEqual(api(s, { action: 'list', status: 'all', assignee: 'Maksym' }).tasks.length, 1);
});

t('ID не повторюються після архівації', () => {
  const s = approved();
  api(s, { action: 'complete', id: 'TL-0001', result: 'Готово' });
  const r = api(s, Object.assign({}, FULL, { task: 'Нова після архіву' }));
  const inbox = s.sheets['Inbox'];
  const ac = colOf(inbox, 'Підтверджено');
  inbox.cells[r.inboxRow + ',' + ac] = true;
  s.ctx.handleEdit(editEvent(inbox, r.inboxRow, ac, 'TRUE', 'FALSE', 'owner@x'));
  assert.strictEqual(cellOf(s.sheets['Задачі'], 2, 'ID'), 'TL-0002');
});

t('complete з open: лишається в активних «В процесі», в архів не йде', () => {
  const s = approved();
  const r = api(s, { action: 'complete', id: 'TL-0001', result: 'Частина', open: 'Контакти', by: 'Максим' });
  assert.strictEqual(r.partial, true);
  assert.strictEqual(r.archived, false);
  const tasks = s.sheets['Задачі'];
  assert.strictEqual(cellOf(tasks, 2, 'В процесі'), true);
  assert.notStrictEqual(cellOf(tasks, 2, 'Виконано'), true);
  assert.strictEqual(s.sheets['Архів'].getLastRow(), 1);
});

t('галочка «Виконано» вручну без результату: задача йде в архів', () => {
  const s = approved();
  const tasks = s.sheets['Задачі'];
  const c = colOf(tasks, 'Виконано');
  tasks.cells['2,' + c] = true;
  s.ctx.handleEdit(editEvent(tasks, 2, c, 'TRUE', 'FALSE', 'bog@x'));
  assert.strictEqual(tasks.getLastRow(), 1);
  assert.strictEqual(cellOf(s.sheets['Архів'], 2, 'ID'), 'TL-0001');
});

t('підтвердження без дедлайну: задача створюється, дедлайн порожній', () => {
  const s = setup();
  const r = api(s, Object.assign({}, FULL, { deadline: '' }));
  assert.strictEqual(r.ok, true);
  tick(s, r.inboxRow, 'Підтверджено');
  const tasks = s.sheets['Задачі'];
  assert.strictEqual(tasks.getLastRow(), 2);
  assert.strictEqual(cellOf(tasks, 2, 'Дедлайн'), '');
  assert.strictEqual(cellOf(s.sheets['Inbox'], r.inboxRow, 'Статус'), 'Перенесено');
});

t('sweepInbox: галочка, проставлена не вручну (без onEdit), підхоплюється', () => {
  const s = setup();
  const a = api(s, Object.assign({}, FULL, { task: 'Задача для переносу', quote: 'q1' }));
  const b = api(s, Object.assign({}, FULL, { task: 'Інше про бюджет заходу', quote: 'q2' }));
  const inbox = s.sheets['Inbox'];
  inbox.cells[a.inboxRow + ',' + colOf(inbox, 'Підтверджено')] = true; // як через конектор: handleEdit не викликаємо
  inbox.cells[b.inboxRow + ',' + colOf(inbox, 'Відхилено')] = true;
  assert.strictEqual(s.sheets['Задачі'].getLastRow(), 1);
  const n = s.ctx.sweepInbox();
  assert.strictEqual(n, 2);
  assert.strictEqual(s.sheets['Задачі'].getLastRow(), 2);
  assert.strictEqual(cellOf(s.sheets['Задачі'], 2, 'Задача'), 'Задача для переносу');
  assert.strictEqual(s.ctx.sweepInbox(), 0); // повторно нічого не робить
});

t('галочка «Виконано» вручну з результатом: задача йде в архів', () => {
  const s = approved();
  const tasks = s.sheets['Задачі'];
  tasks.cells['2,' + colOf(tasks, 'Фактичний результат')] = 'Зроблено вручну';
  const c = colOf(tasks, 'Виконано');
  tasks.cells['2,' + c] = true;
  s.ctx.handleEdit(editEvent(tasks, 2, c, 'TRUE', 'FALSE', 'bog@x'));
  assert.strictEqual(tasks.getLastRow(), 1);
  const arch = s.sheets['Архів'];
  assert.strictEqual(cellOf(arch, 2, 'ID'), 'TL-0001');
  assert.strictEqual(cellOf(arch, 2, 'Фактичний результат'), 'Зроблено вручну');
  assert.strictEqual(cellOf(arch, 2, 'Хто архівував'), 'bog@x');
});

t('«Повернути» з архіву повертає задачу в активні зі знятим «Виконано»', () => {
  const s = approved();
  api(s, { action: 'complete', id: 'TL-0001', result: 'Готово' });
  const arch = s.sheets['Архів'];
  const c = colOf(arch, 'Повернути');
  arch.cells['2,' + c] = true;
  s.ctx.handleEdit(editEvent(arch, 2, c, 'TRUE', 'FALSE', 'owner@x'));
  assert.strictEqual(arch.getLastRow(), 1);
  const tasks = s.sheets['Задачі'];
  assert.strictEqual(cellOf(tasks, 2, 'ID'), 'TL-0001');
  assert.strictEqual(cellOf(tasks, 2, 'Виконано'), false);
  assert.strictEqual(cellOf(tasks, 2, 'Фактичний результат'), 'Готово');
  assert.ok(logActions(s.sheets).includes('Повернуто з архіву'));
});

t('Файли: attach працює і для активної, і для архівної задачі, посилання накопичуються', () => {
  const s = approved();
  const r1 = api(s, { action: 'attach', id: 'TL-0001', filename: 'agenda.docx', contentBase64: b64('hello'), by: 'Марта' });
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.url, 'https://drive/agenda.docx');
  api(s, { action: 'complete', id: 'TL-0001', result: 'Готово' });
  const r2 = api(s, { action: 'attach', id: 'TL-0001', filename: 'budget.xlsx', contentBase64: b64('x') });
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(cellOf(s.sheets['Архів'], 2, 'Посилання на результат'), 'https://drive/agenda.docx\nhttps://drive/budget.xlsx');
});

t('Файли: невідомий ID і порожній файл відхиляються', () => {
  const s = approved();
  assert.strictEqual(api(s, { action: 'attach', id: 'TL-0999', filename: 'a.txt', contentBase64: b64('x') }).ok, false);
  assert.strictEqual(api(s, { action: 'attach', id: 'TL-0001', filename: 'a.txt' }).ok, false);
});

t('complete з файлом: результат, файл і архів в одному запиті', () => {
  const s = approved();
  const r = api(s, { action: 'complete', id: 'TL-0001', result: 'Агенда готова', filename: 'agenda.pdf', contentBase64: b64('pdf'), by: 'Марта' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.archived, true);
  assert.strictEqual(r.file.ok, true);
  assert.ok(String(cellOf(s.sheets['Архів'], 2, 'Посилання на результат')).indexOf('agenda.pdf') !== -1);
});

t('База знань: kb_add з файлом і з посиланням, kb_list шукає, вимоги до полів', () => {
  const s = setup();
  const a = api(s, { action: 'kb_add', title: 'Бюджет заходу', category: 'Бюджет', description: 'Кошторис Запоріжжя', filename: 'budget.xlsx', contentBase64: b64('xls'), by: 'Діма' });
  assert.strictEqual(a.id, 'KB-0001');
  const b = api(s, { action: 'kb_add', title: 'Дизайн', category: 'Дизайн', link: 'https://figma.com/x', tags: 'логотип', by: 'Діма' });
  assert.strictEqual(b.id, 'KB-0002');
  assert.strictEqual(api(s, { action: 'kb_add', title: 'Без категорії', link: 'https://x' }).ok, false);
  assert.strictEqual(api(s, { action: 'kb_add', title: 'Без файлу', category: 'Інше' }).ok, false);
  const l = api(s, { action: 'kb_list', query: 'бюджет' });
  assert.strictEqual(l.items.length, 1);
  assert.strictEqual(l.items[0].file, 'https://drive/budget.xlsx');
  assert.strictEqual(api(s, { action: 'kb_list', category: 'дизайн' }).items.length, 1);
});

t('attach з toKnowledgeBase: файл і в результатах, і в базі знань', () => {
  const s = approved();
  const r = api(s, { action: 'attach', id: 'TL-0001', filename: 'agenda.docx', contentBase64: b64('d'), toKnowledgeBase: true, category: 'Агенди', title: 'Агенда Запоріжжя', by: 'Марта' });
  assert.strictEqual(r.knowledgeBase.id, 'KB-0001');
  assert.strictEqual(cellOf(s.sheets['База знань'], 2, "Пов'язана задача"), 'TL-0001');
});

t('ручний рядок без ID отримує ID й позначку походження', () => {
  const s = approved();
  const tasks = s.sheets['Задачі'];
  tasks.cells['3,' + colOf(tasks, 'Задача')] = 'Додано від руки';
  s.ctx.handleEdit(editEvent(tasks, 3, colOf(tasks, 'Задача'), 'Додано від руки', undefined, 'rus@x'));
  assert.strictEqual(cellOf(tasks, 3, 'ID'), 'TL-0002');
  assert.ok(String(cellOf(tasks, 3, 'Джерело')).indexOf('вручну') !== -1);
});

t("ін'єкція формули через API нейтралізується", () => {
  const s = setup();
  api(s, { action: 'add', task: 'x', assignee: 'Марта', description: '=IMPORTDATA("http://evil")', by: 'Діма' });
  assert.strictEqual(cellOf(s.sheets['Inbox'], 2, 'Опис')[0], "'");
});

t('attach лише з link (без файлу): посилання додається в результати', () => {
  const s = approved();
  const r = api(s, { action: 'attach', id: 'TL-0001', link: 'https://drive.google.com/file/d/abc/view', by: 'Марта' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(cellOf(s.sheets['Задачі'], 2, 'Посилання на результат'), 'https://drive.google.com/file/d/abc/view');
});

t('complete з файлом, який не вдалося зберегти: відповідь НЕ ok, але результат і архів лишаються', () => {
  const s = approved();
  const r = api(s, { action: 'complete', id: 'TL-0001', result: 'Готово', filename: 'agenda.docx', by: 'Марта' });
  assert.strictEqual(r.ok, false);
  assert.ok(String(r.error).indexOf('файл не збережено') !== -1);
  assert.strictEqual(cellOf(s.sheets['Архів'], 2, 'Фактичний результат'), 'Готово');
});

// ---- «На затвердження»
function appr(s) { return s.sheets['На затвердження']; }
function apprCol(h) { return ['ID', 'Що затверджуємо', 'Категорія', 'Опис', 'Посилання на матеріал', 'Хто подав', 'Коли подано', 'Рішення', 'Коментар керівника', 'Коли рішення', 'Хто вирішив'].indexOf(h) + 1; }
function apprCell(s, row, h) { return appr(s).cells[row + ',' + apprCol(h)]; }
function apprEdit(s, row, h, value, oldValue, email) {
  appr(s).cells[row + ',' + apprCol(h)] = value;
  s.ctx.handleEdit(editEvent(appr(s), row, apprCol(h), value, oldValue, email));
}

t('На затвердження: нова позиція отримує ZT-ID, «Очікує», дату й автора', () => {
  const s = setup();
  apprEdit(s, 5, 'Що затверджуємо', 'ТЗ на айдентику', undefined, 'dima@x');
  assert.strictEqual(apprCell(s, 5, 'ID'), 'ZT-0001');
  assert.strictEqual(apprCell(s, 5, 'Рішення'), 'Очікує');
  assert.ok(apprCell(s, 5, 'Коли подано') instanceof Date);
  assert.strictEqual(apprCell(s, 5, 'Хто подав'), 'dima@x');
  apprEdit(s, 6, 'Що затверджуємо', 'Ручка', undefined, 'dima@x');
  assert.strictEqual(apprCell(s, 6, 'ID'), 'ZT-0002');
  assert.ok(logActions(s.sheets).includes('На затвердження: нова позиція'));
});

t('На затвердження: «Потрібні правки» без коментаря відхиляється й повертає попереднє значення', () => {
  const s = setup();
  apprEdit(s, 5, 'Що затверджуємо', 'Бейдж', undefined, 'dima@x');
  apprEdit(s, 5, 'Рішення', 'Потрібні правки', 'Очікує', 'lead@example.com');
  assert.strictEqual(apprCell(s, 5, 'Рішення'), 'Очікує');
  assert.ok(!apprCell(s, 5, 'Коли рішення'));
  assert.ok(!apprCell(s, 5, 'Хто вирішив'));
  assert.ok(logActions(s.sheets).some(a => a.indexOf('ВІДХИЛЕНО: «Потрібні правки»') === 0));
});

t('На затвердження: рішення з коментарем ставить дату, автора й пише в Лог', () => {
  const s = setup();
  apprEdit(s, 5, 'Що затверджуємо', 'Бейдж', undefined, 'dima@x');
  appr(s).cells['5,' + apprCol('Коментар керівника')] = 'Зробіть більшим';
  apprEdit(s, 5, 'Рішення', 'Потрібні правки', 'Очікує', 'lead@example.com');
  assert.strictEqual(apprCell(s, 5, 'Рішення'), 'Потрібні правки');
  assert.ok(apprCell(s, 5, 'Коли рішення') instanceof Date);
  assert.strictEqual(apprCell(s, 5, 'Хто вирішив'), 'lead@example.com');
  apprEdit(s, 5, 'Рішення', 'Затверджено', 'Потрібні правки', 'lead@example.com');
  assert.strictEqual(apprCell(s, 5, 'Рішення'), 'Затверджено');
  const acts = logActions(s.sheets);
  assert.ok(acts.includes('Рішення: Потрібні правки'));
  assert.ok(acts.includes('Рішення: Затверджено'));
});

t('На затвердження: очищена клітинка «Рішення» повертається в «Очікує»', () => {
  const s = setup();
  apprEdit(s, 5, 'Що затверджуємо', 'Ручка', undefined, 'dima@x');
  apprEdit(s, 5, 'Рішення', '', 'Затверджено', 'lead@example.com');
  assert.strictEqual(apprCell(s, 5, 'Рішення'), 'Очікує');
});

t('На затвердження: підсумок у B2:D2 рахує рішення', () => {
  const s = setup();
  apprEdit(s, 5, 'Що затверджуємо', 'Ручка', undefined, 'dima@x');
  apprEdit(s, 6, 'Що затверджуємо', 'Бейдж', undefined, 'dima@x');
  assert.strictEqual(appr(s).cells['2,2'], 'Очікує: 2');
  apprEdit(s, 5, 'Рішення', 'Затверджено', 'Очікує', 'lead@example.com');
  assert.strictEqual(appr(s).cells['2,2'], 'Очікує: 1');
  assert.strictEqual(appr(s).cells['2,3'], 'Затверджено: 1');
  assert.strictEqual(appr(s).cells['2,4'], 'Потрібні правки: 0');
});

// ---------------- Inbox: відхилення прибирає рядок; дублі лише за згодою
function inboxRows(s) { const sh = s.sheets['Inbox']; const out = []; for (let r = 2; r <= sh.getLastRow(); r++) out.push(cellOf(sh, r, 'Задача')); return out; }
function tick(s, row, header, email) {
  const inbox = s.sheets['Inbox'];
  const c = colOf(inbox, header);
  inbox.cells[row + ',' + c] = true;
  s.ctx.handleEdit(editEvent(inbox, row, c, 'TRUE', 'FALSE', email || 'owner@x'));
}
function logNotes(s) { const out = []; for (let r = 2; r <= s.sheets['Лог'].getLastRow(); r++) out.push(s.sheets['Лог'].cells[r + ',3'] + ' :: ' + s.sheets['Лог'].cells[r + ',8']); return out; }

t('Inbox: «Відхилено» прибирає рядок, повні дані лишаються в Лог', () => {
  const s = setup();
  api(s, Object.assign({}, FULL, { task: 'Задача А', quote: 'цитата А' }));
  const r2 = api(s, Object.assign({}, FULL, { task: 'Інша справа про бюджет', quote: 'цитата Б' }));
  assert.deepStrictEqual(inboxRows(s), ['Задача А', 'Інша справа про бюджет']);
  tick(s, 2, 'Відхилено');
  assert.deepStrictEqual(inboxRows(s), ['Інша справа про бюджет']);
  const notes = logNotes(s).filter(x => x.indexOf('Відхилено ::') === 0);
  assert.strictEqual(notes.length, 1);
  assert.ok(notes[0].indexOf('цитата А') !== -1 && notes[0].indexOf('Максим') !== -1);
  assert.strictEqual(r2.ok, true);
});

t('Inbox: відхилення кількох рядків одним діапазоном не зсуває інших', () => {
  const s = setup();
  ['Альфа звіт', 'Бета меню', 'Гамма план'].forEach(x => api(s, Object.assign({}, FULL, { task: x, assignee: 'Марта' })));
  const inbox = s.sheets['Inbox'];
  const c = colOf(inbox, 'Відхилено');
  inbox.cells['2,' + c] = true; inbox.cells['4,' + c] = true;
  s.ctx.handleEdit({ range: inbox.getRange(2, c, 3, 1), value: undefined, oldValue: undefined, user: { getEmail: () => 'owner@x' } });
  assert.deepStrictEqual(inboxRows(s), ['Бета меню']);
});

t('Дубль: схожа задача позначається, нічого не об\'єднується само', () => {
  const s = approved({ task: 'Розвідати УСС у Запоріжжі', assignee: 'Марта' });
  assert.deepStrictEqual(inboxRows(s), ['Розвідати УСС у Запоріжжі']); // перенесений рядок лишається в Inbox зі статусом
  const r = api(s, Object.assign({}, FULL, { task: 'Розвідати УСС в Запоріжжі', assignee: 'Марта', quote: 'друге повідомлення' }));
  assert.strictEqual(r.ok, true);
  assert.ok(/^TL-0001: /.test(r.duplicateOf), r.duplicateOf);
  const inbox = s.sheets['Inbox'];
  assert.ok(cellOf(inbox, r.inboxRow, 'Можливий дубль').indexOf('TL-0001') === 0);
  assert.strictEqual(cellOf(inbox, r.inboxRow, "Об'єднати"), false);
  assert.strictEqual(cellOf(s.sheets['Задачі'], 2, 'Цитата-доказ').indexOf('друге повідомлення'), -1);
});

t('Дубль: різні виконавці або різні теми не позначаються', () => {
  const s = approved({ task: 'Розвідати УСС у Запоріжжі', assignee: 'Марта' });
  const a = api(s, Object.assign({}, FULL, { task: 'Розвідати УСС у Запоріжжі', assignee: 'Максим' }));
  const b = api(s, Object.assign({}, FULL, { task: 'Підготувати текст розсилки', assignee: 'Марта' }));
  assert.strictEqual(a.duplicateOf, '');
  assert.strictEqual(b.duplicateOf, '');
});

t('Об\'єднати з задачею: цитата дописується, рядок зникає, пишеться Лог', () => {
  const s = approved({ task: 'Розвідати УСС у Запоріжжі', assignee: 'Марта', quote: 'перша цитата' });
  const r = api(s, Object.assign({}, FULL, { task: 'Розвідати УСС в Запоріжжі', assignee: 'Марта', quote: 'друга цитата' }));
  tick(s, r.inboxRow, "Об'єднати");
  const q = cellOf(s.sheets['Задачі'], 2, 'Цитата-доказ');
  assert.ok(q.indexOf('перша цитата') === 0 && q.indexOf('друга цитата') !== -1, q);
  assert.deepStrictEqual(inboxRows(s), ['Розвідати УСС у Запоріжжі']);
  assert.ok(logNotes(s).some(x => x.indexOf('Об\'єднано дубль із задачею') === 0 && x.indexOf('друга цитата') !== -1));
  assert.strictEqual(s.sheets['Задачі'].getLastRow(), 2);
});

t('Об\'єднати дві пропозиції Inbox: цитата в старішу, новіша зникає', () => {
  const s = setup();
  api(s, Object.assign({}, FULL, { task: 'Зробити таблицю ресерчу Запоріжжя', assignee: 'Тарас', quote: 'q1' }));
  const r = api(s, Object.assign({}, FULL, { task: 'Зробити таблицю ресерчу по Запоріжжю', assignee: 'Тарас', quote: 'q2' }));
  assert.ok(/^Inbox: /.test(r.duplicateOf), r.duplicateOf);
  tick(s, r.inboxRow, "Об'єднати");
  assert.deepStrictEqual(inboxRows(s), ['Зробити таблицю ресерчу Запоріжжя']);
  const q = cellOf(s.sheets['Inbox'], 2, 'Цитата-доказ');
  assert.ok(q.indexOf('q1') === 0 && q.indexOf('q2') !== -1, q);
});

t('Підтвердження рядка з можливим дублем створює окрему задачу (власник вирішив, що це не дубль)', () => {
  const s = approved({ task: 'Розвідати УСС у Запоріжжі', assignee: 'Марта' });
  const r = api(s, Object.assign({}, FULL, { task: 'Розвідати УСС в Запоріжжі', assignee: 'Марта' }));
  tick(s, r.inboxRow, 'Підтверджено');
  assert.strictEqual(s.sheets['Задачі'].getLastRow(), 3);
});

t('Об\'єднати, коли задача вже в архіві: не об\'єднує, знімає прапорець', () => {
  const s = approved({ task: 'Розвідати УСС у Запоріжжі', assignee: 'Марта' });
  const r = api(s, Object.assign({}, FULL, { task: 'Розвідати УСС в Запоріжжі', assignee: 'Марта' }));
  const c = api(s, { action: 'complete', id: 'TL-0001', result: 'зроблено', by: 'Марта' });
  assert.strictEqual(c.ok, true);
  tick(s, r.inboxRow, "Об'єднати");
  assert.ok(inboxRows(s).indexOf('Розвідати УСС в Запоріжжі') !== -1);
  assert.strictEqual(cellOf(s.sheets['Inbox'], r.inboxRow, "Об'єднати"), false);
});

console.log('\n' + n + ' потоків пройшло');
