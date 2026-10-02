import { sha256Hex } from "@/lib/hash";
import type { RecognizeResponse } from "@/lib/recognition-schema";

const clientCache = new Map<string, RecognizeResponse>();
const inFlight = new Map<string, Promise<RecognizeResponse>>();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Sends a cropped PNG to /api/recognize. Identical images (by SHA-256) are
 * served from memory without a network call; concurrent duplicates share
 * one request.
 */
export async function recognizeHandwriting(
  png: Blob,
): Promise<RecognizeResponse & { hash: string }> {
  const bytes = new Uint8Array(await png.arrayBuffer());
  const hash = await sha256Hex(bytes);

  const hit = clientCache.get(hash);
  if (hit) return { ...hit, cached: true, hash };

  let pending = inFlight.get(hash);
  if (!pending) {
    pending = (async () => {
      const res = await fetch("/api/recognize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageHash: hash,
          imageBase64: bytesToBase64(bytes),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error ?? `Recognition failed (${res.status})`);
      }
      return body as RecognizeResponse;
    })();
    inFlight.set(hash, pending);
  }

  try {
    const result = await pending;
    clientCache.set(hash, result);
    return { ...result, hash };
  } finally {
    inFlight.delete(hash);
  }
}
