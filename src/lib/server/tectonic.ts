import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

export const MAX_SOURCE_BYTES = 512 * 1024;
// The first run downloads TeX packages, which can take a while.
const COMPILE_TIMEOUT_MS = 120_000;

export type CompileFailure = {
  message: string;
  line: number | null;
  log: string;
};

export class TectonicMissingError extends Error {}

/**
 * Tectonic's --untrusted mode still lets TeX read arbitrary files by absolute
 * path (e.g. \input{/etc/passwd} or the app's .env.local), so file-reading
 * primitives and the usual ways of synthesizing them are refused. A single
 * self-contained document has no legitimate use for any of these.
 */
const FORBIDDEN: { pattern: RegExp; label: string }[] = [
  { pattern: /\\(input|include|includeonly|InputIfFileExists|IfFileExists|openin|openout|read|readline|immediate)(?![A-Za-z])/, label: "file access commands" },
  { pattern: /\\(includegraphics|includepdf|lstinputlisting|verbatiminput|VerbatimInput|inputminted|XeTeXpicfile|XeTeXpdffile|pdfximage|special)(?![A-Za-z])/, label: "external file inclusion" },
  { pattern: /\\(csname|scantokens|catcode|write18|directlua|ShellEscape|font|endlinechar|escapechar)(?![A-Za-z])/, label: "low-level TeX primitives" },
  { pattern: /\^\^/, label: "^^ character escapes" },
  { pattern: /\bPath\s*=/, label: "font file paths" },
];

export function findForbiddenConstruct(source: string): string | null {
  for (const { pattern, label } of FORBIDDEN) {
    const m = source.match(pattern);
    if (m) return `${label} (${m[0]}) are disabled for security`;
  }
  return null;
}

function resolveBinary(): string {
  const fromEnv = process.env.TECTONIC_BIN;
  if (fromEnv) return fromEnv;
  const local = path.join(homedir(), ".local", "bin", "tectonic");
  return existsSync(local) ? local : "tectonic";
}

function summarize(output: string): CompileFailure {
  if (/No pages of output|did not produce/i.test(output) && !/^! /m.test(output)) {
    return {
      message: "The document body is empty, so there is nothing to typeset yet. Write something and compile again.",
      line: null,
      log: output.slice(-6000),
    };
  }
  const lines = output.split("\n");
  const texError = lines.find((l) => l.startsWith("! "));
  const tectonicError = lines.find(
    (l) => l.startsWith("error:") && !/something bad happened|unrecoverable error/.test(l),
  );
  const lineMatch = output.match(/^l\.(\d+)/m);
  const message =
    texError?.slice(2).trim() ??
    tectonicError?.replace(/^error:\s*!?/, "").trim() ??
    "LaTeX compilation failed";
  return {
    message,
    line: lineMatch ? Number(lineMatch[1]) : null,
    log: output.slice(-6000),
  };
}

// One compile at a time: TeX is CPU-heavy and shares a package cache.
let queue: Promise<unknown> = Promise.resolve();

function run(bin: string, args: string[], cwd: string) {
  return new Promise<{ code: number | null; output: string; timedOut: boolean }>((resolve, reject) => {
    const child = spawn(bin, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let timedOut = false;
    const append = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > 200_000) output = output.slice(-100_000);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, COMPILE_TIMEOUT_MS);
    child.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(err.code === "ENOENT" ? new TectonicMissingError(bin) : err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output, timedOut });
    });
  });
}

export async function compileLatex(
  source: string,
): Promise<{ ok: true; pdf: Buffer } | { ok: false; failure: CompileFailure }> {
  const job = queue.then(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ink2tex-"));
    try {
      await writeFile(path.join(dir, "main.tex"), source, "utf8");
      const { code, output, timedOut } = await run(
        resolveBinary(),
        ["--untrusted", "--chatter", "minimal", "main.tex"],
        dir,
      );
      if (timedOut) {
        return {
          ok: false as const,
          failure: { message: "Compilation timed out", line: null, log: output.slice(-6000) },
        };
      }
      if (code !== 0) return { ok: false as const, failure: summarize(output) };
      return { ok: true as const, pdf: await readFile(path.join(dir, "main.pdf")) };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  queue = job.catch(() => {});
  return job;
}
