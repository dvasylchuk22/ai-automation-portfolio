import { USER_CONTEXT } from './profile.js';
import { weekdayUa } from './time.js';

// Найсильніша модель (з setup) — першою в черзі; якщо вона перевантажена
// чи вичерпала квоту (429/5xx), переходимо на слабшу.
const FALLBACK_MODELS = ['gemini-flash-lite-latest', 'gemini-flash-latest'];
const modelChain = (env) => {
  const primary = env.GEMINI_MODEL || FALLBACK_MODELS[0];
  return [primary, ...FALLBACK_MODELS.filter((m) => m !== primary)];
};

async function gemini(env, { system, parts, schema, temperature = 0.2 }) {
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature, responseMimeType: 'application/json', responseSchema: schema },
  };
  let lastErr;
  for (const model of modelChain(env)) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY },
        body: JSON.stringify(body),
      });
      if (r.status === 429 || r.status >= 500) {
        lastErr = new Error(`Gemini ${model} ${r.status}`);
        await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
        continue;
      }
      const j = await r.json();
      if (!r.ok) { lastErr = new Error(`Gemini ${model} ${r.status}: ${j.error?.message || ''}`); break; }
      const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    }
  }
  throw lastErr;
}

const S = (extra = {}) => ({ type: 'STRING', ...extra });
const NS = (extra = {}) => ({ type: 'STRING', nullable: true, ...extra });

const CLASSIFY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          action: S({ enum: ['create', 'complete', 'update'] }),
          title: S(),
          sphere: S({ enum: ['work', 'study', 'side', 'personal'] }),
          difficulty: { type: 'INTEGER' },
          due: NS(),
          notes: NS(),
          match_ref: NS(),
        },
        required: ['action', 'title', 'sphere', 'difficulty'],
      },
    },
  },
  required: ['items'],
};

const CLASSIFY_SYSTEM = `Ти — особистий асистент користувача. Користувач пише або диктує тобі в Telegram задачі. Твоя робота — просто розкласти кожну задачу по сферах і записати в список. Без категорій, без проєктів, без цілей — лише плоский список задач.
${USER_CONTEXT}
ПРАВИЛА:
1. Одне повідомлення може містити кілька окремих задач — розбий на окремі items.
2. action="complete" + match_ref (наприклад "T4") — якщо користувач каже, що вже зробив щось, що є серед відкритих задач.
   action="update" + match_ref — якщо нова річ по суті ДУБЛЮЄ вже відкриту задачу зі списку (та сама справа, інакше сформульована чи з деталями) — тоді онови її замість дубля: title/notes мають містити найкращий, найповніший варіант (об'єднай деталі з обох, якщо нова версія додає контекст).
   Інакше action="create".
3. title: конкретно і коротко, мова — українська, зберігай імена й терміни користувача.
4. sphere: work (асистентська робота) / study (навчання) / side (усе інше власне, поза роботою й навчанням) / personal (здоров'я, фінанси, побут) — див. контекст користувача.
5. difficulty 1–5: 1 — дрібниця без думання; 2 — легко; 3 — середньо, треба зосередитись (година-дві); 4 — важко (півдня, складне мислення, неприємні розмови); 5 — дуже важко (день+, висока невизначеність).
6. due — лише якщо користувач назвав строк; перетвори відносні дати ("завтра", "до п'ятниці") у YYYY-MM-DD від сьогоднішньої дати. Не вигадуй дедлайнів.
7. notes — важливі деталі з повідомлення, які не влізли в назву (коротко), або null.
8. Якщо річ делегована або чекаємо на когось — це звичайна задача, а в notes напиши "⏳ Чекаю від Х".
9. Якщо голосове — це фактично промпт/текст для AI-чату (користувач диктує, що саме треба зробити з якимось текстом чи ідеєю, "напиши мені...", "склади...", "сформулюй..."), sphere="side", title — коротка назва завдання, а весь продиктований текст-промпт зберігай повністю в notes, щоб потім скопіювати в чат.`;

export async function classify(env, { text, ctx, today }) {
  const lines = [
    `Сьогодні: ${today} (${weekdayUa(today)}).`,
    '',
    'ВІДКРИТІ ЗАДАЧІ (для визначення, що вже зроблено або дублюється):',
    ...(ctx.tasks.length ? ctx.tasks.map((t) => `${t.ref}: ${t.title}`) : ['(немає)']),
    '',
    'ПОВІДОМЛЕННЯ КОРИСТУВАЧА:',
    text,
  ];
  const parts = [{ text: lines.join('\n') }];
  return gemini(env, { system: CLASSIFY_SYSTEM, parts, schema: CLASSIFY_SCHEMA });
}

const REVIEW_SCHEMA = {
  type: 'OBJECT',
  properties: {
    achievements: S(),
    focus_next_week: { type: 'ARRAY', items: S() },
    questions: { type: 'ARRAY', items: S() },
  },
  required: ['achievements', 'focus_next_week', 'questions'],
};

export async function writeReview(env, facts) {
  const system = `Ти — теплий, але чесний коуч, що веде щотижневий огляд. Пиши українською, звертайся на "ти", без води й без markdown.
${USER_CONTEXT}
Поверни:
- achievements: 2–4 речення — що людина зробила й чого реально досягла за тиждень (узагальни, не перелічуй усе; відзнач найважче і найважливіше).
- focus_next_week: 2–3 конкретні фокуси на наступний тиждень (з огляду на зависле, прострочене).
- questions: 3 коротких питання для рефлексії.
Спирайся лише на факти нижче, нічого не вигадуй.`;
  return gemini(env, { system, parts: [{ text: JSON.stringify(facts) }], schema: REVIEW_SCHEMA, temperature: 0.6 });
}
