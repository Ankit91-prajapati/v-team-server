import { env } from "../config/env";

// Talks to Google Gemini over plain HTTPS (no extra package needed).
// Docs: https://ai.google.dev/gemini-api/docs   Get a free key: https://aistudio.google.com/apikey
const URL_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export type Turn = { role: "user" | "model"; text: string };

export class GeminiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const geminiConfigured = () => Boolean(env.GEMINI_API_KEY);

// Plain-English reasons instead of raw Google errors.
function explain(status: number, raw: string) {
  if (status === 400 && /api key/i.test(raw)) return "The Gemini API key is not valid. Check GEMINI_API_KEY in the server .env file.";
  if (status === 401 || status === 403) return "Gemini refused the request. The API key may be restricted or the Gemini API is not enabled for it.";
  if (status === 404) return "The Gemini model was not found. It may have been retired - set GEMINI_MODEL to a current one.";
  if (status === 429) return "The Gemini quota is used up for now. Try again in a minute.";
  if (status >= 500) return "Gemini is temporarily unavailable.";
  return `Gemini error ${status}: ${raw || "request failed"}`;
}

// The models to try in order: the configured one, then the fallback.
const models = () => [...new Set([env.GEMINI_MODEL, env.GEMINI_FALLBACK_MODEL].filter(Boolean))];

function payload(system: string, history: Turn[], prompt: string) {
  return JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [...history, { role: "user", text: prompt }].map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
    // Gemini 3 models "think" first and that counts towards this limit, so keep it generous.
    generationConfig: { maxOutputTokens: 4096, temperature: 0.4 },
  });
}

// Opens a request, retrying once when Gemini is busy and falling back to the second model when the first one
// is busy, over quota or retired. Returns the live Response and the model that answered.
async function open(method: "generateContent" | "streamGenerateContent", body: string, signal?: AbortSignal) {
  let last: GeminiError | undefined;
  for (const model of models()) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const url = `${URL_BASE}/${model}:${method}${method === "streamGenerateContent" ? "?alt=sse" : ""}`;
      const res = await fetch(url, {
        method: "POST",
        signal: AbortSignal.any([AbortSignal.timeout(60_000), ...(signal ? [signal] : [])]),
        headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body,
      }).catch((err) => {
        if (signal?.aborted) throw err;
        throw new GeminiError(503, "Could not reach Gemini.");
      });
      if (res.ok) return { res, model };
      const data = await res.json().catch(() => ({}));
      last = new GeminiError(res.status, explain(res.status, data.error?.message ?? ""));
      if (res.status === 429 || res.status === 503) {
        if (attempt === 0) await wait(1200);
        continue;
      }
      break; // not worth retrying this model
    }
    if (last && [400, 401, 403].includes(last.status)) throw last; // a bad key will not get better on another model
  }
  throw last ?? new GeminiError(500, "Gemini request failed");
}

const textOf = (data: any) =>
  (data.candidates?.[0]?.content?.parts ?? [])
    .filter((part) => part.text && !part.thought) // skip the model's private "thinking" parts
    .map((part) => part.text)
    .join("");

// One question (plus the earlier turns of the conversation) -> the full answer.
export async function askGemini({ system, history = [], prompt }: { system: string; history?: Turn[]; prompt: string }) {
  const { res, model } = await open("generateContent", payload(system, history, prompt));
  const data = await res.json().catch(() => ({}));
  const text = textOf(data).trim();
  if (!text) {
    const why = data.promptFeedback?.blockReason || data.candidates?.[0]?.finishReason || "no text returned";
    throw new GeminiError(502, `Gemini gave no answer (${why}).`);
  }
  return { text, model };
}

// Same, but yields the answer piece by piece as Gemini writes it.
export async function* streamGemini({ system, history = [], prompt, signal }: { system: string; history?: Turn[]; prompt: string; signal?: AbortSignal }) {
  const { res, model } = await open("streamGenerateContent", payload(system, history, prompt), signal);
  yield { model };

  const decoder = new TextDecoder();
  let buffer = "";
  let any = false;
  for await (const chunk of res.body as any) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? ""; // keep the unfinished line for the next chunk
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      try {
        const text = textOf(JSON.parse(line.slice(5)));
        if (text) {
          any = true;
          yield { text };
        }
      } catch {
        /* a partial JSON line: ignore */
      }
    }
  }
  if (!any) throw new GeminiError(502, "Gemini gave no answer.");
}
