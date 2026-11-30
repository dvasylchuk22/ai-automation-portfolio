import { esc } from './telegram.js';
import { fmtShort, today, daysSince } from './time.js';

export function dueMark(due, t = today()) {
  if (!due) return '';
  if (due < t) return '🔴 ';
  if (due === t) return '🟠 ';
  return '';
}

export function taskCard(t) {
  const meta = [t.sphere, t.diff ? `⚙️ ${t.diff}/5` : ''].filter(Boolean);
  const lines = [`${dueMark(t.due)}<b>${esc(t.title)}</b>`, meta.map(esc).join(' · ')];
  if (t.due) lines.push(`📅 до ${fmtShort(t.due)}`);
  if (t.note) lines.push(`📝 ${esc(t.note)}`);
  if (t.done && t.doneAt) lines.push(`🎉 Зроблено ${fmtShort(t.doneAt)}`);
  else if (!t.done && t.created) lines.push(`🗓 ${daysSince(t.created)} дн. у списку`);
  if (t.url) lines.push(`<a href="${t.url}">Notion ↗</a>`);
  return lines.join('\n');
}

export function taskKb(t) {
  if (t.done) return [[{ text: '↩️ Повернути', callback_data: `u:${t.id}` }, { text: '🗑', callback_data: `x:${t.id}` }]];
  return [
    [{ text: '✔️ Зроблено', callback_data: `d:${t.id}` }, { text: '🗑', callback_data: `x:${t.id}` }],
    [
      { text: '🔁 Сфера', callback_data: `s:${t.id}` },
      { text: '⚙️ Складність', callback_data: `h:${t.id}` },
    ],
  ];
}
