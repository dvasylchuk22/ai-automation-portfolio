import { handleUpdate } from './bot.js';
import { runWeeklyReview, runMorning } from './review.js';
import { dashboardHtml, dashboardData } from './dashboard.js';
import { kyivNow } from './time.js';
import { send, esc } from './telegram.js';

const CRON_REVIEW = '0 17,18 * * 5';
const CRON_MORNING = '30 5,6 * * *';

async function reportError(env, e) {
  console.error(e);
  await send(env, `⚠️ Помилка: ${esc(e.message || String(e))}`).catch(() => {});
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/tg' && request.method === 'POST') {
      if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET) {
        return new Response('unauthorized', { status: 401 });
      }
      const update = await request.json();
      ctx.waitUntil(handleUpdate(update, env).catch((e) => reportError(env, e)));
      return new Response('ok');
    }

    if (url.pathname === '/api/data') {
      if (!env.DASH_KEY || request.headers.get('x-key') !== env.DASH_KEY) {
        return new Response('unauthorized', { status: 401 });
      }
      return Response.json(await dashboardData(env), { headers: { 'cache-control': 'no-store' } });
    }

    if (url.pathname === '/') {
      return new Response(dashboardHtml(), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer' },
      });
    }

    return new Response('not found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    const { hour, minute } = kyivNow(new Date(event.scheduledTime || Date.now()));
    if (event.cron === CRON_REVIEW && hour === 20) {
      ctx.waitUntil(runWeeklyReview(env).catch((e) => reportError(env, e)));
    }
    if (event.cron === CRON_MORNING && hour === 8 && minute === 30 && env.MORNING_BRIEF !== 'off') {
      ctx.waitUntil(runMorning(env).catch((e) => reportError(env, e)));
    }
  },
};
