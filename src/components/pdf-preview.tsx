"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { Loader2 } from "lucide-react";

type PdfPreviewProps = {
  pdf: Blob | null;
  busy?: boolean;
};

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
function loadPdfjs() {
  pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    return pdfjs;
  });
  return pdfjsPromise;
}

export function PdfPreview({ pdf, busy }: PdfPreviewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    let loaded: PDFDocumentProxy | null = null;
    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        const data = new Uint8Array(await pdf.arrayBuffer());
        loaded = await pdfjs.getDocument({ data }).promise;
        if (cancelled) return void loaded.loadingTask.destroy();
        setError(null);
        setDoc(loaded);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not display PDF");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdf]);

  useEffect(() => () => void doc?.loadingTask.destroy(), [doc]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let frame = 0;
    const observer = new ResizeObserver(([entry]) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setWidth(Math.floor(entry.contentRect.width)));
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const container = pagesRef.current;
    if (!doc || !container || width < 50) return;
    const tasks: RenderTask[] = [];
    let cancelled = false;

    (async () => {
      const pageWidth = Math.min(width - 32, 900);
      const dpr = window.devicePixelRatio || 1;
      const canvases: HTMLCanvasElement[] = [];

      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (pageWidth / base.width) * dpr });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
        canvas.className = "mx-auto block bg-white shadow-md ring-1 ring-black/5";
        canvas.setAttribute("aria-label", `Page ${i} of ${doc.numPages}`);
        const task = page.render({ canvas, viewport });
        tasks.push(task);
        try {
          await task.promise;
        } catch {
          return;
        }
        canvases.push(canvas);
      }
      // Swap all pages at once so the preview doesn't flicker between compiles.
      if (!cancelled) container.replaceChildren(...canvases);
    })();

    return () => {
      cancelled = true;
      tasks.forEach((t) => t.cancel());
    };
  }, [doc, width]);

  return (
    <div ref={scrollRef} className="relative h-full overflow-auto bg-muted/60">
      {!pdf && (
        <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground">
          <div className="space-y-1">
            <p className="font-medium">No PDF yet</p>
            <p className="text-xs">Press Compile to typeset your document.</p>
          </div>
        </div>
      )}
      {error && <p className="p-4 text-sm text-destructive">{error}</p>}
      <div ref={pagesRef} className="flex flex-col gap-4 p-4" />
      {busy && (
        <div className="absolute inset-x-0 top-0 flex justify-center p-3">
          <span className="flex items-center gap-1.5 rounded-full bg-background/90 px-3 py-1 text-xs shadow ring-1 ring-border">
            <Loader2 className="size-3 animate-spin" /> Compiling…
          </span>
        </div>
      )}
    </div>
  );
}
