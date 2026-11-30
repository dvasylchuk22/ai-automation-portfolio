import { queryAll, toTask } from './notion.js';
import { SPHERES } from './schema.js';
import { today } from './time.js';

export async function dashboardData(env) {
  const tasks = (await queryAll(env, env.TASKS_DB, null, null, 5000)).map(toTask);
  return {
    today: today(),
    labels: { SPHERES },
    tasks: tasks.map((t) => ({
      id: t.id, t: t.title, sp: t.sphere, d: t.diff, due: t.due,
      dn: t.done, doneAt: t.doneAt, c: t.created, u: t.url,
    })),
  };
}

export function dashboardHtml() {
  return `<!doctype html>
<html lang="uk"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GTD Dashboard</title>
<style>
:root{--bg:#f6f5f2;--card:#fff;--ink:#1d1d1f;--mute:#6e6e73;--line:#e6e4df;--work:#3b6fd8;--study:#c9862c;--side:#8a5cd6;--personal:#2f9e6e;--none:#a1a1a6;--bad:#d64545;--warn:#e08a1e}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--card:#1e1e21;--ink:#f2f2f4;--mute:#9a9aa0;--line:#2e2e33;--work:#6b95ee;--study:#dba24f;--side:#a784e6;--personal:#4cbf8c;--none:#6e6e73}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:1180px;margin:0 auto;padding:20px 16px 60px}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-bottom:18px}
h1{font-size:22px;margin:0}h2{font-size:15px;margin:0 0 12px;font-weight:650}
.mute{color:var(--mute);font-size:13px}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer}
.chip.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.grid{display:grid;gap:14px;grid-template-columns:repeat(12,1fr)}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;min-width:0}
.c12{grid-column:span 12}.c8{grid-column:span 8}.c6{grid-column:span 6}.c4{grid-column:span 4}
@media(max-width:860px){.c8,.c6,.c4{grid-column:span 12}}
@media(max-width:600px){.bcol:nth-child(even) .bl{visibility:hidden}.bars{gap:3px}}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px}
.kpi b{display:block;font-size:26px;font-variant-numeric:tabular-nums}
.kpi span{font-size:12.5px;color:var(--mute)}
.kpi.bad b{color:var(--bad)}.kpi.warn b{color:var(--warn)}
.bars{display:flex;align-items:flex-end;gap:6px;height:170px;padding-top:6px}
.bcol{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0}
.stack{width:100%;max-width:38px;display:flex;flex-direction:column-reverse;border-radius:5px;overflow:hidden;background:var(--line)}
.stack div{width:100%}
.bl{font-size:11px;color:var(--mute);white-space:nowrap}
.bv{font-size:11.5px;font-variant-numeric:tabular-nums}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--mute);margin-top:10px}
.dot{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:5px;vertical-align:0}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th,td{text-align:left;padding:7px 6px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:600;color:var(--mute);font-size:12px}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.heat td{text-align:center;font-variant-numeric:tabular-nums;border:2px solid var(--card);border-radius:6px}
a{color:inherit}
.hbar{display:grid;grid-template-columns:140px 1fr 44px;gap:8px;align-items:center;margin:7px 0;font-size:13.5px}
.track{height:12px;background:var(--line);border-radius:6px;overflow:hidden;display:flex}
ul.plain{list-style:none;margin:0;padding:0}ul.plain li{padding:6px 0;border-bottom:1px solid var(--line);font-size:13.5px}
.tag{font-size:11.5px;padding:1px 7px;border-radius:999px;border:1px solid var(--line);color:var(--mute);white-space:nowrap}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden;margin-left:8px}
.seg button{background:none;border:0;padding:3px 10px;font-size:12px;color:var(--mute);cursor:pointer}.seg button.on{background:var(--ink);color:var(--bg)}
#err{display:none;padding:40px;text-align:center}
</style></head><body><div class="wrap">
<header><div><h1>🧭 GTD Dashboard</h1><div class="mute" id="upd">Завантаження…</div></div><div class="chips" id="chips"></div></header>
<div id="err" class="card"></div>
<div id="app" class="grid" style="display:none"></div>
</div>
<script>
const key = new URLSearchParams(location.hash.slice(1)).get('k');
let D, F = 'all';
const $ = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstChild; };
const e = (s) => (s ?? '').toString().replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const monday = (d) => { const x = new Date(d + 'T12:00:00Z'); const w = (x.getUTCDay() + 6) % 7; return addDays(d, -w); };
const short = (d) => d ? d.slice(8,10) + '.' + d.slice(5,7) : '';

async function load() {
  if (!key) return fail('Відкрий дашборд через команду /dashboard у боті.');
  const r = await fetch('/api/data', { headers: { 'x-key': key } });
  if (!r.ok) return fail(r.status === 401 ? 'Невірний ключ доступу. Візьми свіже посилання з /dashboard.' : 'Помилка ' + r.status);
  D = await r.json();
  const S = D.labels.SPHERES;
  D.sph = [ [S.work,'var(--work)'], [S.study,'var(--study)'], [S.side,'var(--side)'], [S.personal,'var(--personal)'] ];
  document.getElementById('upd').textContent = 'Оновлено: ' + new Date().toLocaleString('uk-UA') + ' · дані з Notion';
  const chips = document.getElementById('chips');
  [['all','Усе'], ...D.sph.map(([s]) => [s, s])].forEach(([v, l]) => {
    const b = $('<button class="chip">' + e(l) + '</button>');
    b.onclick = () => { F = v; render(); };
    b.dataset.v = v; chips.appendChild(b);
  });
  render();
}
function fail(m){ const x=document.getElementById('err'); x.style.display='block'; x.innerHTML=e(m); document.getElementById('upd').textContent=''; }
const colorOf = (s) => (D.sph.find(x => x[0] === s) || [null, 'var(--none)'])[1];

let heatMode = 'open';
function render() {
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.v === F));
  const t0 = D.today, from7 = addDays(t0, -6), from14 = addDays(t0, -13), from30 = addDays(t0, -29);
  const fil = (x) => F === 'all' || x.sp === F;
  const T = D.tasks.filter(fil);
  const done = T.filter(x => x.dn && x.doneAt);
  const d7 = done.filter(x => x.doneAt >= from7), dPrev = done.filter(x => x.doneAt >= from14 && x.doneAt < from7);
  const pts = (a) => a.reduce((s, x) => s + (x.d || 1), 0);
  const openAll = T.filter(x => !x.dn);
  const overdue = openAll.filter(x => x.due && x.due < t0);
  const arrow = (a, b) => a > b ? '↑' : a < b ? '↓' : '→';
  const app = document.getElementById('app'); app.innerHTML = ''; app.style.display = 'grid';

  // KPI
  const k = (v, l, cls='') => '<div class="kpi ' + cls + '"><b>' + v + '</b><span>' + l + '</span></div>';
  app.appendChild($('<div class="c12"><div class="kpis">' +
    k(d7.length + ' <small class="mute">' + arrow(d7.length, dPrev.length) + '</small>', 'зроблено за 7 днів (було ' + dPrev.length + ')') +
    k(pts(d7), 'очки складності за 7 днів') +
    k(openAll.length, 'відкритих задач') +
    k(overdue.length, 'прострочено', overdue.length ? 'bad' : '') +
  '</div></div>'));

  // Weekly bars
  const weeks = []; let m = monday(t0);
  for (let i = 11; i >= 0; i--) weeks.push(addDays(m, -7 * i));
  const wk = weeks.map(w => { const end = addDays(w, 6); const items = done.filter(x => x.doneAt >= w && x.doneAt <= end); return { w, items }; });
  const max = Math.max(1, ...wk.map(x => x.items.length));
  const cols = wk.map(({ w, items }) => {
    const segs = D.sph.map(([s, c]) => { const n = items.filter(x => x.sp === s).length; return n ? '<div title="' + e(s) + ': ' + n + '" style="height:' + (n / max * 140) + 'px;background:' + c + '"></div>' : ''; }).join('');
    const other = items.filter(x => !D.sph.some(([s]) => s === x.sp)).length;
    return '<div class="bcol"><span class="bv">' + (items.length || '') + '</span><div class="stack" title="' + items.length + ' задач · ' + pts(items) + ' очок">' + segs + (other ? '<div style="height:' + (other / max * 140) + 'px;background:var(--none)"></div>' : '') + '</div><span class="bl">' + short(w) + '</span></div>';
  }).join('');
  const legend = '<div class="legend">' + D.sph.map(([s, c]) => '<span><i class="dot" style="background:' + c + '"></i>' + e(s) + '</span>').join('') + '</div>';
  app.appendChild($('<div class="card c8"><h2>Виконано по тижнях</h2><div class="bars">' + cols + '</div>' + legend + '</div>'));

  // Sphere split
  const rows = D.sph.map(([s, c]) => {
    const a = D.tasks.filter(x => x.sp === s && x.dn && x.doneAt >= from30).length;
    const o = D.tasks.filter(x => x.sp === s && !x.dn).length;
    return { s, c, a, o };
  });
  const mx = Math.max(1, ...rows.map(r => Math.max(r.a, r.o)));
  app.appendChild($('<div class="card c4"><h2>Баланс сфер</h2><div class="mute" style="margin-bottom:6px">суцільне — зроблено за 30 днів, світле — відкрито зараз</div>' +
    rows.map(r => '<div class="hbar"><span>' + e(r.s) + '</span><div><div class="track" style="margin-bottom:3px"><div style="width:' + (r.a / mx * 100) + '%;background:' + r.c + '"></div></div><div class="track"><div style="width:' + (r.o / mx * 100) + '%;background:' + r.c + ';opacity:.35"></div></div></div><span class="mute">' + r.a + ' / ' + r.o + '</span></div>').join('') + '</div>'));

  // Heatmap sphere × difficulty
  const src = heatMode === 'open' ? D.tasks.filter(x => !x.dn) : D.tasks.filter(x => x.dn && x.doneAt >= from30);
  const cell = (s, d) => src.filter(x => x.sp === s && (d ? x.d === d : !x.d)).length;
  const hm = Math.max(1, ...D.sph.flatMap(([s]) => [1,2,3,4,5].map(d => cell(s, d))));
  const heat = '<table class="heat"><tr><th></th>' + [1,2,3,4,5].map(d => '<th class="n" style="text-align:center">⚙️' + d + '</th>').join('') + '</tr>' +
    D.sph.map(([s, c]) => '<tr><th>' + e(s) + '</th>' + [1,2,3,4,5].map(d => { const n = cell(s, d); return '<td style="background:color-mix(in srgb,' + c + ' ' + Math.round(n / hm * 85) + '%,transparent)">' + (n || '') + '</td>'; }).join('') + '</tr>').join('') + '</table>';
  const hc = $('<div class="card c6"><h2>Складність × сфера <span class="seg"><button data-m="open">відкриті</button><button data-m="done">зроблені 30 дн</button></span></h2>' + heat + '<div class="mute" style="margin-top:8px">1 — дрібниця · 3 — треба зосередитись · 5 — день+ і невизначеність</div></div>');
  hc.querySelectorAll('.seg button').forEach(b => { b.classList.toggle('on', b.dataset.m === heatMode); b.onclick = () => { heatMode = b.dataset.m; render(); }; });
  app.appendChild(hc);

  // Attention list
  const soon = openAll.filter(x => x.due && x.due >= t0 && x.due <= addDays(t0, 3));
  const li = (x, extra='') => '<li><a href="' + x.u + '" target="_blank">' + e(x.t) + '</a> ' + extra + '</li>';
  app.appendChild($('<div class="card c6"><h2>👀 Увага</h2><ul class="plain">' +
    overdue.map(x => li(x, '<span class="tag" style="color:var(--bad)">🔴 ' + short(x.due) + '</span>')).join('') +
    soon.map(x => li(x, '<span class="tag">📅 ' + short(x.due) + '</span>')).join('') +
    ((overdue.length + soon.length) ? '' : '<li class="mute">Нічого термінового 👌</li>') + '</ul></div>'));

  // Recent wins
  const wins = done.filter(x => x.doneAt >= from7).sort((a, b) => (b.d || 0) - (a.d || 0));
  app.appendChild($('<div class="card c6"><h2>🏆 Зроблено за тиждень</h2><ul class="plain">' +
    (wins.map(x => li(x, '<span class="tag">⚙️' + (x.d || '–') + '</span> <i class="dot" style="background:' + colorOf(x.sp) + '"></i>')).join('') || '<li class="mute">Поки порожньо</li>') + '</ul></div>'));
}
load().catch(err => fail(err.message));
</script></body></html>`;
}
