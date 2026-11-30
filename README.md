# Ink2TeX

Write on an iPad or with a mouse, then press **Compile** to get a typeset PDF.
The app uses a multimodal AI to transcribe your handwriting to LaTeX, inserts
it into a full LaTeX document in the editor, and compiles it with Tectonic.
The AI doesn't solve, simplify, or rewrite the math.

The interface has three panes: a handwriting canvas, a LaTeX editor (Monaco),
and a PDF preview.

## Run locally

You'll need Node.js 20+ and [Tectonic](https://tectonic-typesetting.github.io/).

```bash
# Install Tectonic (pick one)
brew install tectonic                                              # macOS
curl --proto '=https' --tlsv1.2 -fsSL https://drop-sh.fullyjustified.net | sh   # Linux/macOS, drops ./tectonic
# Put the binary on PATH or in ~/.local/bin, or set TECTONIC_BIN=/path/to/tectonic

npm install
cp .env.example .env.local   # add an AI key for real recognition
npm run dev                  # http://localhost:4317
```

The first compile downloads the TeX packages it needs and takes about 20
seconds. Later compiles take well under a second.

### AI providers

| Env var | Provider | Cost |
| --- | --- | --- |
| `GEMINI_API_KEY` | Google Gemini (default model `gemini-3.8-flash`) | Free tier via [Google AI Studio](https://aistudio.google.com/apikey); free-tier prompts may be used by Google to improve its products |
| `OPENAI_API_KEY` | OpenAI (default model `gpt-4o-mini`) | Paid |

If you set both keys, the app uses Gemini. When a Gemini model is overloaded
(503), rate limited (429), or takes longer than `GEMINI_TIMEOUT_MS` (25s),
the app tries each model in `GEMINI_FALLBACK_MODELS` once
(`gemini-3.5-flash-lite`, then `gemini-3.6-flash`). Failed attempts aren't
billed. A badge in the LaTeX pane shows which model answered.

Without a key, the app still runs and `/api/recognize` returns a mock transcription.
Restart `npm run dev` after editing `.env.local`.

### Using an iPad

Allow your computer's LAN IP when starting the server. Next.js blocks dev
assets for unknown hosts, which prevents the page from becoming interactive:

```bash
DEV_ORIGINS=192.168.1.20 npm run dev
```

Then open `http://192.168.1.20:4317` on the iPad. `*.local` hostnames are
allowed by default.

## How Compile works

1. If you've added strokes since the last successful recognition, the app
   crops the canvas to the ink with some padding, flattens it onto white,
   and downscales it to ≤1600px. It sends the result as a PNG to
   `/api/recognize`. If there's no new ink, manual edits compile without
   an AI call.
2. Before sending the image to the AI, the app checks the PNG's SHA-256
   against a browser cache, then a server cache. This keeps identical
   handwriting from being sent twice.
3. The model must return
   `{ "latex": "...", "needs_review": false, "warnings": [] }`.
4. The app wraps the transcription in math mode (`\[…\]`, or
   `align*`/`gather*` for multi-line input; prose with `$…$` is left as is)
   and inserts it at the editor cursor. If the cursor is outside the
   document body, the transcription goes just before `\end{document}`.
   The app then clears the canvas.
5. The app sends the whole document to `/api/compile`, where Tectonic
   compiles it. The preview uses pdf.js to render the PDF. Errors appear
   under the editor and are marked on the line that caused them.

You can also compile with `Cmd/Ctrl+Enter` or `Cmd/Ctrl+S` in the editor.
The app saves your document in the browser's localStorage.

## Security note

Tectonic's `--untrusted` mode disables shell escape but still lets TeX read
files by absolute path. To limit this, `/api/compile` rejects file-reading
commands (`\input`, `\include`, `\openin`, `\includegraphics`, …) and the
primitives that can be used to synthesize them (`\csname`, `\catcode`,
`\scantokens`, `^^` escapes, …). Because this is a deny-list, the Docker
deployment also isolates Tectonic in its own `compiler` container. It has
a read-only filesystem, no Linux capabilities, and CPU, memory, and PID
limits. Its environment contains no secrets, and its only network access
is through the internal network the web app uses to reach it.

## Run with Docker

```bash
cp .env.example .env   # optional: GEMINI_API_KEY=..., or ALLOW_MOCK=1 to use the mock
docker compose up -d --build --wait
scripts/smoke-test.sh http://localhost
```

The app is at http://localhost and Uptime Kuma is at http://status.localhost.
In production (`NODE_ENV=production`), recognition is disabled when no key
is set unless `ALLOW_MOCK=1`.

Run `npm test` for unit tests, `npm run typecheck` to check types, and
`npm run lint` for linting.

## Deploy to AWS

Terraform in `infra/` creates the EC2 host and ECR repositories without an
Elastic IP. GitHub Actions applies Terraform using shared S3 state, then
builds and deploys the app to the resulting address. App secrets come from
GitHub Actions. For setup
instructions, see
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). The course writeup is in
[docs/WRITEUP.md](docs/WRITEUP.md).

## Layout

| Path | Purpose |
| --- | --- |
| `src/app/page.tsx` | Three-pane UI and the Compile flow |
| `src/components/ink-canvas.tsx` | Drawing surface with undo/clear/export API |
| `src/components/latex-editor.tsx` | Monaco editor, snippet insertion, error markers |
| `src/components/pdf-preview.tsx` | pdf.js page rendering |
| `src/lib/latex-document.ts` | Starter template, math-mode wrapping, insertion position |
| `src/lib/canvas-crop.ts` | Ink bounding box and cropped PNG export |
| `src/lib/recognize-client.ts` | Hashing, client cache, request deduplication |
| `src/app/api/recognize/route.ts` | Validation, server cache, provider dispatch |
| `src/lib/server/recognize-ai.ts` | Transcription prompt, provider choice, OpenAI call |
| `src/lib/server/gemini.ts` | Gemini call with timeout and model fallback |
| `src/app/api/compile/route.ts` | Validation, rate limit, PDF cache |
| `src/app/api/health/route.ts` | Liveness/readiness for Docker and Uptime Kuma |
| `src/lib/server/compiler-client.ts` | Calls the compiler service (or runs Tectonic in-process in dev) |
| `src/lib/server/rate-limit.ts` | Per-IP and daily limits that protect the AI quota |
| `compiler/` | Compiler service: deny-list, Tectonic runner, HTTP server, Dockerfile |
| `docker-compose.yml`, `Dockerfile`, `deploy/` | Container stack, Caddy config, host deploy script |
| `infra/` | Terraform for AWS |
| `.github/workflows/` | CI/CD pipeline |
| `tests/`, `scripts/smoke-test.sh` | Unit tests and the end-to-end smoke test |
