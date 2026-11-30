import { describe, expect, it } from "vitest";
import { checkRateLimit, clientKey } from "@/lib/server/rate-limit";

describe("checkRateLimit", () => {
  it("allows up to the per-minute limit, then blocks until the window resets", () => {
    const key = `test-${Math.random()}`;
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) expect(checkRateLimit("recognize", key, t0).allowed).toBe(true);

    const blocked = checkRateLimit("recognize", key, t0 + 1_000);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.retryAfterSec).toBe(59);

    expect(checkRateLimit("recognize", key, t0 + 60_000).allowed).toBe(true);
  });

  it("tracks clients and buckets independently", () => {
    const t0 = 2_000_000;
    const a = `a-${Math.random()}`;
    const b = `b-${Math.random()}`;
    for (let i = 0; i < 10; i++) checkRateLimit("recognize", a, t0);
    expect(checkRateLimit("recognize", a, t0).allowed).toBe(false);
    expect(checkRateLimit("recognize", b, t0).allowed).toBe(true);
    expect(checkRateLimit("compile", a, t0).allowed).toBe(true);
  });
});

describe("clientKey", () => {
  it("uses the first X-Forwarded-For address", () => {
    const req = new Request("http://x", { headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.2" } });
    expect(clientKey(req)).toBe("203.0.113.7");
  });

  it("falls back to a shared key without a proxy", () => {
    expect(clientKey(new Request("http://x"))).toBe("local");
  });
});
