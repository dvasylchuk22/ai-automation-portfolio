import type { Env } from "./types";
import { sleep } from "./util";

export async function gemini(env: Env, model: string, body: unknown): Promise<string> {
  const url = `${env.GEMINI_BASE_URL}/models/${model}:generateContent`;
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify(body),
    });
    if (r.status === 429 || r.status === 503) {
      lastErr = `${r.status} ${await r.text()}`;
      await sleep(5000 * 2 ** attempt); // 5с, 10с, 20с
      continue;
    }
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 3000)}`);
    const j = (await r.json()) as any;
    const parts = j?.candidates?.[0]?.content?.parts ?? [];
    const text = parts.map((p: any) => p.text ?? "").join("").trim();
    if (!text) throw new Error(`Gemini: empty response (${j?.candidates?.[0]?.finishReason ?? "?"})`);
    return text;
  }
  throw new Error(`Gemini rate-limited: ${lastErr.slice(0, 300)}`);
}
