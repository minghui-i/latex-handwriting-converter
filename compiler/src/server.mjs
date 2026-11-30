// Minimal HTTP wrapper around Tectonic. Runs in its own container with no
// API keys, so a malicious document can only ever see this container.
import { createServer } from "node:http";
import { compileLatex, MAX_SOURCE_BYTES, TectonicMissingError } from "./compile.mjs";

const PORT = Number(process.env.PORT) || 8080;

/** @param {import("node:http").ServerResponse} res @param {number} status @param {unknown} body */
function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

/** @param {import("node:http").IncomingMessage} req @returns {Promise<string | null>} */
function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_SOURCE_BYTES * 2) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  const started = Date.now();
  try {
    if (req.method === "GET" && req.url === "/health") {
      return json(res, 200, { status: "ok" });
    }
    if (req.method !== "POST" || req.url !== "/compile") {
      return json(res, 404, { error: "Not found" });
    }

    const raw = await readBody(req);
    if (raw === null) return json(res, 413, { error: "Document is too large" });

    let source;
    try {
      source = JSON.parse(raw).source;
    } catch {
      return json(res, 400, { error: "Request body must be JSON" });
    }
    if (typeof source !== "string" || !source) {
      return json(res, 400, { error: "Expected { source: string }" });
    }

    const result = await compileLatex(source);
    console.log(
      JSON.stringify({ msg: "compile", ok: result.ok, ms: Date.now() - started, bytes: source.length }),
    );
    if (!result.ok) {
      return json(res, result.status, { error: result.failure.message, line: result.failure.line, log: result.failure.log });
    }
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": result.pdf.length });
    res.end(result.pdf);
  } catch (err) {
    if (err instanceof TectonicMissingError) {
      return json(res, 500, { error: "Tectonic is not installed in the compiler image" });
    }
    console.error(JSON.stringify({ msg: "compile_error", error: String(err) }));
    if (!res.headersSent) json(res, 500, { error: "Compilation failed unexpectedly" });
  }
});

server.requestTimeout = 90_000;
server.listen(PORT, () => console.log(JSON.stringify({ msg: "compiler listening", port: PORT })));

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
