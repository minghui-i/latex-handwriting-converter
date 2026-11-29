import { z } from "zod";

export const recognitionResultSchema = z.object({
  latex: z.string(),
  needs_review: z.boolean(),
  warnings: z.array(z.string()),
});

export type RecognitionResult = z.infer<typeof recognitionResultSchema>;

export const recognizeRequestSchema = z.object({
  imageHash: z.string().regex(/^[a-f0-9]{64}$/),
  imageBase64: z.string().min(1),
});

export type RecognizeRequest = z.infer<typeof recognizeRequestSchema>;

export type RecognizeResponse = RecognitionResult & {
  cached: boolean;
  source: "ai" | "mock";
  model?: string;
};

/** JSON Schema handed to the model for strict structured output. */
export const recognitionJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["latex", "needs_review", "warnings"],
  properties: {
    latex: {
      type: "string",
      description:
        "Exact LaTeX transcription of the handwriting. No surrounding $ delimiters or document preamble.",
    },
    needs_review: {
      type: "boolean",
      description:
        "true if any symbol was ambiguous, illegible, or guessed.",
    },
    warnings: {
      type: "array",
      items: { type: "string" },
      description: "Short notes about each ambiguous or uncertain part.",
    },
  },
} as const;

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
