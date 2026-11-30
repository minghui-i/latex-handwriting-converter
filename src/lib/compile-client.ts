export type CompileError = {
  message: string;
  line: number | null;
  log: string;
};

export async function compileDocument(
  source: string,
): Promise<{ ok: true; pdf: Blob } | { ok: false; error: CompileError }> {
  const res = await fetch("/api/compile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source }),
  });

  if (res.ok && res.headers.get("Content-Type")?.includes("application/pdf")) {
    return { ok: true, pdf: await res.blob() };
  }

  const body = await res.json().catch(() => null);
  return {
    ok: false,
    error: {
      message: body?.error ?? `Compile failed (${res.status})`,
      line: typeof body?.line === "number" ? body.line : null,
      log: body?.log ?? "",
    },
  };
}
