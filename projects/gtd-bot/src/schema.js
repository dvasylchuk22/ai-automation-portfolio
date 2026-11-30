// Єдине місце, де описано структуру баз у Notion.
// Використовується і ботом, і скриптом setup.

export const SPHERES = {
  work: '💼 Робота',
  study: '🎓 Навчання',
  side: '➕ Додатково',
  personal: '🏠 Особисте',
};

// Назви властивостей
export const T = {
  title: 'Задача', sphere: 'Сфера', diff: 'Складність',
  due: 'Дедлайн', done: 'Готово', doneAt: 'Виконано',
  note: 'Нотатки', source: 'Оригінал', created: 'Створено',
};
export const R = {
  title: 'Огляд', week: 'Тиждень', summary: 'Підсумок', reflection: 'Рефлексія',
  tgMsg: 'TG msg', doneCount: 'Зроблено задач', points: 'Очки складності',
};

const COLORS = ['gray', 'blue', 'yellow', 'purple', 'brown', 'green', 'red', 'orange', 'pink', 'default'];
const sel = (obj, colors = COLORS) => ({
  select: { options: Object.values(obj).map((name, i) => ({ name, color: colors[i % colors.length] })) },
});
const sphereSel = () => sel(SPHERES, ['blue', 'orange', 'purple', 'green']);

export function tasksSchema() {
  return {
    [T.title]: { title: {} },
    [T.sphere]: sphereSel(),
    [T.diff]: { number: { format: 'number' } },
    [T.due]: { date: {} },
    [T.done]: { checkbox: {} },
    [T.doneAt]: { date: {} },
    [T.note]: { rich_text: {} },
    [T.source]: { rich_text: {} },
    [T.created]: { created_time: {} },
  };
}

export function reviewsSchema() {
  return {
    [R.title]: { title: {} },
    [R.week]: { date: {} },
    [R.summary]: { rich_text: {} },
    [R.reflection]: { rich_text: {} },
    [R.tgMsg]: { number: { format: 'number' } },
    [R.doneCount]: { number: { format: 'number' } },
    [R.points]: { number: { format: 'number' } },
  };
}
