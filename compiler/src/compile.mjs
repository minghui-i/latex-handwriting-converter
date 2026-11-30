// Tectonic runner shared by the standalone compiler service (server.mjs) and
// the Next.js app's in-process fallback for local development.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

export const MAX_SOURCE_BYTES = 512 * 1024;
// A cold package cache downloads TeX files on demand, which can take a while.
const COMPILE_TIMEOUT_MS = Number(process.env.COMPILE_TIMEOUT_MS) || 60_000;

/** @typedef {{ message: string, line: number | null, log: string }} CompileFailure */
/** @typedef {{ ok: true, pdf: Buffer } | { ok: false, status: number, failure: CompileFailure }} CompileResult */

export class TectonicMissingError extends Error {}

/**
 * Tectonic's --untrusted mode still lets TeX read arbitrary files by absolute
 * path (e.g. \input{/etc/passwd}), so file-reading primitives and the usual
 * ways of synthesizing them are refused. A single self-contained document has
 * no legitimate use for any of these. In deployment the compiler also runs in
 * its own container without secrets, so this is defense in depth.
 */
const FORBIDDEN = [
  { pattern: /\\(input|include|includeonly|InputIfFileExists|IfFileExists|openin|openout|read|readline|immediate)(?![A-Za-z])/, label: "file access commands" },
  { pattern: /\\(includegraphics|includepdf|lstinputlisting|verbatiminput|VerbatimInput|inputminted|XeTeXpicfile|XeTeXpdffile|pdfximage|special)(?![A-Za-z])/, label: "external file inclusion" },
  { pattern: /\\(csname|scantokens|catcode|write18|directlua|ShellEscape|font|endlinechar|escapechar)(?![A-Za-z])/, label: "low-level TeX primitives" },
  { pattern: /\^\^/, label: "^^ character escapes" },
  { pattern: /\bPath\s*=/, label: "font file paths" },
];

/** @param {string} source @returns {string | null} */
export function findForbiddenConstruct(source) {
  for (const { pattern, label } of FORBIDDEN) {
    const m = source.match(pattern);
    if (m) return `${label} (${m[0]}) are disabled for security`;
  }
  return null;
}

function resolveBinary() {
  if (process.env.TECTONIC_BIN) return process.env.TECTONIC_BIN;
  const local = path.join(homedir(), ".local", "bin", "tectonic");
  return existsSync(local) ? local : "tectonic";
}

/** @param {string} output @returns {CompileFailure} */
export function summarizeFailure(output) {
  const log = output.slice(-6000);
  if (/No pages of output|did not produce/i.test(output) && !/^! /m.test(output)) {
    return {
      message: "The document body is empty, so there is nothing to typeset yet. Write something and compile again.",
      line: null,
      log,
    };
  }
  const missing = output.match(/File `([^']+)' not found/);
  if (missing && /failed to download|failure fetching/.test(output)) {
    const lineMatch = output.match(/^l\.(\d+)/m);
    return {
      message: `"${missing[1]}" isn't available on this server's LaTeX installation (the compiler runs offline). Try a different package or class option.`,
      line: lineMatch ? Number(lineMatch[1]) : null,
      log,
    };
  }
  const lines = output.split("\n");
  const texError = lines.find((l) => l.startsWith("! "));
  const tectonicError = lines.find(
    (l) => l.startsWith("error:") && !/something bad happened|unrecoverable error/.test(l),
  );
  const lineMatch = output.match(/^l\.(\d+)/m);
  return {
    message:
      texError?.slice(2).trim() ??
      tectonicError?.replace(/^error:\s*!?/, "").trim() ??
      "LaTeX compilation failed",
    line: lineMatch ? Number(lineMatch[1]) : null,
    log,
  };
}

/** @param {string} bin @param {string[]} args @param {string} cwd */
function run(bin, args, cwd) {
  return new Promise((resolve, reject) => {
    // Only what Tectonic needs: never forward the parent's secrets.
    const env = {
      PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
      HOME: process.env.HOME ?? homedir(),
      ...(process.env.XDG_CACHE_HOME ? { XDG_CACHE_HOME: process.env.XDG_CACHE_HOME } : {}),
    };
    const child = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let timedOut = false;
    /** @param {Buffer} chunk */
    const append = (chunk) => {
      output += chunk.toString();
      if (output.length > 200_000) output = output.slice(-100_000);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, COMPILE_TIMEOUT_MS);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT" ? new TectonicMissingError(bin) : err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output, timedOut });
    });
  });
}

// One compile at a time: TeX is CPU-heavy and shares a package cache.
/** @type {Promise<unknown>} */
let queue = Promise.resolve();

/** @param {string} source @returns {Promise<CompileResult>} */
export function compileLatex(source) {
  if (Buffer.byteLength(source) > MAX_SOURCE_BYTES) {
    return Promise.resolve({
      ok: false,
      status: 413,
      failure: { message: "Document is too large", line: null, log: "" },
    });
  }
  const forbidden = findForbiddenConstruct(source);
  if (forbidden) {
    return Promise.resolve({ ok: false, status: 422, failure: { message: forbidden, line: null, log: "" } });
  }

  /** @type {Promise<CompileResult>} */
  const job = queue.then(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ink2tex-"));
    try {
      await writeFile(path.join(dir, "main.tex"), source, "utf8");
      const { code, output, timedOut } = /** @type {{ code: number | null, output: string, timedOut: boolean }} */ (
        await run(resolveBinary(), ["--untrusted", "--chatter", "minimal", "main.tex"], dir)
      );
      if (timedOut) {
        return {
          ok: false,
          status: 422,
          failure: { message: "Compilation timed out", line: null, log: output.slice(-6000) },
        };
      }
      if (code !== 0) return { ok: false, status: 422, failure: summarizeFailure(output) };
      return { ok: true, pdf: await readFile(path.join(dir, "main.pdf")) };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  queue = job.catch(() => {});
  return job;
}
