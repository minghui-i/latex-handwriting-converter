// Serves pdf.js's worker as a static file so it always matches the installed
// pdfjs-dist version, independent of the bundler.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve("pdfjs-dist/package.json"));
const src = path.join(pkgDir, "build", "pdf.worker.min.mjs");
const destDir = path.join(process.cwd(), "public");

if (!existsSync(src)) {
  console.warn(`[copy-pdf-worker] ${src} not found; skipping`);
  process.exit(0);
}
mkdirSync(destDir, { recursive: true });
copyFileSync(src, path.join(destDir, "pdf.worker.min.mjs"));
