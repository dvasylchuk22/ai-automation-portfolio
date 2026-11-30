// Запуск: node tests/core.test.js   (без залежностей)
const assert = require('assert');
const Core = require('../apps-script/Core.js');
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

t('parseDeadline: повна дата з днем тижня й часом', () => {
  const p = Core.parseDeadline('пт, 09.10.2026, 23:59');
  assert.deepStrictEqual([p.ok, p.y, p.m, p.d, p.hh, p.mm, p.hasTime], [true, 2026, 10, 9, 23, 59, true]);
});
t('parseDeadline: лише дата', () => {
  const p = Core.parseDeadline('нд, 11.10.2026');
  assert.strictEqual(p.ok, true); assert.strictEqual(p.hasTime, false);
  assert.strictEqual(Core.formatDeadline(p), '11.10.2026');
});
t('parseDeadline: без дати не вигадуємо', () => {
  ['Уточнити', 'нд 23:59', 'пт до 23:59', '', null, undefined].forEach(s =>
    assert.strictEqual(Core.parseDeadline(s).ok, false, String(s)));
});
t('parseDeadline: неіснуюча дата', () => {
  assert.strictEqual(Core.parseDeadline('31.02.2026').ok, false);
  assert.strictEqual(Core.parseDeadline('12.13.2026').ok, false);
  assert.strictEqual(Core.parseDeadline('12.10.2026 25:00').ok, false);
});
t('formatDeadline', () => {
  assert.strictEqual(Core.formatDeadline(Core.parseDeadline('1.2.2027 7:05')), '01.02.2027 07:05');
});
t('assigneeIsSet', () => {
  ['', 'Не визначено', 'уточнити', ' — ', null].forEach(s => assert.strictEqual(Core.assigneeIsSet(s), false));
  assert.strictEqual(Core.assigneeIsSet('Максим'), true);
});
t('missingFields: повний запис', () => {
  assert.deepStrictEqual(Core.missingFields({
    task: 'A', assignee: 'Діма', deadline: '12.10.2026 18:00', description: 'd', expected: 'e', quote: '«q»'
  }), []);
});
t('missingFields: перелічує все, чого бракує', () => {
  const m = Core.missingFields({ task: 'A', assignee: '', deadline: 'Уточнити', description: '', expected: ' ', quote: '' });
  assert.strictEqual(m.length, 4); // «Уточнити» в дедлайні = порожній, а дедлайн необов'язковий
  assert.ok(m[0].startsWith('Відповідальний'));
});
t('missingFields: дедлайн можна не вказувати, але вказаний має бути датою', () => {
  const base = { task: 'A', assignee: 'Діма', description: 'd', expected: 'e', quote: 'q' };
  assert.deepStrictEqual(Core.missingFields(Object.assign({ deadline: '' }, base)), []);
  assert.strictEqual(Core.missingFields(Object.assign({ deadline: 'завтра до 23 59' }, base)).length, 1);
  assert.deepStrictEqual(Core.missingFields(Object.assign({ deadline: '12.10.2026' }, base)), []);
});
t('ID', () => {
  assert.strictEqual(Core.nextId(7), 'TL-0007');
  assert.strictEqual(Core.nextId(12345), 'TL-12345');
  assert.strictEqual(Core.parseIdNumber(' tl-0042 '), 42);
  assert.strictEqual(Core.parseIdNumber('X-1'), 0);
});
t('Fireflies action items: заголовки, маркери, таймкоди', () => {
  const txt = '**Максим**\nЗібрати список ГО (05:12)\n- Написати в чат\n\n**Олег**\nПрограма заходу (1:02:03)';
  assert.deepStrictEqual(Core.parseFirefliesActionItems(txt), [
    { assignee: 'Максим', text: 'Зібрати список ГО', timestamp: '05:12' },
    { assignee: 'Максим', text: 'Написати в чат', timestamp: '' },
    { assignee: 'Олег', text: 'Програма заходу', timestamp: '1:02:03' }
  ]);
});
t('Fireflies action items: без заголовків виконавця немає', () => {
  assert.deepStrictEqual(Core.parseFirefliesActionItems('Зробити X'), [{ assignee: '', text: 'Зробити X', timestamp: '' }]);
  assert.deepStrictEqual(Core.parseFirefliesActionItems(''), []);
  assert.deepStrictEqual(Core.parseFirefliesActionItems(null), []);
});
t('matchTeamMember: лише точний збіг', () => {
  const team = [{ name: 'Діма', aliases: ['Дмитро', 'Dima'] }, { name: 'Максим', aliases: [] }];
  assert.strictEqual(Core.matchTeamMember('дмитро', team), 'Діма');
  assert.strictEqual(Core.matchTeamMember('Maksym Kovalenko', team), '');
  assert.strictEqual(Core.matchTeamMember('', team), '');
});
console.log('\n' + n + ' тестів пройшло');

// ---- додаткові тести (після рев'ю)
t('parseDeadline: рік з 5 цифр не обрізається мовчки', () => {
  assert.strictEqual(Core.parseDeadline('12.10.20265').ok, false);
});
t('missingFields: «Не визначено» у всіх полях = відсутнє', () => {
  const m = Core.missingFields({ task: 'A', assignee: 'Діма', deadline: 'Не визначено', description: 'Не визначено',
    expected: 'уточнити', quote: 'Не визначено' });
  assert.strictEqual(m.length, 3); // дедлайн необов'язковий
});
t('neutralize: формули стають текстом', () => {
  assert.strictEqual(Core.neutralize('=IMPORTDATA("x")'), "'=IMPORTDATA(\"x\")");
  assert.strictEqual(Core.neutralize('+1'), "'+1");
  assert.strictEqual(Core.neutralize('Звичайний текст'), 'Звичайний текст');
  assert.strictEqual(Core.neutralize(true), true);
});
t('text: переноси рядків зберігаються', () => {
  assert.strictEqual(Core.text('  a\n b  '), 'a\n b');
  assert.strictEqual(Core.norm('a\n b'), 'a b');
});
t('safeFileName: шляхи й керуючі символи прибираються', () => {
  assert.strictEqual(Core.safeFileName('../../etc/passwd'), '.._.._etc_passwd'.replace(/^\.+/, ''));
  assert.strictEqual(Core.safeFileName('a:b*c?.docx'), 'a_b_c_.docx');
  assert.strictEqual(Core.safeFileName(''), '');
  assert.strictEqual(Core.safeFileName('x'.repeat(300)).length, 120);
  assert.strictEqual(Core.safeFileName('Агенда день 1.docx'), 'Агенда день 1.docx');
});

t('titleSimilarity/findDuplicate: відмінки, різні теми, виконавець', () => {
  assert.ok(Core.titleSimilarity('Розвідати УСС у Запоріжжі', 'Розвідати УСС в Запоріжжі') >= 0.9);
  assert.strictEqual(Core.titleSimilarity('Написати студентам в Slack', 'Написати контакту Матвія'), 0);
  assert.strictEqual(Core.titleSimilarity('', 'щось'), 0);
  const cands = [{ ref: 'TL-0001', task: 'Підготувати текст розсилки', assignee: 'Ірина' }];
  assert.strictEqual(Core.findDuplicate({ task: 'Підготувати розсилку текст', assignee: 'Ірина' }, cands).ref, 'TL-0001');
  assert.strictEqual(Core.findDuplicate({ task: 'Підготувати текст розсилки', assignee: 'Максим' }, cands), null);
  assert.strictEqual(Core.findDuplicate({ task: 'Підготувати текст розсилки', assignee: '' }, cands).ref, 'TL-0001');
});
console.log(n + ' тестів разом');
