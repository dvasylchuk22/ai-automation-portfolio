/**
 * Core.js — чиста логіка без викликів Apps Script.
 * Працює і в Apps Script, і в Node (тести: tests/core.test.js).
 * Нічого тут не "вгадує": якщо даних не вистачає, повертається порожнє значення або список того, чого бракує.
 */
var Core = (function () {
  var UNSET = ['', 'не визначено', 'уточнити', '-', '—', '?'];

  function pad_(n, w) {
    var s = String(n);
    while (s.length < w) s = '0' + s;
    return s;
  }

  /** Для коротких службових значень (імена, ID, заголовки): схлопує пробіли. */
  function norm_(s) {
    return String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim();
  }

  /** Для вільного тексту (опис, результат, цитата): лише обрізає краї, переноси рядків зберігає. */
  function text_(s) {
    return String(s === null || s === undefined ? '' : s).trim();
  }

  function isTrue_(v) {
    return v === true || String(v).toUpperCase() === 'TRUE';
  }

  function isUnsetText_(v) {
    return UNSET.indexOf(norm_(v).toLowerCase()) !== -1;
  }

  /**
   * Розбирає дедлайн лише якщо в тексті є повна дата ДД.ММ.РРРР (час необов'язковий).
   * "пт, 09.10.2026, 23:59" -> ok; "нд 23:59", "Уточнити", "Не визначено" -> ok:false (дату не вигадуємо).
   */
  function parseDeadline(text) {
    var t = norm_(text);
    var out = { ok: false, y: 0, m: 0, d: 0, hh: 0, mm: 0, hasTime: false };
    var m = /(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)(?:\D+(\d{1,2}):(\d{2}))?/.exec(t);
    if (!m) return out;
    var d = +m[1], mo = +m[2], y = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return out;
    var probe = new Date(Date.UTC(y, mo - 1, d));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return out;
    out.y = y; out.m = mo; out.d = d;
    if (m[4] !== undefined) {
      var hh = +m[4], mm = +m[5];
      if (hh > 23 || mm > 59) return out;
      out.hh = hh; out.mm = mm; out.hasTime = true;
    }
    out.ok = true;
    return out;
  }

  function formatDeadline(p) {
    if (!p || !p.ok) return '';
    var s = pad_(p.d, 2) + '.' + pad_(p.m, 2) + '.' + p.y;
    if (p.hasTime) s += ' ' + pad_(p.hh, 2) + ':' + pad_(p.mm, 2);
    return s;
  }

  function assigneeIsSet(name) {
    return !isUnsetText_(name);
  }

  /**
   * Чого не вистачає в записі Inbox, щоб його можна було підтвердити.
   * rec: {task, assignee, deadline, description, expected, quote}
   * «Не визначено» / «Уточнити» вважаються відсутнім значенням у всіх полях.
   */
  function missingFields(rec) {
    var miss = [];
    if (isUnsetText_(rec.task)) miss.push('Задача');
    if (!assigneeIsSet(rec.assignee)) miss.push('Відповідальний');
    if (!isUnsetText_(rec.deadline) && !parseDeadline(rec.deadline).ok) miss.push('Дедлайн (дата ДД.ММ.РРРР або залиште порожнім)');
    if (isUnsetText_(rec.description)) miss.push('Опис');
    if (isUnsetText_(rec.expected)) miss.push('Очікуваний результат');
    if (isUnsetText_(rec.quote)) miss.push('Цитата-доказ');
    return miss;
  }

  function nextId(n) {
    return 'TL-' + pad_(n, 4);
  }

  function parseIdNumber(id) {
    var m = /^TL-(\d{1,6})$/.exec(norm_(id).toUpperCase());
    return m ? +m[1] : 0;
  }

  /**
   * Розбір поля summary.action_items з Fireflies.
   * Очікуваний формат: блоки "**Ім'я**" і під ними рядки задач, у кінці можливий таймкод "(12:30)".
   * Якщо заголовків немає, assignee порожній. Нічого не додається від себе.
   */
  function parseFirefliesActionItems(src) {
    var items = [];
    var assignee = '';
    String(src || '').split(/\r?\n/).forEach(function (raw) {
      var line = norm_(raw);
      if (!line) return;
      var h = /^\*\*(.+?)\*\*:?$/.exec(line);
      if (h) { assignee = norm_(h[1]); return; }
      line = line.replace(/^[-•*]\s*/, '');
      var ts = '';
      var t = /\s*\((\d{1,2}:\d{2}(?::\d{2})?)\)\s*$/.exec(line);
      if (t) { ts = t[1]; line = line.slice(0, t.index); }
      line = norm_(line);
      if (line) items.push({ assignee: assignee, text: line, timestamp: ts });
    });
    return items;
  }

  /**
   * team: [{name, aliases: ['Дмитро','Dima']}]. Повертає ім'я з команди або '' (не вгадуємо).
   * Збіг лише точний (без урахування регістру) за іменем чи псевдонімом.
   */
  function matchTeamMember(name, team) {
    var n = norm_(name).toLowerCase();
    if (!n) return '';
    for (var i = 0; i < team.length; i++) {
      var cand = [team[i].name].concat(team[i].aliases || []);
      for (var j = 0; j < cand.length; j++) {
        if (norm_(cand[j]).toLowerCase() === n) return team[i].name;
      }
    }
    return '';
  }

  /** ID аркуша «На затвердження»: ZT-0001. */
  function nextApprovalId(n) {
    return 'ZT-' + pad_(n, 4);
  }

  function parseApprovalIdNumber(id) {
    var m = /^ZT-(\d{1,6})$/.exec(norm_(id).toUpperCase());
    return m ? +m[1] : 0;
  }

  var DUP_STOP = { для: 1, про: 1, що: 1, який: 1, яка: 1, яку: 1, щоб: 1, або: 1, між: 1, при: 1, над: 1, під: 1,
    від: 1, після: 1, треба: 1, потрібно: 1, також: 1, його: 1, її: 1, їх: 1, нам: 1, вже: 1, ще: 1 };

  /** Ознаки назви: слова від 3 літер без стоп-слів, обрізані до 5 знаків (щоб відмінки збігались). */
  function dupTokens(text) {
    var words = norm_(text).toLowerCase().replace(/[^a-zа-яіїєґ0-9]+/g, ' ').split(' ');
    var set = {};
    words.forEach(function (w) {
      if (w.length < 3 || DUP_STOP[w]) return;
      set[w.slice(0, 5)] = true;
    });
    return Object.keys(set);
  }

  /** Схожість назв 0..1 (Жаккар за ознаками); потрібно щонайменше 2 спільні ознаки. */
  function titleSimilarity(a, b) {
    var ta = dupTokens(a), tb = dupTokens(b);
    if (!ta.length || !tb.length) return 0;
    var common = ta.filter(function (x) { return tb.indexOf(x) !== -1; }).length;
    var small = Math.min(ta.length, tb.length);
    if (common < 2 && !(small === 1 && common === 1 && ta.length === tb.length)) return 0;
    return common / (ta.length + tb.length - common);
  }

  /**
   * Шукає найсхожіший запис. candidates: [{ref, task, assignee}]. Виконавці мають збігатись
   * (або хтось із двох не визначений). Повертає {ref, task, score} або null.
   */
  function findDuplicate(rec, candidates, threshold) {
    var min = threshold === undefined ? 0.6 : threshold;
    var best = null;
    (candidates || []).forEach(function (c) {
      var sa = assigneeIsSet(rec.assignee), sb = assigneeIsSet(c.assignee);
      if (sa && sb && norm_(rec.assignee).toLowerCase() !== norm_(c.assignee).toLowerCase()) return;
      var score = titleSimilarity(rec.task, c.task);
      if (score >= min && (!best || score > best.score)) best = { ref: c.ref, task: c.task, score: score };
    });
    return best;
  }

  /** Безпечне ім'я файлу: без шляхів і керуючих символів, до 120 знаків. Порожньо, якщо нічого не лишилось. */
  function safeFileName(name) {
    var s = String(name === null || name === undefined ? '' : name)
      .replace(/[\\/\u0000-\u001f:*?"<>|]+/g, '_').replace(/^\.+/, '').trim();
    return s.slice(0, 120);
  }

  /** Захист від ін'єкції формул: рядок, що починається з = + - @, стає текстом. */
  function neutralize(v) {
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(v)) return "'" + v;
    return v;
  }

  return {
    parseDeadline: parseDeadline,
    formatDeadline: formatDeadline,
    assigneeIsSet: assigneeIsSet,
    isUnsetText: isUnsetText_,
    missingFields: missingFields,
    nextId: nextId,
    parseIdNumber: parseIdNumber,
    parseFirefliesActionItems: parseFirefliesActionItems,
    matchTeamMember: matchTeamMember,
    neutralize: neutralize,
    safeFileName: safeFileName,
    nextApprovalId: nextApprovalId,
    parseApprovalIdNumber: parseApprovalIdNumber,
    titleSimilarity: titleSimilarity,
    findDuplicate: findDuplicate,
    isTrue: isTrue_,
    norm: norm_,
    text: text_
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Core;
