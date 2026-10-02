import {
  recognitionJsonSchema,
  recognitionResultSchema,
  type RecognitionResult,
} from "@/lib/recognition-schema";

export const TRANSCRIBE_PROMPT = `You are a handwriting-to-LaTeX transcriber.

Transcribe the handwritten content in the image into LaTeX EXACTLY as written.

Hard rules:
- Transcribe only. Never solve, evaluate, simplify, expand, factor, reorder, or "fix" any math.
- If the writer made an arithmetic or algebra mistake, keep the mistake.
- Preserve the writer's line breaks. Use \\\\ between lines; wrap multi-line math in an aligned environment only if the lines are clearly aligned on = signs.
- Plain prose should be emitted as text; inline math inside prose uses $...$.
- If the content is purely math, emit the math body without surrounding $ or \\[ \\] delimiters.
- Do not add a preamble, \\documentclass, or \\begin{document}.
- If a symbol is ambiguous or illegible, choose the most likely reading, set needs_review to true, and add a short warning describing it.
- If the image contains no legible handwriting, return an empty latex string with needs_review true.`;

export type RecognizeProvider = "ai" | "mock";

export function activeProvider(): RecognizeProvider {
  return process.env.OPENAI_API_KEY ? "ai" : "mock";
}

export async function transcribeWithAI(
  imageBase64: string,
): Promise<RecognitionResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set");

  const baseUrl = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
  const model = process.env.OPENAI_MODEL ?? "gpt-4o-mini";

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        { role: "system", content: TRANSCRIBE_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: "Transcribe this handwriting." },
            {
              type: "image_url",
              image_url: {
                url: `data:image/png;base64,${imageBase64}`,
                detail: "high",
              },
            },
          ],
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "handwriting_transcription",
          strict: true,
          schema: recognitionJsonSchema,
        },
      },
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`AI provider error ${res.status}: ${detail.slice(0, 300)}`);
  }

  const data = await res.json();
  const message = data?.choices?.[0]?.message;
  if (message?.refusal) throw new Error(`AI refused: ${message.refusal}`);

  let parsed: unknown;
  try {
    parsed = JSON.parse(message?.content ?? "");
  } catch {
    throw new Error("AI returned malformed JSON");
  }

  const result = recognitionResultSchema.safeParse(parsed);
  if (!result.success) throw new Error("AI response did not match schema");
  return result.data;
}

export function mockTranscription(width: number, height: number): RecognitionResult {
  return {
    latex: `\\text{[mock transcription of ${width}\\times${height} image]}`,
    needs_review: true,
    warnings: [
      "OPENAI_API_KEY is not set, so this is placeholder output. Add the key to .env.local for real recognition.",
    ],
  };
}

/** Reads width/height straight from the PNG IHDR chunk. */
export function pngDimensions(buf: Buffer): { width: number; height: number } | null {
  const signature = "89504e470d0a1a0a";
  if (buf.length < 24 || buf.subarray(0, 8).toString("hex") !== signature) {
    return null;
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
