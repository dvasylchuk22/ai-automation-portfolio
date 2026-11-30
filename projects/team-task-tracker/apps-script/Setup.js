/**
 * Setup.js — одноразове (і безпечно повторюване) налаштування таблиці. Лише для власника.
 * Нічого не видаляє з даних команди. Існуючі колонки A–G не змінюються.
 * Прибирає лише власні службові речі: старі форми, їхні тригери й аркуші відповідей.
 *
 * Запуск: меню ThinkLab → Налаштувати (або функція setup у редакторі Apps Script).
 */

// Імена команди зі слів замовника. Псевдоніми (як Fireflies може назвати людину) НЕ вгадуємо: їх вносить адмін.
var DEFAULT_TEAM = [['Діма', ''], ['Марта', ''], ['Тарас', ''], ['Максим', ''], ['Олег', ''], ['Ірина', '']];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('ThinkLab')
    .addItem('Налаштувати (власник; безпечно повторювати)', 'setup')
    .addItem('Створити API-токен для ШІ (власник)', 'createApiToken')
    .addItem('Задати ключ Fireflies (власник)', 'setFirefliesKey')
    .addItem('Підтягнути Fireflies зараз (власник)', 'pullFirefliesNow')
    .addItem('Відхилити пропозиції Fireflies без виконавця (власник)', 'rejectUnassignedFireflies')
    .addItem('Дозволити доступ до Drive (власник, один раз)', 'authorizeDrive')
    .addToUi();
}

function setup() {
  assertOwner_();
  var ss = ss_();
  var warnings = [];
  try { ss.setSpreadsheetTimeZone(TZ); } catch (err) { warnings.push('Часову зону таблиці не змінено: ' + err); }

  var tasks = ensureTasksSheet_(ss);
  ensureHeaders_(tasks, TASK_HEADERS);
  var inbox = ensureSheet_(ss, SHEET.INBOX);
  ensureHeaders_(inbox, INBOX_HEADERS);
  var log = ensureSheet_(ss, SHEET.LOG);
  ensureHeaders_(log, LOG_HEADERS);
  var team = ensureSheet_(ss, SHEET.TEAM);
  if (team.getLastRow() < 1) {
    team.getRange(1, 1, 1, TEAM_HEADERS.length).setValues([TEAM_HEADERS]);
    team.getRange(2, 1, DEFAULT_TEAM.length, TEAM_HEADERS.length).setValues(DEFAULT_TEAM);
  }
  var kb = ensureSheet_(ss, SHEET.KB);
  ensureHeaders_(kb, KB_HEADERS);
  var archive = ensureSheet_(ss, SHEET.ARCHIVE);
  ensureHeaders_(archive, ARCHIVE_HEADERS);
  ensureApprovalSheet_(ss, warnings);
  var cfg = ensureSheet_(ss, SHEET.CFG);
  var dedup = ensureDedupSheet_();

  styleHeaders_([tasks, inbox, log, team, kb, archive]);
  inbox.setFrozenRows(1);
  log.setFrozenRows(1);
  kb.setFrozenRows(1);
  archive.setFrozenRows(1);
  inbox.getRange(2, headers_(inbox)[I.DEADLINE], inbox.getMaxRows() - 1, 1).setNumberFormat('@');

  assignLegacyIds_(tasks);
  try { purgeRejectedInbox_(); } catch (err) { warnings.push('Прибирання відхилених: ' + err); }
  ensureInboxCheckboxes_(inbox);
  protectApprovalColumns_(inbox);
  removeLegacyForms_(ss, warnings);
  var moved = archiveLegacyDone_(tasks);
  ensureTriggers_(ss);
  writeConfig_(cfg);

  // Службові аркуші редагує лише власник (інакше журнал можна підробити).
  [log, team, cfg, dedup].forEach(protectOwnerOnly_);

  var msg = 'Готово.\n\n1) Меню ThinkLab → «Створити API-токен для ШІ» (після розгортання веб-додатка).\n' +
    '2) Меню ThinkLab → «Задати ключ Fireflies».\n' +
    '3) Меню ThinkLab → «Дозволити доступ до Drive» (для файлів).\n' +
    'Виконані задачі перенесено в «Архів»: ' + moved + '.';
  if (warnings.length) msg += '\n\nУВАГА:\n- ' + warnings.join('\n- ');
  SpreadsheetApp.getUi().alert(msg);
}

// ---------------------------------------------------------------- sheets

function ensureSheet_(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

/** Аркуш задач: якщо є «Задачі» — він. Інакше перейменовуємо аркуш із заголовком «Задача» в A1 (було «Untitled»). */
function ensureTasksSheet_(ss) {
  var existing = ss.getSheetByName(SHEET.TASKS);
  if (existing) return existing;
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (Core.norm(sheets[i].getRange(1, 1).getValue()) === T.TASK) {
      sheets[i].setName(SHEET.TASKS);
      return sheets[i];
    }
  }
  throw new Error('Не знайдено аркуш із задачами: в A1 має бути заголовок «Задача» (або аркуш «Задачі»). Нічого не змінено.');
}

/** Додає відсутні заголовки справа, не чіпаючи наявні (порядок A–G зберігається). */
function ensureHeaders_(sh, wanted) {
  var map = headers_(sh);
  if (Object.keys(map).length === 0) {
    if (sh.getMaxColumns() < wanted.length) sh.insertColumnsAfter(sh.getMaxColumns(), wanted.length - sh.getMaxColumns());
    sh.getRange(1, 1, 1, wanted.length).setValues([wanted]);
    return;
  }
  var missing = wanted.filter(function (h) { return !map[h]; });
  if (!missing.length) return;
  var next = lastHeaderCol_(sh) + 1;
  var needCols = next + missing.length - 1;
  if (sh.getMaxColumns() < needCols) sh.insertColumnsAfter(sh.getMaxColumns(), needCols - sh.getMaxColumns());
  missing.forEach(function (h) {
    sh.getRange(1, next).setValue(h);
    next++;
  });
}

function lastHeaderCol_(sh) {
  var vals = sh.getRange(1, 1, 1, Math.max(sh.getMaxColumns(), 1)).getValues()[0];
  for (var i = vals.length - 1; i >= 0; i--) if (Core.norm(vals[i]) !== '') return i + 1;
  return 0;
}

function styleHeaders_(sheets) {
  sheets.forEach(function (sh) {
    var n = lastHeaderCol_(sh);
    if (n > 0) sh.getRange(1, 1, 1, n).setFontWeight('bold');
  });
}

/** Для рядків без ID (історичні задачі) ставимо ID і чесно позначаємо джерело: нічого не вигадуємо. */
function assignLegacyIds_(tasks) {
  var map = headers_(tasks);
  var last = lastRowByCol_(tasks, map[T.TASK]);
  if (last < 2) return;
  withLock_(function () {
    for (var r = 2; r <= last; r++) {
      var idCell = tasks.getRange(r, map[T.ID]);
      if (Core.norm(idCell.getValue()) !== '') continue;
      idCell.setValue(nextTaskId_());
      if (!Core.norm(tasks.getRange(r, map[T.SOURCE]).getValue())) {
        tasks.getRange(r, map[T.SOURCE]).setValue('Початкова таблиця (до автоматизації)');
      }
      var dl = Core.parseDeadline(dlText_(tasks.getRange(r, map[T.DEADLINE]).getValue()));
      if (dl.ok) {
        tasks.getRange(r, map[T.DEADLINE_DATE])
          .setValue(new Date(dl.y, dl.m - 1, dl.d, dl.hh, dl.mm)).setNumberFormat('dd.MM.yyyy HH:mm');
      }
      // Хто поставив / Коли поставлено / Цитата — НЕ заповнюємо: ці дані невідомі.
    }
  });
}

/** Задачі, що вже позначені «Виконано», переносимо в «Архів» (знизу вгору, щоб не збивати номери рядків). */
function archiveLegacyDone_(tasks) {
  var map = headers_(tasks);
  var last = lastRowByCol_(tasks, map[T.TASK]);
  var moved = 0;
  withLock_(function () {
    for (var r = last; r >= 2; r--) {
      if (Core.norm(tasks.getRange(r, map[T.TASK]).getValue()) === '') continue;
      if (!Core.isTrue(tasks.getRange(r, map[T.DONE]).getValue())) continue;
      var id = String(tasks.getRange(r, map[T.ID]).getValue());
      archiveRow_(tasks, r, 'Налаштування (міграція)');
      log_('Налаштування', 'Задачу перенесено в архів', id, T.DONE, '', '', 'Була виконана до запуску архіву');
      moved++;
    }
  });
  return moved;
}

function ensureInboxCheckboxes_(inbox) {
  var map = headers_(inbox);
  inbox.getRange(2, map[I.APPROVE], inbox.getMaxRows() - 1, 2).insertCheckboxes();
  // «Об'єднати»: прапорець лише в рядках, де знайдено можливий дубль (інші лишаються порожніми).
  if (map[I.MERGE] && map[I.DUP]) {
    var last = lastRowByCol_(inbox, map[I.TASK]);
    for (var r = 2; r <= last; r++) {
      if (Core.norm(inbox.getRange(r, map[I.DUP]).getValue()) !== '') {
        inbox.getRange(r, map[I.MERGE]).insertCheckboxes();
        inbox.getRange(r, map[I.DUP]).setBackground('#FCE5CD').setWrap(true);
      }
    }
  }
}

function protectOwnerOnly_(sh) {
  try {
    sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (p) {
      if (p.getDescription() === 'ThinkLab: службовий') p.remove();
    });
    var p2 = sh.protect().setDescription('ThinkLab: службовий');
    var me = Session.getEffectiveUser().getEmail();
    p2.addEditor(me);
    var others = p2.getEditors().filter(function (u) { return u.getEmail() !== me; });
    if (others.length) p2.removeEditors(others);
    if (p2.canDomainEdit()) p2.setDomainEdit(false);
  } catch (err) {
    console.error('protectOwnerOnly_ ' + sh.getName() + ': ' + err);
  }
}

/** Колонки «Підтверджено/Відхилено» (весь стовпчик до кінця сітки): лише власник таблиці. */
function protectApprovalColumns_(inbox) {
  var map = headers_(inbox);
  inbox.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function (p) {
    if (p.getDescription() === 'ThinkLab: підтвердження') p.remove();
  });
  var ranges = [inbox.getRange(2, map[I.APPROVE], inbox.getMaxRows() - 1, 2)];
  if (map[I.MERGE]) ranges.push(inbox.getRange(2, map[I.MERGE], inbox.getMaxRows() - 1, 1));
  var me = Session.getEffectiveUser().getEmail();
  ranges.forEach(function (range) {
    var p = range.protect().setDescription('ThinkLab: підтвердження');
    try { p.addEditor(me); } catch (err) { console.error('addEditor: ' + err); }
    var others = p.getEditors().filter(function (u) { return u.getEmail() !== me; });
    try { if (others.length) p.removeEditors(others); } catch (err2) { console.error('removeEditors: ' + err2); }
    try { if (p.canDomainEdit()) p.setDomainEdit(false); } catch (err3) { console.error('setDomainEdit: ' + err3); }
  });
}

// ---------------------------------------------------------------- прибирання форм

/**
 * Форм у системі більше немає: прибираємо те, що створив наш же setup раніше.
 * Видаляються лише: тригери onTaskFormSubmit/onDoneFormSubmit, форми з Script Properties
 * (у кошик Drive, відновлюються) та аркуші відповідей, у шапці яких наші унікальні заголовки.
 */
function removeLegacyForms_(ss, warnings) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var h = t.getHandlerFunction();
    if (h === 'onTaskFormSubmit' || h === 'onDoneFormSubmit') ScriptApp.deleteTrigger(t);
  });
  var props = PropertiesService.getScriptProperties();
  ['FORM1_ID', 'FORM2_ID'].forEach(function (key) {
    var id = props.getProperty(key);
    if (!id) return;
    try {
      try { FormApp.openById(id).removeDestination(); } catch (e1) { /* вже відключено */ }
      DriveApp.getFileById(id).setTrashed(true);
    } catch (err) {
      warnings.push('Форму ' + key + ' не вдалося прибрати автоматично: ' + err);
    }
    props.deleteProperty(key);
  });
  var signatures = ['Що саме було сказано (цитата)', 'ID задачі (TL-0001)'];
  ss.getSheets().forEach(function (sh) {
    if (!/^(Form Responses|Відповіді)/i.test(sh.getName())) return;
    var lc = sh.getLastColumn();
    var hdr = lc ? sh.getRange(1, 1, 1, lc).getValues()[0].map(function (v) { return Core.norm(v); }) : [];
    var ours = signatures.some(function (s) { return hdr.indexOf(s) !== -1; });
    if (!ours) return;
    try { ss.deleteSheet(sh); } catch (err2) { warnings.push('Аркуш «' + sh.getName() + '» не видалено: ' + err2); }
  });
}

// Адреса веб-додатка (не секрет; секрет — токен). ScriptApp.getService().getUrl() повертає іншу адресу,
// тому беремо Script Property API_URL, а за її відсутності цю константу.
var API_URL_DEFAULT = 'https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec';

function apiUrl_() {
  return PropertiesService.getScriptProperties().getProperty('API_URL') || API_URL_DEFAULT;
}

function writeConfig_(cfg) {
  var rows = [['Параметр', 'Значення'],
    ['API для ШІ (адреса)', apiUrl_() || '(розгорніть як веб-додаток: Ввести в дію → Нове розгортання)'],
    ['API для ШІ (токен)', 'У Script properties: API_TOKEN. Створити/оновити: меню ThinkLab → Створити API-токен для ШІ'],
    ['Fireflies', 'Меню ThinkLab → Задати ключ Fireflies (+ FIREFLIES_KEYWORD у Script properties, за замовчуванням ThinkLab)'],
    ['Файли', 'Drive: «ThinkLab — файли» (Результати / База знань). Поділіться папкою з командою.'],
    ['Архів', 'Виконані задачі автоматично переходять в аркуш «Архів»; галочка «Повернути» повертає назад.'],
    ['На затвердження', 'Аркуш для керівника: дизайн, концепції, розсилки, програми. Колонка «Рішення» (Очікує / Затверджено / Потрібні правки).']];
  cfg.clear();
  cfg.getRange(1, 1, rows.length, 2).setValues(rows);
  cfg.getRange(1, 1, 1, 2).setFontWeight('bold');
  cfg.autoResizeColumns(1, 2);
}

// ---------------------------------------------------------------- «На затвердження»

// Початкові позиції (зі слів замовника). Посилання на матеріали не вигадуємо: поле лишається порожнім.
var APPROVAL_SEED = [
  ['Дизайн', 'ТЗ на айдентику', 'Логотипи ThinkLab і KSE завжди разом; спільна айдентика для всіх локацій; один key visual.'],
  ['Дизайн', 'Блокнот із брендованою обкладинкою', 'Блокнот із брендованою обкладинкою з логотипами ThinkLab і KSE.'],
  ['Дизайн', 'Ручка', 'Ручка з логотипами ThinkLab і KSE.'],
  ['Дизайн', 'Бейдж на шнурку', 'Бейдж на шнурку, трохи більший за минулий, з вільним місцем для імені.'],
  ['Дизайн', 'Банери: роллапи та мобільна фотозона', 'Роллапи (як минулого разу) та мобільна фотозона (запропонувати варіанти).'],
  ['Дизайн', 'Силіконові браслети', 'Силіконові браслети з логотипами ThinkLab і KSE (додатково).'],
  ['Розсилка', 'Розсилка до ГО, студрад, УСС/УАС: дозвіл і текст',
    'Дозвіл на розсилку повідомлень до ГО, студрад, УСС/УАС (власники: Ірина і Максим) і текст розсилки.'],
  ['Програма', 'План дня заходу в Запоріжжі', 'План дня заходу в Запоріжжі (після розмови зі студентами).']
];

/** Створює (або доналаштовує) аркуш «На затвердження». Безпечно повторювати: наявні дані не чіпає. */
function ensureApprovalSheet_(ss, warnings) {
  var H = APPROVAL.H;
  var headers = approvalHeaderList_();
  var first = APPROVAL.HEADER_ROW + 1;
  var rows = 996; // рядки 5..1000
  var sh = ss.getSheetByName(SHEET.APPROVAL);
  var isNew = !sh;
  if (!sh) sh = ss.insertSheet(SHEET.APPROVAL);
  if (sh.getMaxRows() < first + rows - 1) sh.insertRowsAfter(sh.getMaxRows(), first + rows - 1 - sh.getMaxRows());
  if (sh.getMaxColumns() < headers.length) sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());

  // Заголовок і підсумок (формули рахують «наживо»)
  sh.getRange(1, 1).setValue('На затвердження: керівник').setFontWeight('bold').setFontSize(14);
  sh.getRange(2, 1).setValue('Підсумок:').setFontWeight('bold');
  var colors = ['#FFF2CC', '#D9EAD3', '#F4CCCC'];
  for (var i = 0; i < 3; i++) {
    sh.getRange(2, 2 + i).setBackground(colors[i]).setFontWeight('bold').setHorizontalAlignment('left');
  }

  // Шапка
  sh.getRange(APPROVAL.HEADER_ROW, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground('#E8EAED').setWrap(true).setVerticalAlignment('middle');
  sh.setFrozenRows(APPROVAL.HEADER_ROW);

  // Ширина колонок і перенос тексту
  var widths = [90, 300, 130, 420, 260, 130, 120, 150, 320, 140, 150];
  widths.forEach(function (w, idx) { sh.setColumnWidth(idx + 1, w); });
  sh.getRange(first, 1, rows, headers.length).setWrap(true).setVerticalAlignment('top');
  sh.getRange(first, 7, rows, 1).setNumberFormat('dd.MM.yyyy');
  sh.getRange(first, 10, rows, 1).setNumberFormat('dd.MM.yyyy HH:mm');

  // Випадаючі списки
  sh.getRange(first, 3, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(APPROVAL.CATEGORIES, true).setAllowInvalid(false).build());
  sh.getRange(first, 8, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(APPROVAL.DECISIONS, true).setAllowInvalid(false).build());

  // Кольори статусів
  var decisionRange = sh.getRange(first, 8, rows, 1);
  sh.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('Очікує').setBackground('#FFF2CC').setRanges([decisionRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('Затверджено').setBackground('#D9EAD3').setRanges([decisionRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('Потрібні правки').setBackground('#F4CCCC').setRanges([decisionRange]).build()
  ]);

  // Початкові позиції лише в новий порожній аркуш
  var existing = sh.getRange(first, 1, 1, 2).getValues()[0];
  var hasItems = Core.norm(existing[0]) !== '' || Core.norm(existing[1]) !== '';
  if (!hasItems) {
    var submitted = new Date(2026, 9, 11);
    var values = APPROVAL_SEED.map(function (it, idx) {
      return [Core.nextApprovalId(idx + 1), it[1], it[0], it[2], '', 'Діма', submitted, 'Очікує', '', '', ''];
    });
    sh.getRange(first, 1, values.length, headers.length).setValues(values);
  }
  updateApprovalSummary_(sh);
  if (isNew) {
    try { ss.setActiveSheet(sh); ss.moveActiveSheet(2); } catch (err) { /* порядок не критичний */ }
  }
}

// ---------------------------------------------------------------- triggers

function ensureTriggers_(ss) {
  var existing = ScriptApp.getProjectTriggers();
  function has(handler) {
    return existing.some(function (t) { return t.getHandlerFunction() === handler; });
  }
  if (!has('handleEdit')) ScriptApp.newTrigger('handleEdit').forSpreadsheet(ss).onEdit().create();
  if (!has('pullFireflies')) ScriptApp.newTrigger('pullFireflies').timeBased().everyHours(1).create();
  if (!has('sweepInbox')) ScriptApp.newTrigger('sweepInbox').timeBased().everyMinutes(5).create();
}
