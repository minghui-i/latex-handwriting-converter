import { createHash } from "node:crypto";
import {
  MAX_IMAGE_BYTES,
  recognizeRequestSchema,
  type RecognitionResult,
  type RecognizeResponse,
} from "@/lib/recognition-schema";
import { LruCache } from "@/lib/server/lru-cache";
import { rateLimit } from "@/lib/server/rate-limit";
import {
  activeProvider,
  GeminiUnavailableError,
  mockAllowed,
  mockTranscription,
  pngDimensions,
  transcribe,
} from "@/lib/server/recognize-ai";

export const runtime = "nodejs";

type CacheEntry = {
  result: RecognitionResult;
  source: RecognizeResponse["source"];
  model?: string;
};

// Survives across requests within one server process; resets on restart.
const globalForCache = globalThis as unknown as {
  __recognizeCache?: LruCache<CacheEntry>;
  __recognizeInFlight?: Map<string, Promise<CacheEntry>>;
};
const cache = (globalForCache.__recognizeCache ??= new LruCache(500));
const inFlight = (globalForCache.__recognizeInFlight ??= new Map());

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error(400, "Request body must be JSON");
  }

  const parsed = recognizeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return error(400, "Expected { imageHash: sha256 hex, imageBase64: string }");
  }
  const { imageHash, imageBase64 } = parsed.data;

  const bytes = Buffer.from(imageBase64, "base64");
  if (bytes.length === 0) return error(400, "Image is empty");
  if (bytes.length > MAX_IMAGE_BYTES) return error(413, "Image is too large");

  const dims = pngDimensions(bytes);
  if (!dims) return error(415, "Image must be a PNG");

  // The cache key is recomputed server-side so a client can't poison it.
  const actualHash = createHash("sha256").update(bytes).digest("hex");
  if (actualHash !== imageHash) return error(400, "imageHash does not match image");

  const provider = activeProvider();
  if (provider === "mock" && !mockAllowed()) {
    return error(503, "Handwriting recognition is not configured on this server (no AI API key).");
  }
  const cacheKey = `${provider}:${actualHash}`;

  const hit = cache.get(cacheKey);
  if (hit) {
    return Response.json({ ...hit.result, source: hit.source, model: hit.model, cached: true } satisfies RecognizeResponse);
  }

  let pending = inFlight.get(cacheKey);
  if (!pending) {
    const limited = rateLimit("recognize", request);
    if (limited) return limited;
    const started = Date.now();
    pending = (async (): Promise<CacheEntry> => {
      if (provider === "mock") {
        return { result: mockTranscription(dims.width, dims.height), source: "mock" };
      }
      const { model, ...result } = await transcribe(provider, imageBase64);
      console.log(JSON.stringify({ msg: "recognize", provider, model, ms: Date.now() - started }));
      return { result, source: "ai", model };
    })();
    inFlight.set(cacheKey, pending);
  }

  try {
    const entry = await pending;
    cache.set(cacheKey, entry);
    return Response.json({ ...entry.result, source: entry.source, model: entry.model, cached: false } satisfies RecognizeResponse);
  } catch (err) {
    console.error(JSON.stringify({ msg: "recognize_error", provider, error: String(err) }));
    if (err instanceof GeminiUnavailableError) return error(503, err.message);
    return error(502, err instanceof Error ? err.message : "Recognition failed");
  } finally {
    inFlight.delete(cacheKey);
  }
}
