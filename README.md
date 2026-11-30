# Ink2TeX

Write on an iPad (or with a mouse), press **Compile**, and get a typeset PDF.
Handwriting is transcribed to LaTeX by a multimodal AI, inserted into a full
LaTeX document in the editor, and compiled with Tectonic. The AI only
transcribes: it never solves, simplifies, or rewrites the math.

Three panes: handwriting canvas · LaTeX editor (Monaco) · PDF preview.

## Run locally

Requirements: Node.js 20+ and [Tectonic](https://tectonic-typesetting.github.io/).

```bash
# Install Tectonic (pick one)
brew install tectonic                                              # macOS
curl --proto '=https' --tlsv1.2 -fsSL https://drop-sh.fullyjustified.net | sh   # Linux/macOS, drops ./tectonic
# Put the binary on PATH or in ~/.local/bin, or set TECTONIC_BIN=/path/to/tectonic

npm install
cp .env.example .env.local   # add an AI key for real recognition
npm run dev                  # http://localhost:4317
```

The first compile downloads the TeX packages it needs (~20s); later compiles
take well under a second.

### AI providers

| Env var | Provider | Cost |
| --- | --- | --- |
| `GEMINI_API_KEY` | Google Gemini (default model `gemini-3.8-flash`) | Free tier via [Google AI Studio](https://aistudio.google.com/apikey); free-tier prompts may be used by Google to improve its products |
| `OPENAI_API_KEY` | OpenAI (default model `gpt-4o-mini`) | Paid |

If both are set, Gemini is used. When a Gemini model is overloaded (503),
rate limited (429), or slower than `GEMINI_TIMEOUT_MS` (25s), the request
falls back through `GEMINI_FALLBACK_MODELS` (`gemini-3.5-flash-lite`, then
`gemini-3.6-flash`), each tried once. Failed attempts aren't billed; the
model that answered is shown as a badge in the LaTeX pane. With no key, the
app still runs and `/api/recognize` returns a mock transcription.
Restart `npm run dev` after editing `.env.local`.

### Using an iPad

Start the server with your computer's LAN IP allowed (Next.js blocks dev
assets for unknown hosts otherwise, and the page won't become interactive):

```bash
DEV_ORIGINS=192.168.1.20 npm run dev
```

then open `http://192.168.1.20:4317` on the iPad. `*.local` hostnames are
allowed by default.

## How Compile works

1. **New ink?** If there are strokes since the last successful recognition,
   the canvas is cropped to the ink (plus padding), flattened onto white,
   downscaled to ≤1600px and sent as a PNG to `/api/recognize`. Otherwise no
   AI call is made — manual edits compile without touching the AI.
2. **Caching.** The PNG's SHA-256 is checked against a browser cache and then
   a server cache, so identical handwriting is never sent twice.
3. **Structured output.** The model must return
   `{ "latex": "...", "needs_review": false, "warnings": [] }`.
4. **Insertion.** The transcription is wrapped in math mode (`\[…\]`, or
   `align*`/`gather*` for multi-line input; prose with `$…$` is left as is)
   and inserted at the editor cursor. If the cursor is outside the document
   body, it goes just before `\end{document}`. The canvas is then cleared.
5. **Compile.** The whole document is sent to `/api/compile`, compiled with
   Tectonic, and the PDF is rendered with pdf.js. Errors are shown under the
   editor and marked on the offending line.

`Cmd/Ctrl+Enter` or `Cmd/Ctrl+S` in the editor also compiles. The document is
saved in the browser's localStorage.

## Security note

Tectonic's `--untrusted` mode disables shell escape but still lets TeX read
files by absolute path. `/api/compile` therefore rejects file-reading
commands (`\input`, `\include`, `\openin`, `\includegraphics`, …) and the
primitives that can be used to synthesize them (`\csname`, `\catcode`,
`\scantokens`, `^^` escapes, …). This is a deny-list: fine for running the app
on your own machine, but a public deployment should also run Tectonic in a
sandbox (container or similar) with no access to secrets.

## Layout

| Path | Purpose |
| --- | --- |
| `src/app/page.tsx` | Three-pane UI and the Compile flow |
| `src/components/ink-canvas.tsx` | Drawing surface with undo/clear/export API |
| `src/components/latex-editor.tsx` | Monaco editor, snippet insertion, error markers |
| `src/components/pdf-preview.tsx` | pdf.js page rendering |
| `src/lib/latex-document.ts` | Starter template, math-mode wrapping, insert position |
| `src/lib/canvas-crop.ts` | Ink bounding box + cropped PNG export |
| `src/lib/recognize-client.ts` | Hashing, client cache, request de-duplication |
| `src/app/api/recognize/route.ts` | Validation, server cache, provider dispatch |
| `src/lib/server/recognize-ai.ts` | Transcription prompt, provider choice, OpenAI call |
| `src/lib/server/gemini.ts` | Gemini call with timeout and model fallback |
| `src/app/api/compile/route.ts` | Validation, deny-list, PDF cache |
| `src/lib/server/tectonic.ts` | Runs Tectonic in a temp dir, parses errors |
