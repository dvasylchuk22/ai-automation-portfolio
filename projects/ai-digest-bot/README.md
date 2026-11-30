# AI Digest Bot (Cloudflare Workers + Gemini + Telegram)

Збирає матеріали про побудову AI-систем і покращення процесів з Hacker News, блогів, обраних YouTube-каналів і пошуку по YouTube за темами (Reddit вимкнено, вмикається в config.ts),
жорстко фільтрує через Gemini і надсилає найкраще в Telegram.

## Як працює
Три cron-етапи (двічі на день, див. `wrangler.toml`):
1. **collect** — збір + префільтр без LLM (вік, реакції, ключові слова, блок-лист) + дедуплікація.
2. **score** — Gemini Flash-Lite оцінює батчами за рубрикою (релевантність, практичність, докази, новизна).
3. **publish** — Gemini Flash читає топ-матеріали повністю (статті через url_context, відео напряму),
   пише пост українською. У режимі `review` пост приходить вам з кнопками ✅/❌, у режимі `auto` — одразу в канал.

Відхилені вами пости потрапляють у промпт як негативні приклади, опубліковані — як «вже було».

## Команди
```bash
npm install
npx wrangler login
npx wrangler d1 create ai-digest            # скопіюйте database_id у wrangler.toml
npm run db:init                              # створює таблиці
npx wrangler secret put GEMINI_API_KEY       # і так само решту секретів з .dev.vars.example
npm run deploy
```

Реєстрація webhook Telegram (один раз після деплою):
```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<WORKER_URL>/telegram&secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

Ручний запуск етапу:
```
https://<WORKER_URL>/run?stage=collect&key=<ADMIN_KEY>
https://<WORKER_URL>/run?stage=score&key=<ADMIN_KEY>
https://<WORKER_URL>/run?stage=publish&key=<ADMIN_KEY>
```

Логи в реальному часі: `npx wrangler tail`

## Налаштування
- Джерела, ключові слова, блок-лист, ваги — `src/config.ts`
- Поріг, ліміти, моделі, режим — `[vars]` у `wrangler.toml`
- Рубрика оцінки — `src/filter.ts`, формат поста — `src/writer.ts`
- YouTube: у `config.ts` достатньо handle каналу; channelId бот знайде сам. Якщо в логах є попередження, що не вдалося — відкрийте канал → «Про канал» → «Поділитися» → «Копіювати ідентифікатор каналу» (починається з `UC`) і впишіть його як `channelId`.

## Пошук по YouTube
Опційний: працює, якщо задано секрет `YOUTUBE_API_KEY` (YouTube Data API v3, безкоштовна квота 10 000 одиниць/день).
Пошукові запити, кількість результатів, мінімальна тривалість і перегляди — у `src/config.ts`.

## Якщо щось не працює
- `Exceeded CPU limit` у логах — безкоштовний план має дуже малий ліміт CPU на запуск. Зменште кількість джерел або перейдіть на Workers Paid ($5/міс).
- Gemini 404 — назва моделі змінилась; поставте актуальну з AI Studio в `wrangler.toml`.
