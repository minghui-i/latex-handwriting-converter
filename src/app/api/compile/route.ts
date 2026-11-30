import { createHash } from "node:crypto";
import { z } from "zod";
import { LruCache } from "@/lib/server/lru-cache";
import { compile, CompilerUnavailableError, MAX_SOURCE_BYTES } from "@/lib/server/compiler-client";
import { rateLimit } from "@/lib/server/rate-limit";

export const runtime = "nodejs";

const bodySchema = z.object({ source: z.string().min(1) });

const globalForCache = globalThis as unknown as { __compileCache?: LruCache<Buffer> };
const cache = (globalForCache.__compileCache ??= new LruCache(20));

function pdfResponse(pdf: Buffer, cached: boolean) {
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "no-store",
      "X-Compile-Cached": cached ? "1" : "0",
    },
  });
}

function failure(status: number, message: string, extra: { line?: number | null; log?: string } = {}) {
  return Response.json({ error: message, line: extra.line ?? null, log: extra.log ?? "" }, { status });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return failure(400, "Request body must be JSON");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return failure(400, "Expected { source: string }");

  const { source } = parsed.data;
  if (Buffer.byteLength(source) > MAX_SOURCE_BYTES) return failure(413, "Document is too large");

  const key = createHash("sha256").update(source).digest("hex");
  const hit = cache.get(key);
  if (hit) return pdfResponse(hit, true);

  const limited = rateLimit("compile", request);
  if (limited) return limited;

  const started = Date.now();
  try {
    const result = await compile(source);
    console.log(JSON.stringify({ msg: "compile", ok: result.ok, ms: Date.now() - started }));
    if (!result.ok) return failure(result.status, result.failure.message, result.failure);
    cache.set(key, result.pdf);
    return pdfResponse(result.pdf, false);
  } catch (err) {
    if (err instanceof CompilerUnavailableError) return failure(503, err.message);
    console.error("[compile]", err);
    return failure(500, "Compilation failed unexpectedly");
  }
}
