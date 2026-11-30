/**
 * Code.js — тригери, API і робота з таблицею ThinkLab Tasks.
 *
 * Потік: ШІ (API) / Fireflies -> аркуш Inbox -> (✔ Підтверджено, лише власник таблиці) -> аркуш Задачі (з ID)
 *        результат через ШІ (API) або колонку -> «Виконано» -> задача переходить в аркуш Архів ;
 *        файли -> Drive, посилання в результатах ; довідкові матеріали -> аркуш База знань ;
 *        кожна подія -> аркуш Лог.
 * Правило: нічого не вигадуємо. Якщо даних бракує, запис лишається в Inbox із позначкою «Неповне».
 * Ролей і персональних прав немає: довіряємо команді, а слід лишається в Логу.
 */

var SHEET = {
  TASKS: 'Задачі', INBOX: 'Inbox', LOG: 'Лог', TEAM: 'Команда', CFG: 'Налаштування', DEDUP: '_fireflies',
  KB: 'База знань', ARCHIVE: 'Архів', APPROVAL: 'На затвердження'
};
var TZ = 'Europe/Kiev'; // історична назва IANA: працює всюди, Europe/Kyiv у деяких середовищах ще ні

// Заголовки аркуша «Задачі». A–G — оригінальні колонки таблиці, їх не чіпаємо.
var T = {
  TASK: 'Задача', ASSIGNEE: 'Відповідальний', DEADLINE: 'Дедлайн', DESC: 'Опис', EXPECTED: 'Результат',
  DOING: 'В процесі', DONE: 'Виконано',
  ID: 'ID', DEADLINE_DATE: 'Дедлайн (дата)', ACTUAL: 'Фактичний результат', LINK: 'Посилання на результат',
  SOURCE: 'Джерело', QUOTE: 'Цитата-доказ', CREATED_BY: 'Хто поставив', CREATED_AT: 'Коли поставлено',
  APPROVED_BY: 'Підтвердив', APPROVED_AT: 'Коли підтверджено', UPDATED_AT: 'Оновлено', UPDATED_BY: 'Ким оновлено'
};
var TASK_HEADERS = [T.TASK, T.ASSIGNEE, T.DEADLINE, T.DESC, T.EXPECTED, T.DOING, T.DONE, T.ID, T.DEADLINE_DATE,
  T.ACTUAL, T.LINK, T.SOURCE, T.QUOTE, T.CREATED_BY, T.CREATED_AT, T.APPROVED_BY, T.APPROVED_AT, T.UPDATED_AT, T.UPDATED_BY];
// Аркуш «Архів»: ті самі колонки + службові.
var ARCH = { AT: 'Коли архівовано', BY: 'Хто архівував', RESTORE: 'Повернути' };
var ARCHIVE_HEADERS = TASK_HEADERS.concat([ARCH.AT, ARCH.BY, ARCH.RESTORE]);

// Заголовки аркуша Inbox.
var I = {
  APPROVE: 'Підтверджено', REJECT: 'Відхилено', TASK: 'Задача', ASSIGNEE: 'Відповідальний', DEADLINE: 'Дедлайн',
  DESC: 'Опис', EXPECTED: 'Очікуваний результат', QUOTE: 'Цитата-доказ', SOURCE: 'Джерело',
  CREATED_BY: 'Хто поставив', CREATED_AT: 'Коли поставлено', MISSING: 'Чого не вистачає', STATUS: 'Статус', ID: 'ID',
  DUP: 'Можливий дубль', MERGE: 'Об\'єднати'
};
var INBOX_HEADERS = [I.APPROVE, I.REJECT, I.TASK, I.ASSIGNEE, I.DEADLINE, I.DESC, I.EXPECTED, I.QUOTE, I.SOURCE,
  I.CREATED_BY, I.CREATED_AT, I.MISSING, I.STATUS, I.ID, I.DUP, I.MERGE];
var INBOX_TRACKED = [I.TASK, I.ASSIGNEE, I.DEADLINE, I.DESC, I.EXPECTED, I.QUOTE];

var LOG_HEADERS = ['Час', 'Хто', 'Дія', 'ID', 'Поле', 'Було', 'Стало', 'Примітка'];
var TEAM_HEADERS = ['Ім\'я', 'Псевдоніми'];
var KB_HEADERS = ['ID', 'Назва', 'Категорія', 'Опис', 'Посилання', 'Файл', 'Пов\'язана задача', 'Теги', 'Хто додав', 'Коли додано'];

var STATUS = {
  NEW: 'Нове', INCOMPLETE: 'Неповне — не перенесено', MOVED: 'Перенесено', REJECTED: 'Відхилено'
};

// ---------------------------------------------------------------- helpers

function ss_() { return SpreadsheetApp.getActive(); }

function sheet_(name) {
  var s = ss_().getSheetByName(name);
  if (!s) throw new Error('Немає аркуша «' + name + '». Запустіть меню ThinkLab → Налаштувати.');
  return s;
}

function headers_(sh) {
  var lc = sh.getLastColumn();
  var map = {};
  if (lc < 1) return map;
  sh.getRange(1, 1, 1, lc).getValues()[0].forEach(function (h, i) {
    var k = Core.norm(h);
    if (k) map[k] = i + 1;
  });
  return map;
}

function headerAt_(map, col) {
  var name = '';
  Object.keys(map).forEach(function (h) { if (map[h] === col) name = h; });
  return name;
}

function need_(map, names, sheetName) {
  names.forEach(function (n) {
    if (!map[n]) throw new Error('В аркуші «' + sheetName + '» немає колонки «' + n + '». Запустіть Налаштувати.');
  });
}

function lastRowByCol_(sh, col) {
  var max = sh.getMaxRows();
  var vals = sh.getRange(1, col, max, 1).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (Core.norm(vals[i][0]) !== '') return i + 1;
  }
  return 1;
}

/**
 * Гарантує, що рядок row існує. Нові рядки вставляємо ПЕРЕД останнім, тоді вони потрапляють
 * усередину захищеного діапазону й успадковують валідацію (чекбокси).
 */
function ensureRow_(sh, row) {
  var max = sh.getMaxRows();
  if (row > max) sh.insertRowsBefore(max, row - max + 200);
}

function now_() { return new Date(); }

/** Date з Sheets (клітинка з датою) -> текст ДД.ММ.РРРР [ГГ:ХХ]. Час додаємо лише якщо він є. */
function dlText_(v) {
  if (!(v instanceof Date)) return v;
  var hasTime = v.getHours() !== 0 || v.getMinutes() !== 0;
  return Utilities.formatDate(v, TZ, hasTime ? 'dd.MM.yyyy HH:mm' : 'dd.MM.yyyy');
}

function log_(who, action, id, field, was, now, note) {
  try {
    sheet_(SHEET.LOG).appendRow([now_(), Core.neutralize(who || ''), action, id || '', field || '',
      Core.neutralize(was === undefined ? '' : was), Core.neutralize(now === undefined ? '' : now),
      Core.neutralize(note || '')]);
  } catch (err) {
    console.error('log_ failed: ' + err);
  }
}

/** Команда: імена для зіставлення з Fireflies і з тим, що називають люди. */
function readTeam_() {
  var sh = ss_().getSheetByName(SHEET.TEAM);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, TEAM_HEADERS.length).getValues();
  return vals.filter(function (r) { return Core.norm(r[0]); }).map(function (r) {
    return { name: Core.norm(r[0]), aliases: Core.norm(r[1]).split(',').map(Core.norm).filter(Boolean) };
  });
}

/** Хто зробив дію: email (для правок), або «(не визначено)». */
function who_(email) {
  var e = Core.norm(email);
  return e || '(не визначено)';
}

/** Хто редагує: лише e.user. Фолбеку на власника скрипту немає, щоб правки не приписувались йому. */
function userEmail_(e) {
  try { if (e && e.user && e.user.getEmail) return e.user.getEmail() || ''; } catch (err) { /* порожньо */ }
  return '';
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function maxIdIn_(sh) {
  if (!sh) return 0;
  var map = headers_(sh);
  if (!map[T.ID] || !map[T.TASK]) return 0;
  var last = lastRowByCol_(sh, map[T.TASK]);
  var max = 0;
  if (last > 1) {
    sh.getRange(2, map[T.ID], last - 1, 1).getValues().forEach(function (r) {
      var n = Core.parseIdNumber(r[0]);
      if (n > max) max = n;
    });
  }
  return max;
}

/** Наступний ID: лічильник у Script Properties, але не менше максимального ID в «Задачі» й «Архів». */
function nextTaskId_() {
  var props = PropertiesService.getScriptProperties();
  var counter = parseInt(props.getProperty('ID_COUNTER') || '0', 10);
  counter = Math.max(counter, maxIdIn_(ss_().getSheetByName(SHEET.TASKS)), maxIdIn_(ss_().getSheetByName(SHEET.ARCHIVE)));
  counter += 1;
  props.setProperty('ID_COUNTER', String(counter));
  return Core.nextId(counter);
}

/** Шукає задачу за ID в «Задачі», потім в «Архів». Повертає {sh, row, archived} або null. */
function locateTask_(id) {
  var want = Core.norm(id).toUpperCase();
  if (!want) return null;
  var names = [SHEET.TASKS, SHEET.ARCHIVE];
  for (var k = 0; k < names.length; k++) {
    var sh = ss_().getSheetByName(names[k]);
    if (!sh) continue;
    var map = headers_(sh);
    if (!map[T.ID] || !map[T.TASK]) continue;
    var last = lastRowByCol_(sh, map[T.TASK]);
    if (last < 2) continue;
    var vals = sh.getRange(2, map[T.ID], last - 1, 1).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (Core.norm(vals[i][0]).toUpperCase() === want) return { sh: sh, row: i + 2, archived: names[k] === SHEET.ARCHIVE };
    }
  }
  return null;
}

/** Канонічне ім'я з «Команда» (за іменем чи псевдонімом), інакше те, що сказала людина. Не вгадуємо. */
function canonicalAssignee_(name) {
  var n = Core.norm(name);
  if (!n) return '';
  return Core.matchTeamMember(n, readTeam_()) || n;
}

/** Додає пропозицію в Inbox. Повертає {row, missing}. */
function appendInbox_(rec) {
  var sh = sheet_(SHEET.INBOX);
  var map = headers_(sh);
  need_(map, INBOX_HEADERS, SHEET.INBOX);
  var missing = Core.missingFields({
    task: rec.task, assignee: rec.assignee, deadline: rec.deadline, description: rec.description,
    expected: rec.expected, quote: rec.quote
  });
  var dup = findDuplicateFor_(rec, map);
  var row = lastRowByCol_(sh, map[I.TASK]) + 1;
  ensureRow_(sh, row);
  var width = sh.getLastColumn();
  var values = [];
  for (var c = 0; c < width; c++) values.push('');
  function put(h, v) { if (map[h]) values[map[h] - 1] = Core.neutralize(v); }
  put(I.APPROVE, false); put(I.REJECT, false);
  put(I.TASK, Core.text(rec.task)); put(I.ASSIGNEE, Core.norm(rec.assignee)); put(I.DEADLINE, Core.norm(rec.deadline));
  put(I.DESC, Core.text(rec.description)); put(I.EXPECTED, Core.text(rec.expected)); put(I.QUOTE, Core.text(rec.quote));
  put(I.SOURCE, rec.source || ''); put(I.CREATED_BY, rec.createdBy || ''); put(I.CREATED_AT, rec.createdAt || now_());
  put(I.MISSING, missing.join('; ')); put(I.STATUS, STATUS.NEW);
  if (dup) { put(I.DUP, dup.label); put(I.MERGE, false); }
  sh.getRange(row, map[I.DEADLINE]).setNumberFormat('@'); // дедлайн лишається текстом, Sheets не перетворює його на дату
  sh.getRange(row, 1, 1, width).setValues([values]);
  try {
    sh.getRange(row, map[I.APPROVE], 1, 2).insertCheckboxes();
    sh.getRange(row, map[I.APPROVE], 1, 2).setValues([[false, false]]);
    if (dup && map[I.MERGE]) {
      sh.getRange(row, map[I.MERGE]).insertCheckboxes().setValue(false);
      sh.getRange(row, map[I.DUP]).setBackground('#FCE5CD').setWrap(true);
    }
  } catch (err) { console.error('checkboxes: ' + err); }
  log_(rec.createdBy, 'Нова пропозиція', '', I.TASK, '', rec.task,
    'Джерело: ' + (rec.source || '') + (missing.length ? ' | не вистачає: ' + missing.join('; ') : '') +
    (dup ? ' | можливий дубль: ' + dup.label : ''));
  return { row: row, missing: missing, duplicateOf: dup ? dup.label : '' };
}

// ---------------------------------------------------------------- дублі та відхилені рядки

/** Шукає схожу активну задачу або іншу необроблену пропозицію. Нічого не змінює. {ref, label} або null. */
function findDuplicateFor_(rec, inboxMap) {
  var cands = [];
  var tasks = ss_().getSheetByName(SHEET.TASKS);
  if (tasks) {
    var tmap = headers_(tasks);
    var tl = tmap[T.TASK] ? lastRowByCol_(tasks, tmap[T.TASK]) : 0;
    if (tl >= 2 && tmap[T.ID]) {
      var tv = tasks.getRange(2, 1, tl - 1, Math.max(tmap[T.TASK], tmap[T.ASSIGNEE], tmap[T.ID])).getValues();
      tv.forEach(function (r) {
        var id = Core.norm(r[tmap[T.ID] - 1]);
        if (id) cands.push({ ref: id, task: r[tmap[T.TASK] - 1], assignee: r[tmap[T.ASSIGNEE] - 1] });
      });
    }
  }
  var inbox = ss_().getSheetByName(SHEET.INBOX);
  if (inbox && inboxMap) {
    var il = lastRowByCol_(inbox, inboxMap[I.TASK]);
    if (il >= 2) {
      var wide = Math.max(inboxMap[I.TASK], inboxMap[I.ASSIGNEE], inboxMap[I.STATUS]);
      inbox.getRange(2, 1, il - 1, wide).getValues().forEach(function (r) {
        var st = String(r[inboxMap[I.STATUS] - 1]);
        if (st === STATUS.MOVED || st === STATUS.REJECTED) return;
        cands.push({ ref: 'Inbox', task: r[inboxMap[I.TASK] - 1], assignee: r[inboxMap[I.ASSIGNEE] - 1] });
      });
    }
  }
  var hit = Core.findDuplicate(rec, cands);
  if (!hit) return null;
  var title = Core.norm(hit.task);
  return { ref: hit.ref, label: hit.ref === 'Inbox' ? 'Inbox: ' + title : hit.ref + ': ' + title };
}

/** Прибирає рядок з Inbox. Якщо це єдиний рядок даних (Sheets не дозволяє видалити всі), очищує його. */
function removeInboxRow_(sh, row) {
  try {
    sh.deleteRow(row);
  } catch (err) {
    try { sh.getRange(row, 1, 1, sh.getMaxColumns()).clearContent(); } catch (err2) { console.error('removeInboxRow_: ' + err2); }
  }
}

/** Текст усієї пропозиції для журналу: після видалення рядка тут лишається повний слід. */
function inboxSummary_(rec) {
  var at = rec.createdAt;
  if (Object.prototype.toString.call(at) === '[object Date]') at = Utilities.formatDate(at, TZ, 'dd.MM.yyyy HH:mm');
  return 'виконавець: ' + (rec.assignee || '—') + ' | дедлайн: ' + (rec.deadline || '—') + ' | опис: ' + (rec.description || '—') +
    ' | результат: ' + (rec.expected || '—') + ' | цитата: ' + (rec.quote || '—') + ' | джерело: ' + (rec.source || '—') +
    ' | поставив: ' + (rec.createdBy || '—') + ' | коли: ' + (at || '—');
}

/** Дописує в «Цитата-доказ» цільового запису, звідки й коли прийшла об'єднана пропозиція. */
function appendMergedQuote_(sh, row, quoteCol, rec, by) {
  var cell = sh.getRange(row, quoteCol);
  var old = Core.text(cell.getValue());
  var add = '[об\'єднано ' + now_() + ', ' + by + '; джерело: ' + (rec.source || '—') + '; поставив: ' + (rec.createdBy || '—') +
    '] ' + (Core.text(rec.quote) || '(без цитати)');
  cell.setValue(Core.neutralize((old ? old + ' | ' : '') + add));
}

/** Власник поставив «Об'єднати»: пропозиція вливається у вказану задачу чи пропозицію й зникає з Inbox. */
function mergeRow_(sh, row, map, email) {
  var by = who_(email);
  var cb = sh.getRange(row, map[I.MERGE]);
  var label = Core.norm(sh.getRange(row, map[I.DUP]).getValue());
  var st = String(sh.getRange(row, map[I.STATUS]).getValue());
  function stop(msg) {
    cb.setValue(false);
    try { ss_().toast(msg, 'ThinkLab', 10); } catch (err) { /* ok */ }
  }
  if (!label) return stop('Для цього рядка дубль не знайдено: нічого не об\'єднано.');
  if (st === STATUS.MOVED) return stop('Рядок уже перенесено в «Задачі».');
  var rec = readInboxRec_(sh, row, map);
  var m = /^(TL-\d+):/.exec(label);
  if (m) {
    var loc = locateTask_(m[1]);
    if (!loc || loc.archived) return stop('Задачу ' + m[1] + ' не знайдено серед активних (вона в архіві чи видалена). Нічого не об\'єднано.');
    var tmap = headers_(loc.sh);
    appendMergedQuote_(loc.sh, loc.row, tmap[T.QUOTE], rec, by);
    var ts = now_();
    if (tmap[T.UPDATED_AT]) loc.sh.getRange(loc.row, tmap[T.UPDATED_AT]).setValue(ts);
    if (tmap[T.UPDATED_BY]) loc.sh.getRange(loc.row, tmap[T.UPDATED_BY]).setValue(by);
    log_(by, 'Об\'єднано дубль із задачею', m[1], I.TASK, '', rec.task, inboxSummary_(rec));
  } else if (/^Inbox:/.test(label)) {
    var want = Core.norm(label.replace(/^Inbox:\s*/, ''));
    var last = lastRowByCol_(sh, map[I.TASK]);
    var target = 0;
    for (var r = 2; r <= last; r++) {
      if (r === row) continue;
      var s2 = String(sh.getRange(r, map[I.STATUS]).getValue());
      if (s2 === STATUS.MOVED || s2 === STATUS.REJECTED) continue;
      if (Core.norm(sh.getRange(r, map[I.TASK]).getValue()) === want) { target = r; break; }
    }
    if (!target) return stop('Пропозицію «' + want + '» в Inbox не знайдено. Нічого не об\'єднано.');
    appendMergedQuote_(sh, target, map[I.QUOTE], rec, by);
    log_(by, 'Об\'єднано дубль із пропозицією Inbox', '', I.TASK, '', rec.task, 'у: ' + want + ' | ' + inboxSummary_(rec));
  } else {
    return stop('Невідомий формат у «Можливий дубль»: нічого не об\'єднано.');
  }
  removeInboxRow_(sh, row);
}

/** Прибирає з Inbox рядки зі статусом «Відхилено» (історичні). Знизу вгору. Повертає кількість. */
function purgeRejectedInbox_() {
  var sh = ss_().getSheetByName(SHEET.INBOX);
  if (!sh) return 0;
  var map = headers_(sh);
  if (!map[I.TASK] || !map[I.STATUS]) return 0;
  var last = lastRowByCol_(sh, map[I.TASK]);
  var n = 0;
  for (var r = last; r >= 2; r--) {
    if (String(sh.getRange(r, map[I.STATUS]).getValue()) === STATUS.REJECTED) { removeInboxRow_(sh, r); n++; }
  }
  if (n) log_('(система)', 'Прибрано відхилені з Inbox', '', '', '', n, 'Їхні дані збережено в журналі подіями «Відхилено»');
  return n;
}

// ---------------------------------------------------------------- архів

/** Копіює значення рядка між аркушами за назвами колонок. Рядки з «=» нейтралізуються. */
function copyRowByHeaders_(srcSh, srcRow, dstSh, dstRow, headerList) {
  var smap = headers_(srcSh), dmap = headers_(dstSh);
  var src = srcSh.getRange(srcRow, 1, 1, srcSh.getLastColumn()).getValues()[0];
  var width = dstSh.getLastColumn();
  var vals = [];
  for (var c = 0; c < width; c++) vals.push('');
  headerList.forEach(function (h) {
    if (smap[h] && dmap[h]) vals[dmap[h] - 1] = Core.neutralize(src[smap[h] - 1]);
  });
  dstSh.getRange(dstRow, 1, 1, width).setValues([vals]);
}

/** Переносить рядок з «Задачі» в «Архів» (без втрати колонок) і видаляє його з активних. Повертає рядок в архіві. */
function archiveRow_(sh, row, by) {
  var arch = sheet_(SHEET.ARCHIVE);
  var amap = headers_(arch);
  need_(amap, ARCHIVE_HEADERS, SHEET.ARCHIVE);
  var r = lastRowByCol_(arch, amap[T.TASK]) + 1;
  ensureRow_(arch, r);
  copyRowByHeaders_(sh, row, arch, r, TASK_HEADERS);
  arch.getRange(r, amap[ARCH.AT]).setValue(now_());
  arch.getRange(r, amap[ARCH.BY]).setValue(by);
  try { arch.getRange(r, amap[ARCH.RESTORE]).insertCheckboxes().setValue(false); } catch (err) { console.error('archive checkbox: ' + err); }
  sh.deleteRow(row);
  return r;
}

/** Повертає рядок з «Архів» в «Задачі» (Виконано знімається). */
function restoreRow_(arch, row, by) {
  var tasks = sheet_(SHEET.TASKS);
  var tmap = headers_(tasks);
  need_(tmap, TASK_HEADERS, SHEET.TASKS);
  var r = lastRowByCol_(tasks, tmap[T.TASK]) + 1;
  ensureRow_(tasks, r);
  var amap = headers_(arch);
  var id = String(arch.getRange(row, amap[T.ID]).getValue());
  copyRowByHeaders_(arch, row, tasks, r, TASK_HEADERS);
  try {
    tasks.getRange(r, tmap[T.DOING]).insertCheckboxes().setValue(false);
    tasks.getRange(r, tmap[T.DONE]).insertCheckboxes().setValue(false);
  } catch (err) { console.error('restore checkboxes: ' + err); }
  if (tmap[T.UPDATED_AT]) tasks.getRange(r, tmap[T.UPDATED_AT]).setValue(now_());
  if (tmap[T.UPDATED_BY]) tasks.getRange(r, tmap[T.UPDATED_BY]).setValue(by);
  arch.deleteRow(row);
  log_(by, 'Повернуто з архіву', id, T.DONE, 'TRUE', 'FALSE', '');
  return r;
}

/**
 * Записує результат у рядок задачі. Повертає {ok, id, error, partial, archived}.
 * Є «що лишилось відкритим» -> задача не закривається, лишається «В процесі».
 * Інакше -> «Виконано» і задача переходить в «Архів».
 */
function completeTask_(id, result, open, link, by) {
  var cleanId = Core.norm(id).toUpperCase();
  var loc = locateTask_(cleanId);
  if (!loc) {
    log_(by, 'ПОМИЛКА: ID не знайдено', cleanId, '', '', '', 'Результат не записано: ' + Core.text(result).slice(0, 200));
    return { ok: false, error: 'ID «' + cleanId + '» не знайдено в таблиці.' };
  }
  var sh = loc.sh;
  var map = headers_(sh);
  need_(map, [T.ACTUAL, T.LINK, T.DONE, T.DOING], sh.getName());
  var tail = Core.text(open);
  var full = Core.text(result) + (tail ? '\n\nЛишилось відкритим: ' + tail : '');
  var oldResult = sh.getRange(loc.row, map[T.ACTUAL]).getValue();
  if (full !== '') sh.getRange(loc.row, map[T.ACTUAL]).setValue(Core.neutralize(full));
  var oldLink = Core.text(sh.getRange(loc.row, map[T.LINK]).getValue());
  var newLink = Core.norm(link);
  if (newLink) {
    sh.getRange(loc.row, map[T.LINK]).setValue(Core.neutralize(oldLink && oldLink.indexOf(newLink) === -1 ? oldLink + '\n' + newLink : (oldLink || newLink)));
  }
  sh.getRange(loc.row, map[T.DOING]).setValue(!!tail);
  sh.getRange(loc.row, map[T.DONE]).setValue(!tail);
  if (map[T.UPDATED_AT]) sh.getRange(loc.row, map[T.UPDATED_AT]).setValue(now_());
  if (map[T.UPDATED_BY]) sh.getRange(loc.row, map[T.UPDATED_BY]).setValue(by);
  log_(by, tail ? 'Часткове завершення' : 'Завершено', cleanId, T.ACTUAL, oldResult, full, 'Посилання: ' + newLink);
  var archived = loc.archived;
  if (!tail && !loc.archived) {
    archiveRow_(sh, loc.row, by);
    archived = true;
    log_(by, 'Задачу перенесено в архів', cleanId, '', '', '', '');
  }
  return { ok: true, id: cleanId, partial: !!tail, archived: archived };
}

// ---------------------------------------------------------------- edits

/** Installable onEdit (створюється в setup). НЕ називати onEdit — інакше спрацює ще й simple trigger. */
function handleEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  var name = sh.getName();
  if (e.range.getRow() < 2) return;
  if (name === SHEET.INBOX) return handleInboxEdit_(e, sh);
  if (name === SHEET.TASKS) return handleTasksEdit_(e, sh);
  if (name === SHEET.ARCHIVE) return handleArchiveEdit_(e, sh);
  if (name === SHEET.APPROVAL) return handleApprovalEdit_(e, sh);
}

// ---------------------------------------------------------------- «На затвердження»

// Аркуш для затвердження дизайну, концепцій, розсилок, програм. Шапка в рядку 4, зверху підсумок.
var APPROVAL = {
  HEADER_ROW: 4,
  H: {
    ID: 'ID', TITLE: 'Що затверджуємо', CAT: 'Категорія', DESC: 'Опис', LINK: 'Посилання на матеріал',
    BY: 'Хто подав', AT: 'Коли подано', DECISION: 'Рішення', COMMENT: 'Коментар керівника',
    DECIDED_AT: 'Коли рішення', DECIDED_BY: 'Хто вирішив'
  },
  CATEGORIES: ['Дизайн', 'Концепція', 'Розсилка', 'Програма', 'Інше'],
  DECISIONS: ['Очікує', 'Затверджено', 'Потрібні правки']
};

function approvalHeaderList_() {
  var H = APPROVAL.H;
  return [H.ID, H.TITLE, H.CAT, H.DESC, H.LINK, H.BY, H.AT, H.DECISION, H.COMMENT, H.DECIDED_AT, H.DECIDED_BY];
}

function approvalHeaders_(sh) {
  var lc = sh.getLastColumn();
  var map = {};
  if (lc < 1) return map;
  sh.getRange(APPROVAL.HEADER_ROW, 1, 1, lc).getValues()[0].forEach(function (h, i) {
    var k = Core.norm(h);
    if (k) map[k] = i + 1;
  });
  return map;
}

function nextApprovalId_(sh, map) {
  var last = sh.getMaxRows();
  var first = APPROVAL.HEADER_ROW + 1;
  var max = 0;
  if (last >= first) {
    sh.getRange(first, map[APPROVAL.H.ID], last - first + 1, 1).getValues().forEach(function (r) {
      var n = Core.parseApprovalIdNumber(r[0]);
      if (n > max) max = n;
    });
  }
  return Core.nextApprovalId(max + 1);
}

/**
 * Правки в аркуші «На затвердження»:
 *  - заповнили «Що затверджуємо» в новому рядку -> ID ZT-xxxx, «Очікує», «Коли подано» (+ «Хто подав», якщо відомий email);
 *  - змінили «Рішення» -> «Коли рішення», «Хто вирішив», рядок у «Лог»;
 *  - «Потрібні правки» без коментаря відхиляється (як «Виконано» без результату).
 */
/** Підсумок у B2:D2: кількість рядків за рішенням. Значення (не формули), щоб не залежати від локалі таблиці. */
function updateApprovalSummary_(sh) {
  var map = approvalHeaders_(sh);
  var col = map[APPROVAL.H.DECISION];
  if (!col) return;
  var first = APPROVAL.HEADER_ROW + 1;
  var n = sh.getMaxRows() - first + 1;
  if (n < 1) return;
  var vals = sh.getRange(first, col, n, 1).getValues();
  var counts = {};
  APPROVAL.DECISIONS.forEach(function (d) { counts[d] = 0; });
  vals.forEach(function (r) {
    var v = Core.norm(r[0]);
    if (counts[v] !== undefined) counts[v]++;
  });
  APPROVAL.DECISIONS.forEach(function (d, i) { sh.getRange(2, 2 + i).setValue(d + ': ' + counts[d]); });
}

function handleApprovalEdit_(e, sh) {
  try {
    handleApprovalEditCore_(e, sh);
  } finally {
    try { updateApprovalSummary_(sh); } catch (err) { console.error('summary: ' + err); }
  }
}

function handleApprovalEditCore_(e, sh) {
  var row = e.range.getRow();
  if (row <= APPROVAL.HEADER_ROW) return;
  if (e.range.getNumRows() !== 1 || e.range.getNumColumns() !== 1) return;
  var H = APPROVAL.H;
  var map = approvalHeaders_(sh);
  if (!map[H.ID] || !map[H.TITLE] || !map[H.DECISION]) return;
  var header = headerAt_(map, e.range.getColumn());
  var email = userEmail_(e);
  var by = who_(email);
  function cell(h) { return sh.getRange(row, map[h]); }

  if (header === H.TITLE) {
    if (Core.text(e.value === undefined ? '' : e.value) === '') return;
    withLock_(function () {
      if (Core.norm(cell(H.ID).getValue()) !== '') return;
      var id = nextApprovalId_(sh, map);
      cell(H.ID).setValue(id);
      if (Core.norm(cell(H.DECISION).getValue()) === '') cell(H.DECISION).setValue(APPROVAL.DECISIONS[0]);
      if (Core.norm(cell(H.AT).getValue()) === '') cell(H.AT).setValue(now_());
      if (Core.norm(cell(H.BY).getValue()) === '' && Core.norm(email) !== '') cell(H.BY).setValue(email);
      log_(by, 'На затвердження: нова позиція', id, H.TITLE, '', e.value, '');
    });
    return;
  }

  if (header === H.DECISION) {
    var oldV = e.oldValue === undefined ? '' : String(e.oldValue);
    var newV = e.value === undefined ? '' : String(e.value);
    var id2 = Core.norm(cell(H.ID).getValue());
    if (newV === 'Потрібні правки' && Core.text(cell(H.COMMENT).getValue()) === '') {
      e.range.setValue(oldV || APPROVAL.DECISIONS[0]);
      log_(by, 'ВІДХИЛЕНО: «Потрібні правки» без коментаря', id2, H.DECISION, oldV, newV,
        'Спершу напишіть «Коментар керівника»');
      try { ss_().toast('Для «Потрібні правки» напишіть коментар: що саме виправити.', 'ThinkLab', 10); } catch (err) { /* ok */ }
      return;
    }
    if (newV === '') { // очистили клітинку: повертаємо «Очікує»
      newV = APPROVAL.DECISIONS[0];
      e.range.setValue(newV);
    }
    cell(H.DECIDED_AT).setValue(now_());
    cell(H.DECIDED_BY).setValue(by);
    log_(by, 'Рішення: ' + newV, id2, H.DECISION, oldV, newV, Core.text(cell(H.COMMENT).getValue()).slice(0, 200));
  }
}

function handleArchiveEdit_(e, sh) {
  var map = headers_(sh);
  if (!map[ARCH.RESTORE] || e.range.getColumn() !== map[ARCH.RESTORE]) return;
  if (e.range.getNumRows() !== 1 || !Core.isTrue(e.value)) return;
  var by = who_(userEmail_(e));
  withLock_(function () { restoreRow_(sh, e.range.getRow(), by); });
}

function handleInboxEdit_(e, sh) {
  var map = headers_(sh);
  if (!map[I.APPROVE] || !map[I.REJECT]) return;
  var email = userEmail_(e);
  var r0 = e.range.getRow(), nr = e.range.getNumRows();
  var c0 = e.range.getColumn(), nc = e.range.getNumColumns();
  function covers(col) { return col >= c0 && col < c0 + nc; }

  var mergeCol = map[I.MERGE];
  if (covers(map[I.APPROVE]) || covers(map[I.REJECT]) || (mergeCol && covers(mergeCol))) {
    // Знизу вгору: відхилення й об'єднання видаляють рядки, номери вищих рядків не зсуваються.
    for (var i = nr - 1; i >= 0; i--) {
      var row = r0 + i;
      if (row < 2) continue;
      if (covers(map[I.APPROVE]) && Core.isTrue(sh.getRange(row, map[I.APPROVE]).getValue())) {
        withLock_(function () { approveRow_(sh, row, map, email); });
      } else if (covers(map[I.REJECT]) && Core.isTrue(sh.getRange(row, map[I.REJECT]).getValue())) {
        withLock_(function () { rejectRow_(sh, row, map, email); });
      } else if (mergeCol && covers(mergeCol) && Core.isTrue(sh.getRange(row, mergeCol).getValue())) {
        withLock_(function () { mergeRow_(sh, row, map, email); });
      }
    }
    return;
  }

  // Правка полів пропозиції.
  for (var k = 0; k < nr; k++) {
    var rr = r0 + k;
    if (rr < 2) continue;
    var status = String(sh.getRange(rr, map[I.STATUS]).getValue());
    if (status === STATUS.MOVED) {
      log_(who_(email), 'Правка перенесеного рядка Inbox (ігнорується)', String(sh.getRange(rr, map[I.ID]).getValue()),
        headerAt_(map, c0), '', '', 'Змінюйте задачу в аркуші «Задачі»');
      continue;
    }
    var header = headerAt_(map, c0);
    if (nr === 1 && nc === 1 && INBOX_TRACKED.indexOf(header) !== -1) {
      log_(who_(email), 'Правка Inbox', '', header, e.oldValue === undefined ? '' : e.oldValue, e.value === undefined ? '' : e.value, '');
    }
    if (c0 !== map[I.MISSING] && c0 !== map[I.STATUS] && c0 !== map[I.ID] && c0 !== map[I.DUP]) refreshMissing_(sh, rr, map);
  }
}

/**
 * Обробляє рядки Inbox, де галочку проставлено не вручну (API/конектор не запускають onEdit).
 * Лише повторює дію, яку власник уже позначив: «Підтверджено», «Відхилено», «Об'єднати».
 * Рядки зі статусом «Перенесено» пропускає. Тригер раз на 5 хвилин (setup).
 */
function sweepInbox() {
  var sh = sheet_(SHEET.INBOX);
  var map = headers_(sh);
  if (!map[I.APPROVE] || !map[I.REJECT] || !map[I.STATUS]) return 0;
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var n = last - 1;
  var appr = sh.getRange(2, map[I.APPROVE], n, 1).getValues();
  var rej = sh.getRange(2, map[I.REJECT], n, 1).getValues();
  var mrg = map[I.MERGE] ? sh.getRange(2, map[I.MERGE], n, 1).getValues() : null;
  var st = sh.getRange(2, map[I.STATUS], n, 1).getValues();
  var who = 'Автоперенесення (галочка власника)';
  var done = 0;
  for (var i = n - 1; i >= 0; i--) { // знизу вгору: видалення не зсуває рядки вище
    var row = i + 2;
    var status = String(st[i][0]);
    if (status === STATUS.MOVED) continue;
    if (Core.isTrue(rej[i][0])) {
      withLock_(function () { rejectRow_(sh, row, map, who); });
      done++;
    } else if (Core.isTrue(appr[i][0]) && status !== STATUS.REJECTED) {
      withLock_(function () { approveRow_(sh, row, map, who); });
      done++;
    } else if (mrg && Core.isTrue(mrg[i][0])) {
      withLock_(function () { mergeRow_(sh, row, map, who); });
      done++;
    }
  }
  return done;
}

function readInboxRec_(sh, row, map) {
  function v(h) { return sh.getRange(row, map[h]).getValue(); }
  return {
    task: v(I.TASK), assignee: v(I.ASSIGNEE), deadline: dlText_(v(I.DEADLINE)), description: v(I.DESC),
    expected: v(I.EXPECTED), quote: v(I.QUOTE), source: v(I.SOURCE), createdBy: v(I.CREATED_BY),
    createdAt: v(I.CREATED_AT)
  };
}

function refreshMissing_(sh, row, map) {
  var miss = Core.missingFields(readInboxRec_(sh, row, map));
  sh.getRange(row, map[I.MISSING]).setValue(miss.join('; '));
}

function rejectRow_(sh, row, map, email) {
  var st = String(sh.getRange(row, map[I.STATUS]).getValue());
  if (st === STATUS.MOVED) { sh.getRange(row, map[I.REJECT]).setValue(false); return; }
  var rec = readInboxRec_(sh, row, map);
  // Спершу слід у журналі (з усіма даними), потім рядок зникає з Inbox.
  log_(who_(email), 'Відхилено', '', I.TASK, '', rec.task, inboxSummary_(rec));
  removeInboxRow_(sh, row);
}

function approveRow_(sh, row, map, email) {
  var status = String(sh.getRange(row, map[I.STATUS]).getValue());
  if (status === STATUS.MOVED) return;
  if (status === STATUS.REJECTED) {
    sh.getRange(row, map[I.APPROVE]).setValue(false);
    log_(who_(email), 'Підтвердження відхиленого рядка заблоковано', '', I.TASK, '', sh.getRange(row, map[I.TASK]).getValue(),
      'Зніміть «Відхилено» і змініть Статус вручну, якщо це помилка');
    return;
  }
  var rec = readInboxRec_(sh, row, map);
  var miss = Core.missingFields(rec);
  if (miss.length) {
    sh.getRange(row, map[I.MISSING]).setValue(miss.join('; '));
    sh.getRange(row, map[I.STATUS]).setValue(STATUS.INCOMPLETE);
    sh.getRange(row, map[I.APPROVE]).setValue(false);
    log_(who_(email), 'Підтвердження зупинено: неповне', '', I.TASK, '', rec.task, 'Не вистачає: ' + miss.join('; '));
    try { ss_().toast('Не перенесено. Допишіть: ' + miss.join('; '), 'ThinkLab', 15); } catch (err) { /* ok */ }
    return;
  }
  var deadline = Core.parseDeadline(rec.deadline);
  var tasks = sheet_(SHEET.TASKS);
  var tmap = headers_(tasks);
  need_(tmap, TASK_HEADERS, SHEET.TASKS);
  var id = nextTaskId_(); // після всіх перевірок, щоб не було «дірок» в ID
  var r = lastRowByCol_(tasks, tmap[T.TASK]) + 1;
  ensureRow_(tasks, r);
  var deadlineDate = deadline.ok ? new Date(deadline.y, deadline.m - 1, deadline.d, deadline.hh, deadline.mm) : null;
  var ts = now_();
  var by = who_(email);
  function put(h, v) { tasks.getRange(r, tmap[h]).setValue(Core.neutralize(v)); }
  tasks.getRange(r, tmap[T.DEADLINE]).setNumberFormat('@');
  put(T.TASK, Core.text(rec.task)); put(T.ASSIGNEE, Core.norm(rec.assignee));
  put(T.DEADLINE, Core.formatDeadline(deadline)); put(T.DESC, Core.text(rec.description));
  put(T.EXPECTED, Core.text(rec.expected));
  put(T.ID, id);
  // Одразу фіксуємо, що рядок перенесено, щоб повторна галочка не створила дубль.
  sh.getRange(row, map[I.STATUS]).setValue(STATUS.MOVED);
  sh.getRange(row, map[I.ID]).setValue(id);
  sh.getRange(row, map[I.MISSING]).setValue('');
  put(T.SOURCE, rec.source); put(T.QUOTE, rec.quote); put(T.CREATED_BY, rec.createdBy);
  put(T.CREATED_AT, rec.createdAt || ts); put(T.APPROVED_BY, by); put(T.APPROVED_AT, ts);
  put(T.UPDATED_AT, ts); put(T.UPDATED_BY, by);
  try {
    tasks.getRange(r, tmap[T.DOING]).insertCheckboxes().setValue(false);
    tasks.getRange(r, tmap[T.DONE]).insertCheckboxes().setValue(false);
    if (deadlineDate) tasks.getRange(r, tmap[T.DEADLINE_DATE]).setValue(deadlineDate).setNumberFormat('dd.MM.yyyy HH:mm');
  } catch (err) { console.error('cosmetics: ' + err); }
  log_(by, 'Підтверджено → Задачі', id, I.TASK, '', rec.task, 'Поставив: ' + rec.createdBy + ' | джерело: ' + rec.source);
}

function handleTasksEdit_(e, sh) {
  var map = headers_(sh);
  if (!map[T.TASK]) return;
  var col = e.range.getColumn();
  var row = e.range.getRow();
  var header = headerAt_(map, col);
  if (header === T.UPDATED_AT || header === T.UPDATED_BY) return;
  var by = who_(userEmail_(e));
  var single = e.range.getNumRows() === 1 && e.range.getNumColumns() === 1;
  var oldVal = single ? (e.oldValue === undefined ? '' : e.oldValue) : '(діапазон)';
  var newVal = single ? (e.value === undefined ? '' : e.value) : '(діапазон)';
  var id = map[T.ID] ? Core.norm(sh.getRange(row, map[T.ID]).getValue()) : '';

  // «Виконано» без результату дозволено: результат бажаний, але не обов'язковий.
  // Рядок, доданий вручну без ID: присвоюємо ID й чесно позначаємо походження.
  if (!id && map[T.ID] && Core.norm(sh.getRange(row, map[T.TASK]).getValue()) !== '') {
    try {
      withLock_(function () {
        id = nextTaskId_();
        sh.getRange(row, map[T.ID]).setValue(id);
        if (map[T.SOURCE] && Core.norm(sh.getRange(row, map[T.SOURCE]).getValue()) === '') {
          sh.getRange(row, map[T.SOURCE]).setValue('Додано вручну в таблицю (без підтвердження через Inbox)');
        }
        if (map[T.CREATED_BY] && Core.norm(sh.getRange(row, map[T.CREATED_BY]).getValue()) === '') {
          sh.getRange(row, map[T.CREATED_BY]).setValue(by);
        }
        if (map[T.CREATED_AT] && Core.norm(sh.getRange(row, map[T.CREATED_AT]).getValue()) === '') {
          sh.getRange(row, map[T.CREATED_AT]).setValue(now_());
        }
      });
      log_(by, 'Ручний рядок без Inbox: присвоєно ID', id, '', '', '', 'Не проходив підтвердження');
    } catch (err) { console.error('manual row id: ' + err); }
  }

  // «Виконано» (з результатом): задача переходить в архів.
  if (single && header === T.DONE && Core.isTrue(e.value)) {
    if (map[T.UPDATED_AT]) sh.getRange(row, map[T.UPDATED_AT]).setValue(now_());
    if (map[T.UPDATED_BY]) sh.getRange(row, map[T.UPDATED_BY]).setValue(by);
    withLock_(function () { archiveRow_(sh, row, by); });
    log_(by, 'Задачу перенесено в архів', id, T.DONE, oldVal, newVal, 'Галочка «Виконано»');
    return;
  }

  log_(by, 'Зміна', id, header, oldVal, newVal, '');
  if (map[T.UPDATED_AT]) sh.getRange(row, map[T.UPDATED_AT]).setValue(now_());
  if (map[T.UPDATED_BY]) sh.getRange(row, map[T.UPDATED_BY]).setValue(by);
}

// ---------------------------------------------------------------- API (для ШІ)

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function tokenOk_(given) {
  var real = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!real || !given) return false;
  var a = String(given), b = String(real);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** GET без даних: лише перевірка, що API живе. */
function doGet() {
  return json_({ ok: true, service: 'thinklab-tasks', note: 'Використовуйте POST з JSON і token.' });
}

/**
 * POST JSON: {token, action: "add"|"complete"|"list"|"attach"|"kb_add"|"kb_list", ...}.
 * add: {task, assignee, deadline, description, expected, quote, source, by}
 *   -> пропозиція в Inbox (стане задачею лише після підтвердження). Відповідь містить missing: чого не вистачає.
 * complete: {id, result, link, open, by, [filename, mimeType, contentBase64]} -> результат у рядок задачі;
 *   без open задача переходить в «Архів».
 * list: {assignee?, status?: "active"|"archived"|"all"} -> задачі (для «покажи мої задачі» і пошуку ID).
 * attach: {id, filename, mimeType, contentBase64, by, [toKnowledgeBase, category, title, description, tags]}.
 * kb_add: {title, category, link | filename+contentBase64, description?, tags?, task?, by}.
 * kb_list: {query?, category?}.
 * Ніяких значень API не вигадує: що передали, те й записується.
 */
function doPost(e) {
  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) {
    return json_({ ok: false, error: 'Некоректний JSON.' });
  }
  if (!tokenOk_(body.token)) return json_({ ok: false, error: 'Невірний або відсутній token.' });
  var by = Core.norm(body.by) ? Core.norm(body.by) + ' (через API)' : '(через API, ім\'я не передано)';
  try {
    if (body.action === 'add') {
      var res = withLock_(function () {
        return appendInbox_({
          task: body.task, assignee: canonicalAssignee_(body.assignee), deadline: body.deadline,
          description: body.description, expected: body.expected, quote: body.quote,
          source: 'API: ' + (Core.norm(body.source) || 'чат із ШІ'), createdBy: by, createdAt: now_()
        });
      });
      return json_({ ok: true, status: 'у Inbox, чекає підтвердження', inboxRow: res.row, missing: res.missing,
        duplicateOf: res.duplicateOf || '' });
    }
    if (body.action === 'complete') {
      var done = withLock_(function () {
        var r = completeTask_(body.id, body.result, body.open, body.link, by);
        if (r.ok && (body.contentBase64 || Core.norm(body.filename))) {
          r.file = attachFile_(body, by);
          if (!r.file.ok) {
            r.ok = false;
            r.error = 'Результат записано й задачу закрито, але файл не збережено: ' + r.file.error;
          }
        }
        return r;
      });
      return json_(done);
    }
    if (body.action === 'list') return json_({ ok: true, tasks: listTasks_(body.assignee, body.status) });
    if (body.action === 'attach') return json_(withLock_(function () { return attachFile_(body, by); }));
    if (body.action === 'kb_add') return json_(withLock_(function () { return kbAdd_(body, by); }));
    if (body.action === 'kb_list') return json_({ ok: true, items: kbList_(body.query, body.category) });
    return json_({ ok: false, error: 'Невідома action. Доступні: add, complete, list, attach, kb_add, kb_list.' });
  } catch (err2) {
    log_(by, 'ПОМИЛКА API', '', '', '', '', String(err2));
    return json_({ ok: false, error: 'Внутрішня помилка. Деталі в аркуші «Лог».' });
  }
}

function listTasks_(assignee, status) {
  var st = Core.norm(status).toLowerCase() || 'active';
  var names = st === 'archived' ? [SHEET.ARCHIVE] : st === 'all' ? [SHEET.TASKS, SHEET.ARCHIVE] : [SHEET.TASKS];
  var want = assignee ? Core.norm(canonicalAssignee_(assignee)).toLowerCase() : '';
  var out = [];
  names.forEach(function (name) {
    var sh = ss_().getSheetByName(name);
    if (!sh) return;
    var map = headers_(sh);
    if (!map[T.TASK] || !map[T.ID]) return;
    var last = lastRowByCol_(sh, map[T.TASK]);
    if (last < 2) return;
    var rows = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
    function cell(r, h) { return map[h] ? r[map[h] - 1] : ''; }
    rows.forEach(function (r) {
      if (Core.norm(cell(r, T.TASK)) === '') return;
      if (want && Core.norm(cell(r, T.ASSIGNEE)).toLowerCase() !== want) return;
      var dl = dlText_(cell(r, T.DEADLINE));
      out.push({
        id: cell(r, T.ID), task: cell(r, T.TASK), assignee: cell(r, T.ASSIGNEE),
        deadline: dl instanceof Date ? '' : String(dl),
        expectedResult: cell(r, T.EXPECTED), inProgress: Core.isTrue(cell(r, T.DOING)), done: Core.isTrue(cell(r, T.DONE)),
        actualResult: cell(r, T.ACTUAL), link: cell(r, T.LINK), archived: name === SHEET.ARCHIVE
      });
    });
  });
  return out.slice(0, 300);
}

/** Меню ThinkLab → API-токен: створює (або оновлює) токен і показує його власнику. */
function createApiToken() {
  assertOwner_();
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('API_TOKEN', token);
  var url = apiUrl_();
  SpreadsheetApp.getUi().alert('API-токен (дайте команді; попередній токен більше не діє):\n\n' + token +
    '\n\nАдреса API:\n' + (url || '(спершу розгорніть як веб-додаток: Ввести в дію → Нове розгортання)'));
}

// ---------------------------------------------------------------- Файли і база знань

var MAX_FILE_BYTES = 25 * 1024 * 1024;

function driveFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/** Коренева папка файлів (створюється один раз у Drive власника; поділіться нею з командою в Drive). */
function rootFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('ROOT_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (err) { /* створимо нову */ } }
  var f = DriveApp.createFolder('ThinkLab — файли');
  props.setProperty('ROOT_FOLDER_ID', f.getId());
  return f;
}

function saveFile_(folder, filename, mimeType, base64) {
  var name = Core.safeFileName(filename);
  if (!name) return { ok: false, error: 'Не вказано filename.' };
  if (!base64) return { ok: false, error: 'Порожній contentBase64.' };
  var bytes = Utilities.base64Decode(String(base64));
  if (bytes.length > MAX_FILE_BYTES) {
    return { ok: false, error: 'Файл більший за 25 МБ: завантажте його у спільну папку Drive й передайте link.' };
  }
  var blob = Utilities.newBlob(bytes, mimeType || 'application/octet-stream', name);
  var file = folder.createFile(blob);
  return { ok: true, name: file.getName(), url: file.getUrl(), id: file.getId(), bytes: bytes.length };
}

/**
 * Прикріплює файл до задачі (активної чи в архіві): зберігає в Drive (ThinkLab — файли / Результати / TL-xxxx)
 * і додає посилання в «Посилання на результат». toKnowledgeBase: true — ще й записує в «База знань».
 */
function attachFile_(body, by) {
  var id = Core.norm(body.id).toUpperCase();
  var loc = locateTask_(id);
  if (!loc) return { ok: false, error: 'ID «' + id + '» не знайдено.' };
  var linkOnly = Core.norm(body.link);
  var saved;
  if (!body.contentBase64 && linkOnly) {
    saved = { ok: true, name: linkOnly, url: linkOnly, bytes: 0 };
  } else {
    var folder = driveFolder_(driveFolder_(rootFolder_(), 'Результати'), id);
    saved = saveFile_(folder, body.filename, body.mimeType, body.contentBase64);
    if (!saved.ok) return saved;
  }
  var sh = loc.sh;
  var map = headers_(sh);
  need_(map, [T.LINK], sh.getName());
  var cell = sh.getRange(loc.row, map[T.LINK]);
  var old = Core.text(cell.getValue());
  cell.setValue(Core.neutralize(old ? old + '\n' + saved.url : saved.url));
  if (map[T.UPDATED_AT]) sh.getRange(loc.row, map[T.UPDATED_AT]).setValue(now_());
  if (map[T.UPDATED_BY]) sh.getRange(loc.row, map[T.UPDATED_BY]).setValue(by);
  log_(by, 'Файл до результату', id, T.LINK, old, saved.url, saved.name + ' (' + saved.bytes + ' байт)');
  var out = { ok: true, id: id, file: saved.name, url: saved.url };
  if (body.toKnowledgeBase) {
    out.knowledgeBase = kbAdd_({
      title: body.title || saved.name, category: body.category, description: body.description,
      link: saved.url, task: id, tags: body.tags
    }, by);
  }
  return out;
}

function nextKbId_(sh, map) {
  var last = lastRowByCol_(sh, map['ID']);
  var max = 0;
  if (last > 1) {
    sh.getRange(2, map['ID'], last - 1, 1).getValues().forEach(function (r) {
      var m = /^KB-(\d+)$/.exec(Core.norm(r[0]).toUpperCase());
      if (m && +m[1] > max) max = +m[1];
    });
  }
  var n = String(max + 1);
  while (n.length < 4) n = '0' + n;
  return 'KB-' + n;
}

/** База знань: title і category обов'язкові, а також link або файл. Нічого не вигадується. */
function kbAdd_(body, by) {
  var title = Core.text(body.title);
  var category = Core.norm(body.category);
  if (!title || !category) return { ok: false, error: 'Потрібні title і category.' };
  var link = Core.norm(body.link);
  var fileUrl = '';
  if (body.contentBase64) {
    var folder = driveFolder_(driveFolder_(rootFolder_(), 'База знань'), Core.safeFileName(category) || 'Інше');
    var saved = saveFile_(folder, body.filename, body.mimeType, body.contentBase64);
    if (!saved.ok) return saved;
    fileUrl = saved.url;
  }
  if (!link && !fileUrl) return { ok: false, error: 'Потрібен link або файл (filename + contentBase64).' };
  var sh = sheet_(SHEET.KB);
  var map = headers_(sh);
  need_(map, KB_HEADERS, SHEET.KB);
  var id = nextKbId_(sh, map);
  var row = lastRowByCol_(sh, map['Назва']) + 1;
  ensureRow_(sh, row);
  function put(h, v) { sh.getRange(row, map[h]).setValue(Core.neutralize(v)); }
  put('ID', id); put('Назва', title); put('Категорія', category); put('Опис', Core.text(body.description));
  put('Посилання', link); put('Файл', fileUrl); put('Пов\'язана задача', Core.norm(body.task).toUpperCase());
  put('Теги', Core.norm(body.tags)); put('Хто додав', by); put('Коли додано', now_());
  log_(by, 'База знань: додано', id, 'Назва', '', title, (fileUrl || link));
  return { ok: true, id: id, title: title, url: fileUrl || link };
}

function kbList_(query, category) {
  var sh = sheet_(SHEET.KB);
  var map = headers_(sh);
  need_(map, KB_HEADERS, SHEET.KB);
  var last = lastRowByCol_(sh, map['Назва']);
  if (last < 2) return [];
  var q = Core.norm(query).toLowerCase();
  var cat = Core.norm(category).toLowerCase();
  var rows = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
  function cell(r, h) { return r[map[h] - 1]; }
  var out = [];
  rows.forEach(function (r) {
    if (Core.norm(cell(r, 'Назва')) === '') return;
    if (cat && Core.norm(cell(r, 'Категорія')).toLowerCase() !== cat) return;
    var hay = [cell(r, 'Назва'), cell(r, 'Опис'), cell(r, 'Теги'), cell(r, 'Категорія')].join(' ').toLowerCase();
    if (q && hay.indexOf(q) === -1) return;
    out.push({
      id: cell(r, 'ID'), title: cell(r, 'Назва'), category: cell(r, 'Категорія'), description: cell(r, 'Опис'),
      link: cell(r, 'Посилання'), file: cell(r, 'Файл'), task: cell(r, 'Пов\'язана задача'), tags: cell(r, 'Теги')
    });
  });
  return out.slice(0, 100);
}

/** Один раз запустити з меню: дає скрипту доступ до Drive (потрібен для файлів). */
function authorizeDrive() {
  assertOwner_();
  var f = rootFolder_();
  SpreadsheetApp.getUi().alert('Доступ до Drive є. Папка файлів: ' + f.getUrl() +
    '\n\nПоділіться нею з командою в Drive (інакше файли бачитиме лише власник).');
}

// ---------------------------------------------------------------- Fireflies

function fetchFirefliesPage_(key, from, skip) {
  var query = 'query($from: DateTime, $skip: Int){ transcripts(fromDate:$from, limit:50, skip:$skip){ ' +
    'id title dateString transcript_url organizer_email summary{ action_items } } }';
  var resp = UrlFetchApp.fetch('https://api.fireflies.ai/graphql', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify({ query: query, variables: { from: from.toISOString(), skip: skip } })
  });
  if (resp.getResponseCode() !== 200) {
    throw new Error('HTTP ' + resp.getResponseCode() + ': ' + resp.getContentText().slice(0, 300));
  }
  var body = JSON.parse(resp.getContentText());
  if (body.errors) throw new Error(JSON.stringify(body.errors).slice(0, 300));
  return (body.data && body.data.transcripts) || [];
}

/**
 * Раз на годину (тригер із setup). Нічого не робить, доки не задано FIREFLIES_API_KEY у Script Properties.
 * Бере лише зустрічі, в назві яких є FIREFLIES_KEYWORD (за замовчуванням «ThinkLab»), і їхні action items.
 * Пише в Inbox. Ні виконавця, ні дедлайн, ні опис не вгадує.
 * Повертає кількість доданих пропозицій (або -1, якщо ключа немає).
 */
function pullFireflies() {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('FIREFLIES_API_KEY');
  if (!key) return -1;
  var keyword = (props.getProperty('FIREFLIES_KEYWORD') || 'ThinkLab').toLowerCase();
  var last = props.getProperty('FIREFLIES_LAST');
  var from = last ? new Date(new Date(last).getTime() - 24 * 3600 * 1000) : new Date(Date.now() - 7 * 24 * 3600 * 1000);
  var transcripts = [];
  try {
    for (var page = 0; page < 10; page++) {
      var batch = fetchFirefliesPage_(key, from, page * 50);
      transcripts = transcripts.concat(batch);
      if (batch.length < 50) break;
    }
  } catch (err) {
    log_('(система)', 'ПОМИЛКА Fireflies', '', '', '', '', String(err)); // FIREFLIES_LAST не просуваємо
    return 0;
  }
  var team = readTeam_();
  var dedupSheet = ensureDedupSheet_();
  var seen = {};
  if (dedupSheet.getLastRow() > 0) {
    dedupSheet.getRange(1, 1, dedupSheet.getLastRow(), 1).getValues().forEach(function (r) { seen[r[0]] = true; });
  }
  var added = 0;
  transcripts.forEach(function (tr) {
    if (String(tr.title || '').toLowerCase().indexOf(keyword) === -1) return;
    Core.parseFirefliesActionItems(tr.summary && tr.summary.action_items).forEach(function (it) {
      var dk = tr.id + '|' + Utilities.base64EncodeWebSafe(
        Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, it.assignee + '|' + it.text));
      if (seen[dk]) return;
      var who = Core.matchTeamMember(it.assignee, team);
      var quote = 'AI-резюме Fireflies (не дослівна цитата)' + (it.assignee ? ' [' + it.assignee + ']' : '') +
        ': «' + it.text + '»' + (it.timestamp ? ' (' + it.timestamp + ')' : '');
      withLock_(function () {
        appendInbox_({
          task: it.text, assignee: who, deadline: '', description: '', expected: '', quote: quote,
          source: 'Fireflies: ' + tr.title + ' (' + (tr.dateString || '') + ') ' + (tr.transcript_url || ''),
          createdBy: 'Fireflies' + (tr.organizer_email ? ' · ' + tr.organizer_email : ''), createdAt: now_()
        });
        dedupSheet.appendRow([dk, now_()]);
      });
      seen[dk] = true;
      added++;
    });
  });
  props.setProperty('FIREFLIES_LAST', new Date().toISOString());
  if (added) log_('(система)', 'Fireflies', '', '', '', added, 'Нових пропозицій: ' + added);
  return added;
}

function ensureDedupSheet_() {
  var sh = ss_().getSheetByName(SHEET.DEDUP) || ss_().insertSheet(SHEET.DEDUP);
  try { sh.hideSheet(); } catch (err) { /* вже прихований */ }
  return sh;
}

/** Пункт меню: відхилити пропозиції Fireflies без виконавця (шум). Лише для власника. */
function rejectUnassignedFireflies() {
  assertOwner_();
  var sh = sheet_(SHEET.INBOX);
  var map = headers_(sh);
  var last = lastRowByCol_(sh, map[I.TASK]);
  var n = 0;
  for (var r = last; r >= 2; r--) { // знизу вгору: рядки видаляються
    var st = String(sh.getRange(r, map[I.STATUS]).getValue());
    var src = String(sh.getRange(r, map[I.SOURCE]).getValue());
    var who = Core.norm(sh.getRange(r, map[I.ASSIGNEE]).getValue());
    if ((st === STATUS.NEW || st === STATUS.INCOMPLETE) && src.indexOf('Fireflies') === 0 && !Core.assigneeIsSet(who)) {
      var rec = readInboxRec_(sh, r, map);
      log_(who_(Session.getActiveUser().getEmail()), 'Відхилено пакетно (Fireflies без виконавця)', '', I.TASK, '',
        rec.task, inboxSummary_(rec));
      removeInboxRow_(sh, r);
      n++;
    }
  }
  SpreadsheetApp.getUi().alert('Відхилено пропозицій: ' + n);
}

// ---------------------------------------------------------------- owner

/** Налаштування, токен, ручний запуск Fireflies та пакетні дії дозволені лише власнику таблиці. */
function assertOwner_() {
  var me = Core.norm(Session.getEffectiveUser().getEmail()).toLowerCase();
  var owner = '';
  try { var o = ss_().getOwner(); owner = o ? Core.norm(o.getEmail()).toLowerCase() : ''; } catch (err) { owner = ''; }
  var props = PropertiesService.getScriptProperties();
  if (!owner) {
    owner = props.getProperty('OWNER_EMAIL') || '';
    if (!owner) { props.setProperty('OWNER_EMAIL', me); owner = me; }
  }
  if (me !== owner) throw new Error('Ця дія лише для власника таблиці (' + owner + ').');
}

function pullFirefliesNow() {
  assertOwner_();
  var n = pullFireflies();
  SpreadsheetApp.getUi().alert(n < 0
    ? 'FIREFLIES_API_KEY не задано (Меню ThinkLab → Задати ключ Fireflies).'
    : 'Додано нових пропозицій у Inbox: ' + n + '. Деталі помилок дивіться в аркуші «Лог».');
}

/** Меню: власник вводить ключ Fireflies у діалозі (ключ не потрапляє в код чи репозиторій). */
function setFirefliesKey() {
  assertOwner_();
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Fireflies API key', 'Вставте ключ (Fireflies → Integrations → Fireflies API):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var key = Core.norm(r.getResponseText());
  if (!key) { ui.alert('Порожнє значення, нічого не змінено.'); return; }
  PropertiesService.getScriptProperties().setProperty('FIREFLIES_API_KEY', key);
  ui.alert('Ключ збережено. Перевірити зараз: меню ThinkLab → Підтягнути Fireflies зараз.');
}
