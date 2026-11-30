import { AUDIENCE_CONTEXT, BLOCK_RE, KEYWORD_RE, MAX_AGE_HOURS, MIN_ENGAGEMENT, MIN_RELEVANCE, WEIGHTS } from "./config";
import { gemini } from "./gemini";
import type { Env, ItemRow, RawItem } from "./types";
import { nowSec, truncate } from "./util";

// ---------- Етап 1: дешевий префільтр без LLM ----------
export function prefilter(items: RawItem[]): { keep: RawItem[]; drop: RawItem[] } {
  const cutoff = nowSec() - MAX_AGE_HOURS * 3600;
  const keep: RawItem[] = [];
  const drop: RawItem[] = [];
  for (const it of items) {
    const text = `${it.title}\n${it.body}`;
    const srcKey = it.source.split(":")[0];
    const minEng = MIN_ENGAGEMENT[srcKey] ?? 0;
    const ok =
      it.title.length >= 10 &&
      it.publishedAt >= cutoff &&
      it.engagement >= minEng &&
      !BLOCK_RE.test(text) &&
      (!it.needsKeywords || KEYWORD_RE.test(text));
    (ok ? keep : drop).push(it);
  }
  return { keep, drop };
}

// ---------- Етап 2: оцінка через Gemini за рубрикою ----------
export interface Score {
  id: string;
  total: number;
  reason: string;
}

const SCORE_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "STRING" },
      relevance: { type: "INTEGER" },
      practicality: { type: "INTEGER" },
      evidence: { type: "INTEGER" },
      novelty: { type: "INTEGER" },
      hard_exclude: { type: "BOOLEAN" },
      reason: { type: "STRING" },
    },
    required: ["id", "relevance", "practicality", "evidence", "novelty", "hard_exclude", "reason"],
  },
};

function buildScoringPrompt(items: ItemRow[], published: string[], rejected: string[]): string {
  const list = items
    .map(
      (it, i) =>
        `[i${i}] джерело: ${it.source} · реакції: ${it.engagement}\nЗаголовок: ${it.title}\nТекст: ${truncate(it.body ?? "", 700)}`,
    )
    .join("\n\n");
  return `Ти — суворий редактор персонального Telegram-дайджесту для конкретної людини з таким контекстом:
${AUDIENCE_CONTEXT}

Оціни кожен матеріал від 0 до 10 за критеріями:
- relevance: наскільки це саме про побудову AI-систем, покращення процесів за допомогою AI, або застосування AI в повсякденному житті. Загальні новини індустрії, фінанси компаній, політика, філософські дискусії — низько.
- practicality: НАЙВАЖЛИВІШИЙ критерій. Чи можна це відтворити або застосувати САМЕ ЦІЙ людині вже цього тижня: є код, конкретний воркфлоу, промпт, покрокова інструкція. Абстрактні ідеї без чіткого "як зробити" — низько, навіть якщо тема цікава.
- evidence: чи є докази: демо, цифри, реальний кейс, репозиторій. Думки й обіцянки без підтвердження — низько.
- novelty: чи це нове порівняно з уже опублікованим (список нижче) і з тим, що давно всім відомо.

hard_exclude = true, якщо це: реклама чи самопіар без змісту; лістикл «N промптів/інструментів»; хайп-анонс без деталей; питання без відповіді («як мені зробити…?»); мем; скарга; вакансія; дубль уже опублікованої теми.

Будь суворим. 8+ ставиться рідко — лише матеріалам, які реально варто показати команді. Типовий пост на Reddit — це 3–5.
reason — одне коротке речення українською: чому така оцінка.
Поверни оцінку для КОЖНОГО матеріалу, id бери з квадратних дужок.

Вже опубліковано в каналі (теми не повторювати):
${published.length ? published.map((t) => `- ${t}`).join("\n") : "- (поки нічого)"}

Приклади, які редактор ВІДХИЛИВ (орієнтир, чого не треба):
${rejected.length ? rejected.map((t) => `- ${t}`).join("\n") : "- (поки немає)"}

Матеріали:

${list}`;
}

export async function scoreBatch(env: Env, items: ItemRow[], published: string[], rejected: string[]): Promise<Score[]> {
  const text = await gemini(env, env.SCORING_MODEL, {
    contents: [{ role: "user", parts: [{ text: buildScoringPrompt(items, published, rejected) }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: SCORE_SCHEMA, temperature: 0.2 },
  });
  const parsed = JSON.parse(text.replace(/```json|```/g, "").trim()) as any[];
  const out: Score[] = [];
  for (const s of parsed) {
    const idx = Number(String(s.id).replace(/\D/g, ""));
    const item = items[idx];
    if (!item) continue;
    const clamp = (n: number) => Math.max(0, Math.min(10, Number(n) || 0));
    let total =
      clamp(s.relevance) * WEIGHTS.relevance +
      clamp(s.practicality) * WEIGHTS.practicality +
      clamp(s.evidence) * WEIGHTS.evidence +
      clamp(s.novelty) * WEIGHTS.novelty;
    if (s.hard_exclude || clamp(s.relevance) < MIN_RELEVANCE) total = 0;
    out.push({ id: item.id, total: Math.round(total * 10) / 10, reason: String(s.reason ?? "") });
  }
  return out;
}
