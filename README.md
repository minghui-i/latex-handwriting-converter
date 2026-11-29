# Ink2TeX

Write on an iPad (or with a mouse) and get a faithful LaTeX transcription. The
AI only transcribes: it never solves, simplifies, or rewrites the math.

**Current slice:** Canvas → AI → LaTeX text. Monaco editor, Tectonic
compilation, and PDF preview are planned next.

## Run locally

```bash
npm install
cp .env.example .env.local   # add an AI key for real recognition
npm run dev                  # http://localhost:4317
```

### AI providers

| Env var | Provider | Cost |
| --- | --- | --- |
| `GEMINI_API_KEY` | Google Gemini (default model `gemini-3.8-flash`) | Free tier via [Google AI Studio](https://aistudio.google.com/apikey); free-tier prompts may be used by Google to improve its products |
| `OPENAI_API_KEY` | OpenAI (default model `gpt-4o-mini`) | Paid |

If both are set, Gemini is used. When a Gemini model is overloaded (503),
rate limited (429), or slower than `GEMINI_TIMEOUT_MS` (25s), the request
falls back through `GEMINI_FALLBACK_MODELS` (`gemini-3.5-flash-lite`, then
`gemini-3.6-flash`), each tried once. Failed attempts aren't billed; the
model that answered is shown as a badge in the LaTeX pane. With neither, the app still runs and
`/api/recognize` returns a mock transcription so you can exercise the flow.
Restart `npm run dev` after editing `.env.local`.

To use it from an iPad on the same network, start the server with your
computer's LAN IP allowed (Next.js blocks dev assets for unknown hosts
otherwise, and the page won't become interactive):

```bash
DEV_ORIGINS=192.168.1.20 npm run dev
```

then open `http://192.168.1.20:4317` on the iPad. `*.local` hostnames are
allowed by default.

## How recognition works

1. Draw on the canvas (Pointer Events; pressure-sensitive with Apple Pencil,
   touch is ignored once a pencil is detected for palm rejection).
2. Click **Recognize**. Nothing is sent if there is no new ink since the last
   successful recognition.
3. The canvas is cropped to the ink bounding box (plus padding), flattened
   onto white, downscaled to ≤1600px, and encoded as PNG.
4. The PNG's SHA-256 is checked against a client cache, then sent to
   `/api/recognize`, which re-hashes the bytes and checks a server-side LRU
   cache before calling the model. At most one AI call per click.
5. The model returns strict structured output:
   ```json
   { "latex": "...", "needs_review": false, "warnings": [] }
   ```
6. The LaTeX is inserted at the editor cursor and the canvas is cleared.
   On failure the ink is kept.

## Layout

| Path | Purpose |
| --- | --- |
| `src/components/ink-canvas.tsx` | Drawing surface with undo/clear/export API |
| `src/lib/canvas-crop.ts` | Ink bounding box + cropped PNG export |
| `src/lib/recognize-client.ts` | Hashing, client cache, request de-duplication |
| `src/app/api/recognize/route.ts` | Validation, server cache, provider dispatch |
| `src/lib/server/recognize-ai.ts` | Transcription prompt, provider choice, OpenAI call |
| `src/lib/server/gemini.ts` | Gemini call with timeout and model fallback |
| `src/lib/recognition-schema.ts` | Shared zod + JSON schemas |
