import { MAX_SOURCE_BYTES } from "../../../compiler/src/compile.mjs";

export { MAX_SOURCE_BYTES };

export type CompileFailure = { message: string; line: number | null; log: string };
export type CompileOutcome =
  | { ok: true; pdf: Buffer }
  | { ok: false; status: number; failure: CompileFailure };

export class CompilerUnavailableError extends Error {}

function compilerUrl(): string | null {
  return process.env.COMPILER_URL?.replace(/\/$/, "") || null;
}

/**
 * Compiles via the isolated compiler service when COMPILER_URL is set
 * (Docker/production), otherwise runs Tectonic in-process for local dev.
 */
export async function compile(source: string): Promise<CompileOutcome> {
  const url = compilerUrl();
  if (!url) {
    const local = await import("../../../compiler/src/compile.mjs");
    try {
      return await local.compileLatex(source);
    } catch (err) {
      if (err instanceof local.TectonicMissingError) {
        throw new CompilerUnavailableError(
          "Tectonic is not installed. See the README for install steps, or set TECTONIC_BIN.",
        );
      }
      throw err;
    }
  }

  let res: Response;
  try {
    res = await fetch(`${url}/compile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new CompilerUnavailableError("The LaTeX compiler service is unreachable. Try again shortly.");
  }

  if (res.ok) return { ok: true, pdf: Buffer.from(await res.arrayBuffer()) };

  const body = await res.json().catch(() => null);
  if (res.status >= 500) {
    throw new CompilerUnavailableError(body?.error ?? `Compiler service error (${res.status})`);
  }
  return {
    ok: false,
    status: res.status,
    failure: { message: body?.error ?? "LaTeX compilation failed", line: body?.line ?? null, log: body?.log ?? "" },
  };
}

export async function compilerHealthy(): Promise<boolean> {
  const url = compilerUrl();
  if (!url) return true;
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3_000) });
    return res.ok;
  } catch {
    return false;
  }
}
