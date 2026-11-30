"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  Eraser,
  Loader2,
  PenLine,
  Play,
  RotateCcw,
  Trash2,
  Undo2,
} from "lucide-react";
import { InkCanvas, type InkCanvasHandle, type InkTool } from "@/components/ink-canvas";
import { LatexEditor, type LatexEditorHandle } from "@/components/latex-editor";
import { PdfPreview } from "@/components/pdf-preview";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { compileDocument, type CompileError } from "@/lib/compile-client";
import { DEFAULT_DOCUMENT } from "@/lib/latex-document";
import { recognizeHandwriting } from "@/lib/recognize-client";

const STORAGE_KEY = "ink2tex:document";

type Phase = "idle" | "recognizing" | "compiling";

type Notice = { kind: "info" | "error"; message: string } | null;

type LastRecognition = {
  needsReview: boolean;
  warnings: string[];
  cached: boolean;
  source: "ai" | "mock";
  model?: string;
};

function loadSavedDocument() {
  if (typeof window === "undefined") return DEFAULT_DOCUMENT;
  return window.localStorage.getItem(STORAGE_KEY) || DEFAULT_DOCUMENT;
}

export default function Home() {
  const inkRef = useRef<InkCanvasHandle>(null);
  const editorRef = useRef<LatexEditorHandle>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [initialDocument] = useState(loadSavedDocument);
  const [editorKey, setEditorKey] = useState(0);
  const [tool, setTool] = useState<InkTool>("pen");
  const [ink, setInk] = useState({ strokeCount: 0, dirty: false });
  const [phase, setPhase] = useState<Phase>("idle");
  const [notice, setNotice] = useState<Notice>(null);
  const [recognition, setRecognition] = useState<LastRecognition | null>(null);
  const [compileError, setCompileError] = useState<CompileError | null>(null);
  const [pdf, setPdf] = useState<{ blob: Blob; url: string } | null>(null);
  const pdfUrlRef = useRef<string | null>(null);

  const busy = phase !== "idle";
  const hasNewInk = ink.dirty && ink.strokeCount > 0;

  useEffect(() => () => {
    if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
  }, []);

  const showPdf = (blob: Blob) => {
    if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    const url = URL.createObjectURL(blob);
    pdfUrlRef.current = url;
    setPdf({ blob, url });
  };

  const saveDocument = (value: string) => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      try {
        window.localStorage.setItem(STORAGE_KEY, value);
      } catch {}
    }, 400);
  };

  /** Returns false if recognition failed and compilation should not continue. */
  const recognizeNewInk = async (): Promise<boolean> => {
    const canvas = inkRef.current;
    if (!canvas?.hasNewInk()) return true;

    setPhase("recognizing");
    const png = await canvas.exportCroppedPng();
    if (!png) {
      canvas.markClean();
      return true;
    }

    try {
      const result = await recognizeHandwriting(png.blob);
      setRecognition({
        needsReview: result.needs_review,
        warnings: result.warnings,
        cached: result.cached,
        source: result.source,
        model: result.model,
      });
      if (!result.latex.trim()) {
        setNotice({
          kind: "error",
          message: "No legible handwriting found. Your ink was kept so you can adjust it.",
        });
        return false;
      }
      editorRef.current?.insertSnippet(result.latex);
      canvas.clear();
      return true;
    } catch (err) {
      setNotice({
        kind: "error",
        message: err instanceof Error ? err.message : "Recognition failed.",
      });
      return false;
    }
  };

  const handleCompile = async () => {
    if (busy) return;
    setNotice(null);

    try {
      if (!(await recognizeNewInk())) return;

      setPhase("compiling");
      const source = editorRef.current?.getValue() ?? "";
      saveDocument(source);
      const result = await compileDocument(source);
      if (result.ok) {
        showPdf(result.pdf);
        setCompileError(null);
        editorRef.current?.setError(null);
      } else {
        setCompileError(result.error);
        editorRef.current?.setError({ line: result.error.line, message: result.error.message });
      }
    } catch (err) {
      setNotice({
        kind: "error",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setPhase("idle");
    }
  };

  const handleResetDocument = () => {
    if (!window.confirm("Replace the whole document with the starter template?")) return;
    window.localStorage.removeItem(STORAGE_KEY);
    setEditorKey((k) => k + 1);
    setCompileError(null);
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
            <p className="text-xs text-muted-foreground">Handwriting → LaTeX → PDF</p>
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
              <PenLine /> <span className="hidden sm:inline">Pen</span>
            </Button>
            <Button
              size="sm"
              variant={tool === "eraser" ? "secondary" : "ghost"}
              onClick={() => setTool("eraser")}
              aria-pressed={tool === "eraser"}
            >
              <Eraser /> <span className="hidden sm:inline">Eraser</span>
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
            <span className="hidden md:inline">Undo</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => inkRef.current?.clear()}
            disabled={busy || ink.strokeCount === 0}
            aria-label="Clear canvas"
          >
            <Trash2 />
            <span className="hidden md:inline">Clear</span>
          </Button>
          <Button
            size="sm"
            onClick={handleCompile}
            disabled={busy}
            title={hasNewInk ? "Recognize new handwriting, then compile" : "Compile the document"}
          >
            {busy ? <Loader2 className="animate-spin" /> : <Play />}
            {phase === "recognizing" ? "Recognizing…" : phase === "compiling" ? "Compiling…" : "Compile"}
          </Button>
        </div>
      </header>

      <main className="grid flex-1 auto-rows-[minmax(420px,70svh)] gap-3 overflow-y-auto p-3 md:min-h-0 md:auto-rows-auto md:grid-cols-2 md:grid-rows-2 md:overflow-hidden lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-1">
        <Pane
          title="Handwriting"
          className="md:col-span-2 lg:col-span-1"
          actions={hasNewInk && <Badge variant="secondary">New ink — will be recognized</Badge>}
        >
          <div className="relative min-h-0 flex-1 bg-[radial-gradient(circle,_var(--color-border)_1px,_transparent_1px)] [background-size:22px_22px]">
            <InkCanvas ref={inkRef} tool={tool} onInkChange={setInk} />
            {ink.strokeCount === 0 && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center p-6 text-center">
                <div className="space-y-1 text-muted-foreground">
                  <PenLine className="mx-auto size-6 opacity-60" />
                  <p className="text-sm font-medium">Write math or text here</p>
                  <p className="text-xs">Then press Compile — it&apos;s transcribed into the editor and typeset.</p>
                </div>
              </div>
            )}
          </div>
        </Pane>

        <Pane
          title="LaTeX"
          actions={
            <>
              {recognition?.source === "mock" && <Badge variant="outline">Mock AI</Badge>}
              {recognition?.model && (
                <Badge variant="outline" className="hidden font-mono xl:inline-flex">
                  {recognition.model}
                </Badge>
              )}
              {recognition?.needsReview && (
                <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100">Needs review</Badge>
              )}
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={handleResetDocument}
                aria-label="Reset document to starter template"
                title="Reset document"
              >
                <RotateCcw />
              </Button>
            </>
          }
        >
          <div className="min-h-0 flex-1">
            <LatexEditor
              key={editorKey}
              ref={editorRef}
              defaultValue={editorKey === 0 ? initialDocument : DEFAULT_DOCUMENT}
              onChange={saveDocument}
              onCompileShortcut={handleCompile}
            />
          </div>

          {(notice || compileError || (recognition && recognition.warnings.length > 0)) && (
            <div className="max-h-48 space-y-2 overflow-y-auto border-t p-2.5 text-xs">
              {notice && (
                <p
                  className={
                    notice.kind === "error"
                      ? "flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-2 text-destructive"
                      : "text-muted-foreground"
                  }
                >
                  {notice.kind === "error" && <AlertTriangle className="mt-px size-3.5 shrink-0" />}
                  {notice.message}
                </p>
              )}
              {compileError && (
                <div className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">
                  <p className="flex items-start gap-1.5 font-medium">
                    <AlertTriangle className="mt-px size-3.5 shrink-0" />
                    {compileError.line ? `Line ${compileError.line}: ` : ""}
                    {compileError.message}
                  </p>
                  {compileError.log && (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer select-none opacity-80">Show full log</summary>
                      <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-foreground/80">
                        {compileError.log}
                      </pre>
                    </details>
                  )}
                </div>
              )}
              {recognition && recognition.warnings.length > 0 && (
                <ul className="space-y-1 rounded-md bg-amber-50 px-2.5 py-2 text-amber-900">
                  {recognition.warnings.map((w, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-px size-3.5 shrink-0" />
                      {w}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Pane>

        <Pane
          title="PDF"
          actions={
            pdf && (
              <a
                href={pdf.url}
                download="document.pdf"
                className={buttonVariants({ size: "sm", variant: "ghost" })}
              >
                <Download /> <span className="hidden sm:inline">Download</span>
              </a>
            )
          }
        >
          <div className="min-h-0 flex-1">
            <PdfPreview pdf={pdf?.blob ?? null} busy={phase === "compiling"} />
          </div>
        </Pane>
      </main>
    </div>
  );
}

function Pane({
  title,
  actions,
  className,
  children,
}: {
  title: string;
  actions?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={`flex min-h-0 flex-col overflow-hidden rounded-xl border bg-background shadow-sm ${className ?? ""}`}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
        <div className="ml-auto flex items-center gap-1.5">{actions}</div>
      </div>
      {children}
    </section>
  );
}
