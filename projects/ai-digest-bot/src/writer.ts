import { AUDIENCE_CONTEXT } from "./config";
import { gemini } from "./gemini";
import type { Env, ItemRow } from "./types";
import { escapeHtml, truncate } from "./util";

export type WriteResult = { skip: true; reason: string } | { skip: false; html: string[] };

interface WriterOutput {
  title: string;
  what: string;
  use_cases: string[];
  setup_steps: string[];
  author_prompt: string | null;
  prompt_is_fragment: boolean;
  complexity: "low" | "medium" | "high";
  requirements: string;
  tags: string[];
  skip: boolean;
  skip_reason: string | null;
}

const OUTPUT_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    what: { type: "STRING" },
    use_cases: { type: "ARRAY", items: { type: "STRING" } },
    setup_steps: { type: "ARRAY", items: { type: "STRING" } },
    author_prompt: { type: "STRING", nullable: true },
    prompt_is_fragment: { type: "BOOLEAN" },
    complexity: { type: "STRING", enum: ["low", "medium", "high"] },
    requirements: { type: "STRING" },
    tags: { type: "ARRAY", items: { type: "STRING" } },
    skip: { type: "BOOLEAN" },
    skip_reason: { type: "STRING", nullable: true },
  },
  required: [
    "title", "what", "use_cases", "setup_steps", "author_prompt", "prompt_is_fragment",
    "complexity", "requirements", "tags", "skip", "skip_reason",
  ],
};

function schemaInstructions(): string {
  return `Поверни ЛИШЕ JSON-об'єкт з полями:
- title: заголовок до 90 символів, конкретно, без клікбейту
- what: 1-2 речення — що саме зробили/показали і як це працює
- use_cases: масив із 2-4 рядків, кожен — конкретний сценарій застосування для нашої команди (аудиторія нижче). Формат: дія + результат, напр. "Автоматично сортувати вхідну пошту за пріоритетом — економія ~30 хв/день". Без загальних фраз типу "може бути корисно для бізнесу"
- setup_steps: масив кроків налаштування ТІЛЬКИ якщо автор їх дає (інструменти, налаштування, послідовність); інакше порожній масив. Кроки — дослівно так, як дає автор, нічого не вигадуй
- author_prompt: промпт/інструкція/конфіг від автора дослівно мовою оригіналу, якщо показано в матеріалі; інакше null
- prompt_is_fragment: true, якщо author_prompt — це лише частина показаного (не повний текст)
- complexity: "low" | "medium" | "high"
- requirements: коротко, які інструменти потрібні і чи платно
- tags: 2-4 короткі теги без символу #, напр. ["агенти","rag","автоматизація"]
- skip: true, якщо матеріал слабкий (немає конкретики, клікбейт, реклама, нічого практичного) — тоді решту полів можна лишити порожніми
- skip_reason: причина, якщо skip=true; інакше null

КРИТИЧНО: промпти й кроки (author_prompt, setup_steps) бери ДОСЛІВНО з матеріалу — з того, що показано на екрані або сказано, нічого не вигадуй і не «покращуй». Якщо сумніваєшся, що це точна цитата — не включай (лиши null/порожньо).`;
}

function buildPrompt(it: ItemRow): string {
  return `Ти аналізуєш ${it.kind === "video" ? "відео" : "матеріал"} для Telegram-каналу команди з таким контекстом роботи:
${AUDIENCE_CONTEXT}

Уважно ${it.kind === "video" ? "передивись відео" : "вивчи матеріал"} і підготуй дайджест-пост.

${schemaInstructions()}

Матеріал:
Джерело: ${it.source}
Заголовок: ${it.title}
Посилання: ${it.url}
Текст/опис: ${truncate(it.body ?? "", 3500)}`;
}

function buildConspectusPrompt(it: ItemRow): string {
  return `Ти готуєш конспект статті для внутрішнього дайджесту команди з таким контекстом роботи:
${AUDIENCE_CONTEXT}

Відкрий і уважно прочитай статтю за посиланням нижче. Напиши детальний конспект українською (технічні терміни можна англійською) для колеги, який на основі цього конспекту (без повторного відкриття статті) підготує JSON-пост:
1. Що саме зробили/показали і як це працює (2-4 речення).
2. Якщо автор дає покрокову інструкцію налаштування — перекажи кроки максимально близько до оригіналу, в тому ж порядку.
3. Якщо автор наводить промпт, конфіг чи іншу інструкцію для копіювання — процитуй її ДОСЛІВНО мовою оригіналу повністю (або познач, що це лише фрагмент, якщо стаття не дає повний текст).
4. 3-5 ідей, як саме команда з контексту вище могла б застосувати це у своїй роботі (конкретна дія й приблизний ефект).
5. Складність (низька/середня/висока) і що для цього треба (інструменти, чи платно).

Нічого не вигадуй і не «покращуй» — якщо чогось немає в статті, так і напиши, що немає.

Заголовок: ${it.title}
Посилання: ${it.url}
Короткий опис (може бути неповним): ${truncate(it.body ?? "", 1500)}`;
}

function buildJsonFromConspectusPrompt(conspectus: string, it: ItemRow): string {
  return `На основі конспекту нижче сформуй JSON-пост для Telegram-каналу команди з таким контекстом роботи:
${AUDIENCE_CONTEXT}

${schemaInstructions()}

Конспект:
${truncate(conspectus, 6000)}

Джерело матеріалу (для довідки, не відкривай повторно): ${it.url}
Заголовок оригіналу: ${it.title}`;
}

function parseOutput(text: string): WriterOutput {
  const parsed = JSON.parse(text.replace(/```json|```/g, "").trim());
  return {
    title: String(parsed.title ?? ""),
    what: String(parsed.what ?? ""),
    use_cases: Array.isArray(parsed.use_cases) ? parsed.use_cases.map(String) : [],
    setup_steps: Array.isArray(parsed.setup_steps) ? parsed.setup_steps.map(String) : [],
    author_prompt: parsed.author_prompt ? String(parsed.author_prompt) : null,
    prompt_is_fragment: Boolean(parsed.prompt_is_fragment),
    complexity: (["low", "medium", "high"] as const).includes(parsed.complexity) ? parsed.complexity : "medium",
    requirements: String(parsed.requirements ?? ""),
    tags: Array.isArray(parsed.tags) ? parsed.tags.map(String) : [],
    skip: Boolean(parsed.skip),
    skip_reason: parsed.skip_reason ? String(parsed.skip_reason) : null,
  };
}

async function generateForVideo(env: Env, it: ItemRow): Promise<WriterOutput> {
  const text = await gemini(env, env.DEEP_MODEL, {
    contents: [{ role: "user", parts: [{ fileData: { fileUri: it.url } }, { text: buildPrompt(it) }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: OUTPUT_SCHEMA, temperature: 0.3 },
  });
  return parseOutput(text);
}

// url_context (tools) несумісний зі structured output, тож для статей — два кроки:
// 1) Gemini з url_context читає статтю й пише текстовий конспект з дослівними промптами/кроками.
// 2) Другий виклик без tools перетворює конспект на JSON за схемою.
async function generateForArticle(env: Env, it: ItemRow): Promise<WriterOutput> {
  let conspectus: string;
  try {
    conspectus = await gemini(env, env.DEEP_MODEL, {
      contents: [{ role: "user", parts: [{ text: buildConspectusPrompt(it) }] }],
      tools: [{ url_context: {} }],
    });
  } catch (e) {
    console.warn("url_context failed, retrying without tools", e);
    conspectus = await gemini(env, env.DEEP_MODEL, { contents: [{ role: "user", parts: [{ text: buildConspectusPrompt(it) }] }] });
  }
  const text = await gemini(env, env.DEEP_MODEL, {
    contents: [{ role: "user", parts: [{ text: buildJsonFromConspectusPrompt(conspectus, it) }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: OUTPUT_SCHEMA, temperature: 0.2 },
  });
  return parseOutput(text);
}

export function sourceLabel(source: string): string {
  const [type, name] = [source.split(":")[0], source.split(":").slice(1).join(":")];
  if (type === "reddit") return `Reddit ${name}`;
  if (type === "hn") return "Hacker News";
  if (type === "youtube" || type === "ytsearch") return `YouTube · ${name}`;
  return name || source;
}

function complexityUa(c: WriterOutput["complexity"]): string {
  return c === "low" ? "низька" : c === "high" ? "висока" : "середня";
}

const PROMPT_MAX_CHARS = 3800;
const TELEGRAM_LIMIT = 4096;

function buildPromptSection(o: WriterOutput): string | null {
  if (!o.author_prompt) return null;
  let text = o.author_prompt;
  let fragment = o.prompt_is_fragment;
  let truncated = false;
  if (text.length > PROMPT_MAX_CHARS) {
    text = text.slice(0, PROMPT_MAX_CHARS);
    truncated = true;
  }
  const label = `📋 <b>Промпт від автора</b>${fragment ? " (фрагмент)" : ""}`;
  const body = `<pre>${escapeHtml(text)}</pre>`;
  return `${label}\n${body}${truncated ? "\n…повна версія в джерелі" : ""}`;
}

export function buildDigestHtml(o: WriterOutput, it: ItemRow): string[] {
  const title = `<b>${escapeHtml(o.title)}</b>`;
  const what = `🧩 <b>Що це</b>\n${escapeHtml(o.what)}`;
  const useCases = `🛠 <b>Як використати в роботі</b>\n${o.use_cases.map((u) => `• ${escapeHtml(u)}`).join("\n")}`;
  const setup = o.setup_steps.length
    ? `⚙️ <b>Як налаштувати</b>\n${o.setup_steps.map((s, i) => `${i + 1}. ${escapeHtml(s)}`).join("\n")}`
    : null;
  const complexity = `⏱ <b>Складність:</b> ${complexityUa(o.complexity)}${o.requirements ? ` · ${escapeHtml(o.requirements)}` : ""}`;
  const tags = o.tags.length ? o.tags.map((t) => `#${t.replace(/^#/, "").trim().replace(/\s+/g, "_")}`).join(" ") : null;
  const source = `<a href="${escapeHtml(it.url)}">Джерело</a> · ${escapeHtml(sourceLabel(it.source))}`;
  const promptSection = buildPromptSection(o);

  const withPrompt = [title, what, useCases, setup, promptSection, complexity, tags, source].filter(Boolean).join("\n\n");
  if (withPrompt.length <= TELEGRAM_LIMIT) return [withPrompt];

  const main = [title, what, useCases, setup, complexity, tags, source].filter(Boolean).join("\n\n");
  return promptSection ? [main, promptSection] : [main];
}

export async function writePost(env: Env, it: ItemRow): Promise<WriteResult> {
  const output = it.kind === "video" ? await generateForVideo(env, it) : await generateForArticle(env, it);

  if (output.skip) return { skip: true, reason: (output.skip_reason ?? "модель вирішила пропустити").slice(0, 300) };
  if (!output.title || !output.what || !output.use_cases.length) {
    return { skip: true, reason: "модель повернула неповний формат" };
  }
  return { skip: false, html: buildDigestHtml(output, it) };
}
