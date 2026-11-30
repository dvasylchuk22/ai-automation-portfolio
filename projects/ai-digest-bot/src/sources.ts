import {
  MAX_AGE_HOURS, MIN_ENGAGEMENT, REDDIT_SUBS, RSS_FEEDS, USER_AGENT, YOUTUBE_CHANNELS,
  YOUTUBE_MIN_DURATION_SEC, YOUTUBE_SEARCH_PER_QUERY, YOUTUBE_SEARCH_QUERIES,
} from "./config";
import type { Env, Kind, RawItem } from "./types";
import { decodeEntities, nowSec, stripHtml, truncate } from "./util";

// ---------- Reddit ----------
async function redditToken(env: Env): Promise<string | null> {
  if (!env.REDDIT_CLIENT_ID || !env.REDDIT_CLIENT_SECRET) return null;
  const r = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(`${env.REDDIT_CLIENT_ID}:${env.REDDIT_CLIENT_SECRET}`),
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    },
    body: "grant_type=client_credentials",
  });
  if (!r.ok) {
    console.warn("reddit token failed", r.status);
    return null;
  }
  const j = (await r.json()) as { access_token?: string };
  return j.access_token ?? null;
}

export async function fetchReddit(env: Env): Promise<RawItem[]> {
  if (!REDDIT_SUBS.length) return [];
  const token = await redditToken(env);
  const out: RawItem[] = [];
  for (const { sub, needsKeywords } of REDDIT_SUBS) {
    const url = token
      ? `https://oauth.reddit.com/r/${sub}/top?t=day&limit=25&raw_json=1`
      : `https://www.reddit.com/r/${sub}/top.json?t=day&limit=25&raw_json=1`;
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      if (!r.ok) {
        console.warn(`reddit r/${sub}: HTTP ${r.status}`);
        continue;
      }
      const j = (await r.json()) as any;
      for (const c of j?.data?.children ?? []) {
        const d = c.data;
        if (!d || d.stickied || d.over_18) continue;
        const flair = String(d.link_flair_text ?? "").toLowerCase();
        if (/meme|humor|funny|shitpost/.test(flair)) continue;
        const permalink = `https://www.reddit.com${d.permalink}`;
        const external = !d.is_self && d.url_overridden_by_dest ? `\nЗовнішнє посилання: ${d.url_overridden_by_dest}` : "";
        out.push({
          source: `reddit:r/${sub}`,
          kind: "post",
          title: d.title ?? "",
          url: permalink,
          body: truncate(String(d.selftext ?? ""), 3500) + external,
          engagement: Number(d.score ?? 0),
          publishedAt: Number(d.created_utc ?? nowSec()),
          needsKeywords,
        });
      }
    } catch (e) {
      console.warn(`reddit r/${sub} error`, e);
    }
  }
  return out;
}

// ---------- Hacker News (Algolia) ----------
export async function fetchHN(): Promise<RawItem[]> {
  const since = nowSec() - MAX_AGE_HOURS * 3600;
  const url = `https://hn.algolia.com/api/v1/search?tags=story&numericFilters=created_at_i>${since},points>=${MIN_ENGAGEMENT.hn}&hitsPerPage=100`;
  try {
    const r = await fetch(url);
    if (!r.ok) return [];
    const j = (await r.json()) as any;
    return (j.hits ?? []).map((h: any): RawItem => {
      const hnLink = `https://news.ycombinator.com/item?id=${h.objectID}`;
      return {
        source: "hn",
        kind: "post",
        title: h.title ?? "",
        url: h.url || hnLink,
        body: (h.story_text ? stripHtml(h.story_text) + "\n" : "") + `Обговорення: ${hnLink}`,
        engagement: Number(h.points ?? 0),
        publishedAt: Number(h.created_at_i ?? nowSec()),
        needsKeywords: true,
      };
    });
  } catch (e) {
    console.warn("hn error", e);
    return [];
  }
}

// ---------- RSS / Atom (блоги + YouTube) ----------
function tag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decodeEntities(m[1]).trim() : "";
}

function atomLink(block: string): string {
  for (const m of block.matchAll(/<link\b([^>]*)>/g)) {
    const attrs = m[1];
    const href = attrs.match(/href="([^"]+)"/)?.[1];
    const rel = attrs.match(/rel="([^"]+)"/)?.[1];
    if (href && (!rel || rel === "alternate")) return decodeEntities(href);
  }
  return "";
}

export function parseFeed(xml: string) {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) ?? [];
  return blocks.map((b) => {
    const date = tag(b, "published") || tag(b, "pubDate") || tag(b, "updated") || tag(b, "dc:date");
    const views = b.match(/<media:statistics[^>]*views="(\d+)"/)?.[1];
    return {
      title: stripHtml(tag(b, "title")),
      link: atomLink(b) || stripHtml(tag(b, "link")),
      date: Date.parse(date) ? Math.floor(Date.parse(date) / 1000) : nowSec(),
      description: stripHtml(
        tag(b, "media:description") || tag(b, "description") || tag(b, "summary") || tag(b, "content:encoded") || tag(b, "content"),
      ),
      views: views ? Number(views) : 0,
    };
  });
}

async function fetchFeed(url: string, source: string, kind: Kind): Promise<RawItem[]> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (!r.ok) {
      console.warn(`feed ${source}: HTTP ${r.status}`);
      return [];
    }
    const xml = await r.text();
    return parseFeed(xml)
      .filter((e) => e.title && e.link)
      .map((e) => ({
        source,
        kind,
        title: e.title,
        url: e.link,
        body: truncate(e.description, 3500),
        engagement: e.views,
        publishedAt: e.date,
        needsKeywords: false,
      }));
  } catch (e) {
    console.warn(`feed ${source} error`, e);
    return [];
  }
}

// Знаходить channelId за handle один раз і кешує в таблиці yt_channels
async function resolveChannelId(env: Env, ch: { handle: string; channelId?: string }): Promise<string | null> {
  if (ch.channelId) return ch.channelId;
  const cached = await env.DB.prepare(`SELECT channel_id FROM yt_channels WHERE handle=?`).bind(ch.handle).first<{ channel_id: string }>();
  if (cached) return cached.channel_id;
  try {
    const r = await fetch(`https://www.youtube.com/@${ch.handle}`, {
      headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en-US", Cookie: "SOCS=CAI" }, // SOCS обходить сторінку згоди на cookies
    });
    const html = await r.text();
    const id =
      html.match(/feeds\/videos\.xml\?channel_id=(UC[\w-]{22})/)?.[1] ??
      html.match(/"externalId":"(UC[\w-]{22})"/)?.[1] ??
      html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1];
    if (!id) {
      console.warn(`youtube: не вдалося знайти channelId для @${ch.handle} — впишіть його в config.ts вручну`);
      return null;
    }
    await env.DB.prepare(`INSERT OR REPLACE INTO yt_channels (handle, channel_id) VALUES (?, ?)`).bind(ch.handle, id).run();
    return id;
  } catch (e) {
    console.warn(`youtube resolve @${ch.handle} error`, e);
    return null;
  }
}

async function fetchYouTube(env: Env): Promise<RawItem[]> {
  const results = await Promise.all(
    YOUTUBE_CHANNELS.map(async (c) => {
      const id = await resolveChannelId(env, c);
      return id ? fetchFeed(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`, `youtube:${c.name}`, "video") : [];
    }),
  );
  return results.flat();
}

// ---------- YouTube Data API: пошук по темах ----------
function isoDurationToSec(d: string): number {
  const m = d.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  const [, dd, h, mi, se] = m.map((x) => Number(x ?? 0));
  return dd * 86400 + h * 3600 + mi * 60 + se;
}

async function fetchYouTubeSearch(env: Env): Promise<RawItem[]> {
  if (!env.YOUTUBE_API_KEY || !YOUTUBE_SEARCH_QUERIES.length) return [];
  const publishedAfter = new Date((nowSec() - MAX_AGE_HOURS * 3600) * 1000).toISOString();
  const ids = new Set<string>();
  for (const q of YOUTUBE_SEARCH_QUERIES) {
    const url =
      `https://www.googleapis.com/youtube/v3/search?part=id&type=video&order=viewCount` +
      `&maxResults=${YOUTUBE_SEARCH_PER_QUERY}&relevanceLanguage=en&publishedAfter=${encodeURIComponent(publishedAfter)}` +
      `&q=${encodeURIComponent(q)}&key=${env.YOUTUBE_API_KEY}`;
    try {
      const r = await fetch(url);
      if (!r.ok) {
        console.warn(`youtube search "${q}": HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
        if (r.status === 403) break; // квота вичерпана або ключ недійсний — далі не пробуємо
        continue;
      }
      const j = (await r.json()) as any;
      for (const it of j.items ?? []) if (it.id?.videoId) ids.add(it.id.videoId);
    } catch (e) {
      console.warn(`youtube search "${q}" error`, e);
    }
  }
  if (!ids.size) return [];

  // Один запит (1 одиниця квоти на 50 відео): назва, опис, канал, тривалість, перегляди
  const out: RawItem[] = [];
  const idList = [...ids].slice(0, 50).join(",");
  try {
    const r = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics&id=${idList}&key=${env.YOUTUBE_API_KEY}`,
    );
    if (!r.ok) {
      console.warn(`youtube videos.list: HTTP ${r.status}`);
      return [];
    }
    const j = (await r.json()) as any;
    for (const v of j.items ?? []) {
      if (isoDurationToSec(v.contentDetails?.duration ?? "") < YOUTUBE_MIN_DURATION_SEC) continue;
      if (v.snippet?.liveBroadcastContent && v.snippet.liveBroadcastContent !== "none") continue;
      out.push({
        source: `ytsearch:${v.snippet?.channelTitle ?? "YouTube"}`,
        kind: "video",
        title: v.snippet?.title ?? "",
        url: `https://www.youtube.com/watch?v=${v.id}`,
        body: truncate(v.snippet?.description ?? "", 3500),
        engagement: Number(v.statistics?.viewCount ?? 0),
        publishedAt: Math.floor(Date.parse(v.snippet?.publishedAt ?? "") / 1000) || nowSec(),
        needsKeywords: true,
      });
    }
  } catch (e) {
    console.warn("youtube videos.list error", e);
  }
  return out;
}

export async function collectAll(env: Env): Promise<RawItem[]> {
  const jobs: Promise<RawItem[]>[] = [
    fetchReddit(env),
    fetchHN(),
    ...RSS_FEEDS.map((f) => fetchFeed(f.url, `rss:${f.name}`, "article")),
    fetchYouTube(env),
    fetchYouTubeSearch(env),
  ];
  const results = await Promise.allSettled(jobs);
  return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}
