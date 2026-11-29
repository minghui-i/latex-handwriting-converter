import {
  recognitionJsonSchema,
  type RecognitionResult,
} from "@/lib/recognition-schema";

const DEFAULT_MODEL = "gemini-3.8-flash";
const DEFAULT_FALLBACKS = ["gemini-3.5-flash-lite", "gemini-3.6-flash"];
const DEFAULT_ATTEMPT_TIMEOUT_MS = 25_000;
const TOTAL_BUDGET_MS = 75_000;
const BACKOFF_MS = 800;

/** Errors worth retrying on another model: overload, quota, timeouts, network. */
class RetryableError extends Error {
  constructor(message: string, readonly short: string) {
    super(message);
  }
}

export class GeminiUnavailableError extends Error {}

type GeminiConfig = {
  apiKey: string;
  baseUrl: string;
  models: string[];
  thinkingLevel: string;
  attemptTimeoutMs: number;
};

function readConfig(): GeminiConfig {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");

  const primary = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const fallbacks =
    process.env.GEMINI_FALLBACK_MODELS !== undefined
      ? process.env.GEMINI_FALLBACK_MODELS.split(",").map((m) => m.trim()).filter(Boolean)
      : DEFAULT_FALLBACKS;

  return {
    apiKey,
    baseUrl: process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta",
    models: [...new Set([primary, ...fallbacks])],
    thinkingLevel: process.env.GEMINI_THINKING_LEVEL ?? "low",
    attemptTimeoutMs: Number(process.env.GEMINI_TIMEOUT_MS) || DEFAULT_ATTEMPT_TIMEOUT_MS,
  };
}

function shortReason(status: number, body: string): string {
  try {
    const msg = JSON.parse(body)?.error?.message;
    if (typeof msg === "string") return `${status}: ${msg.slice(0, 160)}`;
  } catch {}
  return String(status);
}

async function callModel(
  cfg: GeminiConfig,
  model: string,
  prompt: string,
  imageBase64: string,
  timeoutMs: number,
  withThinking: boolean,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(
      `${cfg.baseUrl}/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: prompt }] },
          contents: [
            {
              role: "user",
              parts: [
                { text: "Transcribe this handwriting." },
                { inlineData: { mimeType: "image/png", data: imageBase64 } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: recognitionJsonSchema,
            ...(withThinking && cfg.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: cfg.thinkingLevel } }
              : {}),
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    const reason = timedOut ? `timed out after ${Math.round(timeoutMs / 1000)}s` : "network error";
    throw new RetryableError(reason, timedOut ? "timed out" : reason);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 400 && withThinking && /thinking/i.test(body)) {
      return callModel(cfg, model, prompt, imageBase64, timeoutMs, false);
    }
    if (res.status === 429 || res.status >= 500) {
      throw new RetryableError(shortReason(res.status, body), res.status === 429 ? "rate limited" : `busy, ${res.status}`);
    }
    if (res.status === 404) {
      throw new RetryableError("model not found", "not found");
    }
    throw new Error(`Gemini error ${shortReason(res.status, body)}`);
  }

  const data = await res.json();
  const candidate = data?.candidates?.[0];
  if (!candidate) {
    const reason = data?.promptFeedback?.blockReason;
    throw new Error(reason ? `Gemini blocked the request: ${reason}` : "Gemini returned no answer");
  }
  return (candidate.content?.parts ?? [])
    .filter((p: { text?: string; thought?: boolean }) => p.text && !p.thought)
    .map((p: { text: string }) => p.text)
    .join("");
}

/**
 * Tries the primary model, then each fallback, once each, within a total time
 * budget. Only transient failures (overload, quota, timeout) move on to the
 * next model; bad keys or bad requests fail immediately.
 */
export async function transcribeWithGemini(
  prompt: string,
  imageBase64: string,
  parse: (text: string) => RecognitionResult,
): Promise<RecognitionResult & { model: string }> {
  const cfg = readConfig();
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const failures: string[] = [];
  const summary: string[] = [];

  for (const [i, model] of cfg.models.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, BACKOFF_MS));
    const remaining = deadline - Date.now();
    if (remaining < 3_000) break;

    try {
      const text = await callModel(
        cfg, model, prompt, imageBase64, Math.min(cfg.attemptTimeoutMs, remaining), true,
      );
      if (failures.length) console.warn(`[gemini] succeeded on ${model} after: ${failures.join("; ")}`);
      return { ...parse(text), model };
    } catch (err) {
      if (!(err instanceof RetryableError)) throw err;
      failures.push(`${model} (${err.message})`);
      summary.push(`${model}: ${err.short}`);
      console.warn(`[gemini] ${model} failed: ${err.message}`);
    }
  }

  throw new GeminiUnavailableError(
    `Gemini is overloaded right now (${summary.join("; ")}). Your ink was kept — try again in a minute.`,
  );
}
