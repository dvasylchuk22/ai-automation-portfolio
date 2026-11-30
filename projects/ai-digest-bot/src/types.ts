export interface Env {
  DB: D1Database;
  // secrets
  GEMINI_API_KEY: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  ADMIN_CHAT_ID: string;
  CHANNEL_ID: string;
  ADMIN_KEY: string;
  REDDIT_CLIENT_ID?: string;
  REDDIT_CLIENT_SECRET?: string;
  YOUTUBE_API_KEY?: string;
  // vars
  MODE: string;
  SCORING_MODEL: string;
  DEEP_MODEL: string;
  GEMINI_BASE_URL: string;
  MIN_SCORE: string;
  DAILY_MAX: string;
  PER_RUN_MAX: string;
  MAX_TO_SCORE: string;
}

export type Kind = "post" | "video" | "article";

export interface RawItem {
  source: string;
  kind: Kind;
  title: string;
  url: string;
  body: string;
  engagement: number;
  publishedAt: number; // unix seconds
  needsKeywords: boolean; // чи вимагати AI-ключові слова (для нетематичних джерел)
}

export interface ItemRow {
  id: string;
  source: string;
  kind: Kind;
  title: string;
  url: string;
  body: string | null;
  engagement: number;
  published_at: number;
  status: string;
  score: number | null;
  score_reason: string | null;
  post_text: string | null;
}
