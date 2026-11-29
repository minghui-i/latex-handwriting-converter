"use client";

import { useRef, useState } from "react";
import {
  AlertTriangle,
  Eraser,
  Loader2,
  PenLine,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import { InkCanvas, type InkCanvasHandle, type InkTool } from "@/components/ink-canvas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { recognizeHandwriting } from "@/lib/recognize-client";
import { cn } from "@/lib/utils";

type Status =
  | { kind: "idle" }
  | { kind: "recognizing" }
  | { kind: "info"; message: string }
  | { kind: "error"; message: string };

type LastResult = {
  needsReview: boolean;
  warnings: string[];
  cached: boolean;
  source: "ai" | "mock";
  model?: string;
};

export default function Home() {
  const inkRef = useRef<InkCanvasHandle>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const selectionRef = useRef({ start: 0, end: 0 });

  const [tool, setTool] = useState<InkTool>("pen");
  const [ink, setInk] = useState({ strokeCount: 0, dirty: false });
  const [latex, setLatex] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [lastResult, setLastResult] = useState<LastResult | null>(null);

  const busy = status.kind === "recognizing";

  const rememberSelection = () => {
    const el = textareaRef.current;
    if (el) selectionRef.current = { start: el.selectionStart, end: el.selectionEnd };
  };

  const insertAtCursor = (snippet: string) => {
    const { start, end } = selectionRef.current;
    const before = latex.slice(0, start);
    const after = latex.slice(end);
    const needsLeadingBreak = before.length > 0 && !before.endsWith("\n");
    const needsTrailingBreak = after.length > 0 && !after.startsWith("\n");
    const text = (needsLeadingBreak ? "\n" : "") + snippet;
    const next = before + text + (needsTrailingBreak ? "\n" : "") + after;
    const caret = before.length + text.length;
    setLatex(next);
    selectionRef.current = { start: caret, end: caret };
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const handleRecognize = async () => {
    const canvas = inkRef.current;
    if (!canvas || busy) return;

    if (!canvas.hasNewInk()) {
      setStatus({ kind: "info", message: "No new handwriting — nothing sent to the AI." });
      return;
    }

    setStatus({ kind: "recognizing" });
    try {
      const png = await canvas.exportCroppedPng();
      if (!png) {
        canvas.markClean();
        setStatus({ kind: "info", message: "The canvas is blank — nothing sent to the AI." });
        return;
      }

      const result = await recognizeHandwriting(png.blob);
      setLastResult({
        needsReview: result.needs_review,
        warnings: result.warnings,
        cached: result.cached,
        source: result.source,
        model: result.model,
      });

      if (result.latex.trim()) {
        insertAtCursor(result.latex.trim());
        canvas.clear();
        setStatus({ kind: "idle" });
      } else {
        setStatus({
          kind: "error",
          message: "No legible handwriting found. Your ink was kept so you can adjust it.",
        });
      }
    } catch (err) {
      setStatus({
        kind: "error",
        message: err instanceof Error ? err.message : "Recognition failed.",
      });
    }
  };

  return (
    <div className="flex h-dvh flex-col bg-muted/40 overscroll-none">
      <header className="flex flex-wrap items-center gap-3 border-b bg-background px-4 py-2.5">
        <div className="flex items-center gap-2">
          <div className="grid size-8 place-items-center rounded-md bg-primary font-mono text-sm font-semibold text-primary-foreground">
            ∫
          </div>
          <div className="leading-tight">
            <h1 className="text-sm font-semibold">Ink2TeX</h1>
            <p className="text-xs text-muted-foreground">Handwriting → LaTeX</p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <div className="flex rounded-lg border p-0.5">
            <Button
              size="sm"
              variant={tool === "pen" ? "secondary" : "ghost"}
              onClick={() => setTool("pen")}
              aria-pressed={tool === "pen"}
            >
              <PenLine /> Pen
            </Button>
            <Button
              size="sm"
              variant={tool === "eraser" ? "secondary" : "ghost"}
              onClick={() => setTool("eraser")}
              aria-pressed={tool === "eraser"}
            >
              <Eraser /> Eraser
            </Button>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => inkRef.current?.undo()}
            disabled={busy || ink.strokeCount === 0}
            aria-label="Undo last stroke"
          >
            <Undo2 />
            <span className="hidden sm:inline">Undo</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => inkRef.current?.clear()}
            disabled={busy || ink.strokeCount === 0}
            aria-label="Clear canvas"
          >
            <Trash2 />
            <span className="hidden sm:inline">Clear</span>
          </Button>
          <Button size="sm" onClick={handleRecognize} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {busy ? "Recognizing…" : "Recognize"}
          </Button>
        </div>
      </header>

      <main className="grid min-h-0 flex-1 grid-rows-[minmax(0,3fr)_minmax(0,2fr)] gap-3 p-3 lg:grid-cols-2 lg:grid-rows-1">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-background shadow-sm">
          <PaneHeader title="Handwriting">
            {ink.dirty && ink.strokeCount > 0 && <Badge variant="secondary">New ink</Badge>}
          </PaneHeader>
          <div className="relative min-h-0 flex-1 bg-[radial-gradient(circle,_var(--color-border)_1px,_transparent_1px)] [background-size:22px_22px]">
            <InkCanvas ref={inkRef} tool={tool} onInkChange={setInk} />
            {ink.strokeCount === 0 && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center p-6 text-center">
                <div className="space-y-1 text-muted-foreground">
                  <PenLine className="mx-auto size-6 opacity-60" />
                  <p className="text-sm font-medium">Write math or text here</p>
                  <p className="text-xs">Apple Pencil, finger, or mouse. Tap Recognize when done.</p>
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-background shadow-sm">
          <PaneHeader title="LaTeX">
            {lastResult && (
              <>
                {lastResult.source === "mock" && <Badge variant="outline">Mock AI</Badge>}
                {lastResult.model && (
                  <Badge variant="outline" className="font-mono">{lastResult.model}</Badge>
                )}
                {lastResult.cached && <Badge variant="outline">Cached</Badge>}
                {lastResult.needsReview && (
                  <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100">Needs review</Badge>
                )}
              </>
            )}
          </PaneHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
            <Textarea
              ref={textareaRef}
              value={latex}
              onChange={(e) => {
                setLatex(e.target.value);
                rememberSelection();
              }}
              onSelect={rememberSelection}
              onKeyUp={rememberSelection}
              onClick={rememberSelection}
              spellCheck={false}
              placeholder="Recognized LaTeX is inserted here at your cursor. You can edit it freely."
              className="min-h-0 flex-1 resize-none font-mono text-sm leading-relaxed"
            />

            {status.kind === "info" && (
              <p className="text-xs text-muted-foreground">{status.message}</p>
            )}
            {status.kind === "error" && (
              <p className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
                <AlertTriangle className="mt-px size-3.5 shrink-0" />
                {status.message}
              </p>
            )}
            {lastResult && lastResult.warnings.length > 0 && status.kind !== "error" && (
              <ul className="space-y-1 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                {lastResult.warnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-px size-3.5 shrink-0" />
                    {w}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function PaneHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className={cn("flex h-10 items-center gap-2 border-b px-3")}>
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
      <div className="ml-auto flex items-center gap-1.5">{children}</div>
    </div>
  );
}
