type Bucket = "recognize" | "compile";

type Limits = { perMinute: number; perDay: number };

function envInt(name: string, fallback: number) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function limitsFor(bucket: Bucket): Limits {
  return bucket === "recognize"
    ? { perMinute: envInt("RATE_LIMIT_RECOGNIZE_PER_MINUTE", 10), perDay: envInt("RATE_LIMIT_RECOGNIZE_PER_DAY", 200) }
    : { perMinute: envInt("RATE_LIMIT_COMPILE_PER_MINUTE", 30), perDay: envInt("RATE_LIMIT_COMPILE_PER_DAY", 2000) };
}

type Window = { start: number; count: number };
type Entry = { minute: Window; day: Window };

const globalForLimits = globalThis as unknown as { __rateLimits?: Map<string, Entry> };
const entries = (globalForLimits.__rateLimits ??= new Map());

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * The reverse proxy (Caddy) replaces X-Forwarded-For with the real client
 * address, so the first entry is trustworthy behind it. Without a proxy (local
 * dev) every request shares one bucket.
 */
export function clientKey(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}

function sweep(now: number) {
  if (entries.size < 10_000) return;
  for (const [key, e] of entries) if (now - e.day.start > DAY) entries.delete(key);
}

/** Fixed-window limiter, in memory: fine for a single instance. */
export function checkRateLimit(bucket: Bucket, key: string, now = Date.now()) {
  const limits = limitsFor(bucket);
  const id = `${bucket}:${key}`;
  sweep(now);
  const entry = entries.get(id) ?? { minute: { start: now, count: 0 }, day: { start: now, count: 0 } };
  if (now - entry.minute.start >= MINUTE) entry.minute = { start: now, count: 0 };
  if (now - entry.day.start >= DAY) entry.day = { start: now, count: 0 };

  if (entry.minute.count >= limits.perMinute) {
    return { allowed: false as const, retryAfterSec: Math.ceil((entry.minute.start + MINUTE - now) / 1000) };
  }
  if (entry.day.count >= limits.perDay) {
    return { allowed: false as const, retryAfterSec: Math.ceil((entry.day.start + DAY - now) / 1000) };
  }
  entry.minute.count++;
  entry.day.count++;
  entries.set(id, entry);
  return { allowed: true as const };
}

/** Returns a 429 response when the caller is over its limit, otherwise null. */
export function rateLimit(bucket: Bucket, request: Request): Response | null {
  const result = checkRateLimit(bucket, clientKey(request));
  if (result.allowed) return null;
  const what = bucket === "recognize" ? "recognition" : "compile";
  return Response.json(
    { error: `Too many ${what} requests. Try again in ${result.retryAfterSec}s.` },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSec) } },
  );
}
