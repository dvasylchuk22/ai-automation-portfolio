// ======= ДЖЕРЕЛА =======
// needsKeywords: true — для сабредітів не лише про AI (тоді пост має містити AI-ключові слова)
// Reddit вимкнено. Щоб увімкнути — додайте сабредіти, напр. { sub: "AI_Agents", needsKeywords: false }
export const REDDIT_SUBS: { sub: string; needsKeywords: boolean }[] = [];

// Блоги та розсилки (RSS/Atom). Перевірте, що посилання відкриваються, і додайте свої.
export const RSS_FEEDS: { name: string; url: string }[] = [
  { name: "Simon Willison", url: "https://simonwillison.net/atom/everything/" },
  { name: "Latent Space", url: "https://www.latent.space/feed" },
];

// YouTube-канали. Досить вказати handle (як в адресі каналу після @).
// channelId необов'язковий: якщо його немає, бот сам знайде його один раз і збереже в базі.
export const YOUTUBE_CHANNELS: { name: string; handle: string; channelId?: string }[] = [
  // AI-кодинг і будівництво систем
  { name: "Mo Bitar", handle: "atmoio", channelId: "UCAwT-7B6StW_xzXPku6v7MQ" },
  { name: "Cole Medin", handle: "ColeMedin", channelId: "UCMwVTLZIRRUyyVrkjDpn4pA" },
  { name: "IndyDevDan", handle: "indydevdan", channelId: "UC_x36zCEGilGpB1m-V4gmjg" },
  { name: "AI Engineer", handle: "aiDotEngineer" },
  { name: "Anthropic", handle: "anthropic-ai" },
  { name: "LangChain", handle: "LangChain" },
  { name: "Sam Witteveen", handle: "samwitteveenai" },
  // AI в бізнес-процесах і автоматизаціях
  { name: "Dave Ebbelaar", handle: "daveebbelaar" },
  { name: "Nate Herk", handle: "nateherk" },
];

// Пошук по всьому YouTube через YouTube Data API (потрібен секрет YOUTUBE_API_KEY).
// Квота: 10 000 одиниць/день безкоштовно. Один пошук = 100 одиниць, тож
// 6 запитів × 2 запуски на день = 1 200 одиниць (+ ~2 на отримання статистики). Запас великий.
export const YOUTUBE_SEARCH_QUERIES: string[] = [
  "AI agents tutorial",
  "Claude Code workflow",
  "n8n AI automation",
  "RAG production system",
  "MCP server tutorial",
  "AI business process automation",
];
export const YOUTUBE_SEARCH_PER_QUERY = 5;      // скільки відео брати з кожного пошуку
export const YOUTUBE_MIN_DURATION_SEC = 4 * 60; // відсікаємо Shorts і короткі тизери

// ======= ПРЕФІЛЬТР (без LLM) =======
export const MAX_AGE_HOURS = 48;
export const MIN_ENGAGEMENT: Record<string, number> = {
  reddit: 30, // мінімум апвоутів
  hn: 40,     // мінімум поінтів на Hacker News
  ytsearch: 1000, // мінімум переглядів для відео зі пошуку (за останні 48 год)
};

export const KEYWORD_RE =
  /\b(ai|llms?|agents?|agentic|rag|mcp|gpt\w*|claude|gemini|openai|anthropic|prompt\w*|workflows?|automat\w*|pipelines?|embeddings?|vector\w*|fine-?tun\w*|evals?|copilot|cursor|n8n|langchain|langgraph|orchestrat\w*|chatbots?)\b/i;

export const BLOCK_RE =
  /\b(giveaway|promo code|discount|coupon|crypto|airdrop|token sale|hiring|job opening|webinar|course launch|meme|nsfw)\b/i;

// ======= КОНТЕКСТ АУДИТОРІЇ (для написання постів і оцінки) =======
export const AUDIENCE_CONTEXT =
  "Одна людина (не команда): керує офісом керівника й аналітичного інституту (пошта, календар, документи, звіти, " +
  "підготовка до зустрічей, робота з даними, внутрішні інструменти на Claude Code, Apps Script, Notion, n8n), " +
  "і водночас хоче застосовувати AI у власному повсякденному житті — особиста продуктивність, планування, побут, " +
  "навчання нового. Найвищий пріоритет — практична користь: щось, що можна реально взяти й застосувати вже цього тижня, " +
  "а не абстрактна теорія чи хайп.";

// ======= ЗВАЖУВАННЯ ОЦІНКИ =======
export const WEIGHTS = { relevance: 0.3, practicality: 0.35, evidence: 0.2, novelty: 0.15 };
export const MIN_RELEVANCE = 6; // якщо релевантність нижче — загальний бал 0
export const MAX_PER_SOURCE_PER_RUN = 2;

export const USER_AGENT = "cf-worker:ai-digest-bot:v1.0 (by /u/YOUR_REDDIT_USERNAME)";
