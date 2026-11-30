import { T } from './schema.js';

const NOTION_VERSION = '2022-06-28';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const nid = (id) => (id || '').replace(/-/g, '');
const clip = (s, n = 1990) => (s || '').toString().slice(0, n);

export async function notion(env, method, path, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch('https://api.notion.com/v1' + path, {
      method,
      headers: {
        Authorization: `Bearer ${env.NOTION_TOKEN}`,
        'Notion-Version': NOTION_VERSION,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 429 || r.status >= 500) {
      await sleep(800 * (attempt + 1));
      continue;
    }
    const j = await r.json();
    if (!r.ok) throw new Error(`Notion ${r.status}: ${j.message || JSON.stringify(j)}`);
    return j;
  }
  throw new Error('Notion не відповідає (забагато спроб)');
}

export async function queryAll(env, dbId, filter, sorts, limit = 3000) {
  const out = [];
  let cursor;
  do {
    const body = { page_size: 100 };
    if (filter) body.filter = filter;
    if (sorts) body.sorts = sorts;
    if (cursor) body.start_cursor = cursor;
    const j = await notion(env, 'POST', `/databases/${dbId}/query`, body);
    out.push(...j.results);
    cursor = j.has_more ? j.next_cursor : null;
  } while (cursor && out.length < limit);
  return out.slice(0, limit);
}

export const createPage = (env, dbId, properties) =>
  notion(env, 'POST', '/pages', { parent: { database_id: dbId }, properties });
export const updatePage = (env, id, properties) => notion(env, 'PATCH', `/pages/${id}`, { properties });
export const archivePage = (env, id) => notion(env, 'PATCH', `/pages/${id}`, { archived: true });
export const getPage = (env, id) => notion(env, 'GET', `/pages/${id}`);

// Будівники властивостей
export const prop = {
  title: (t) => ({ title: [{ text: { content: clip(t, 1990) || 'Без назви' } }] }),
  text: (t) => ({ rich_text: t ? [{ text: { content: clip(t) } }] : [] }),
  select: (name) => ({ select: name ? { name } : null }),
  multi: (arr) => ({ multi_select: (arr || []).filter(Boolean).map((name) => ({ name })) }),
  num: (n) => ({ number: n == null || n === '' || isNaN(Number(n)) ? null : Number(n) }),
  date: (d) => ({ date: d ? { start: d } : null }),
  rel: (ids) => ({ relation: (ids || []).filter(Boolean).map((id) => ({ id })) }),
  checkbox: (b) => ({ checkbox: !!b }),
};

// Читачі
const pv = (p, n) => p.properties?.[n];
export const read = {
  title: (p, n) => (pv(p, n)?.title || []).map((x) => x.plain_text).join(''),
  text: (p, n) => (pv(p, n)?.rich_text || []).map((x) => x.plain_text).join(''),
  select: (p, n) => pv(p, n)?.select?.name || null,
  multi: (p, n) => (pv(p, n)?.multi_select || []).map((x) => x.name),
  num: (p, n) => pv(p, n)?.number ?? null,
  date: (p, n) => pv(p, n)?.date?.start?.slice(0, 10) || null,
  rel: (p, n) => (pv(p, n)?.relation || []).map((r) => nid(r.id)),
  checkbox: (p, n) => !!pv(p, n)?.checkbox,
};

export function toTask(p) {
  return {
    id: nid(p.id), url: p.url, kind: 'task',
    title: read.title(p, T.title), sphere: read.select(p, T.sphere),
    diff: read.num(p, T.diff), due: read.date(p, T.due),
    done: read.checkbox(p, T.done), doneAt: read.date(p, T.doneAt),
    note: read.text(p, T.note), created: (p.created_time || '').slice(0, 10),
  };
}
