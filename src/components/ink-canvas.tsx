"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  type Ref,
} from "react";
import { cropCanvasToPng } from "@/lib/canvas-crop";
import { cn } from "@/lib/utils";

type Point = { x: number; y: number; pressure: number };
type Stroke = { points: Point[]; erase: boolean };

export type InkTool = "pen" | "eraser";

export type InkCanvasHandle = {
  /** Cropped PNG of the ink region, or null if the canvas is blank. */
  exportCroppedPng: () => Promise<{ blob: Blob; width: number; height: number } | null>;
  clear: () => void;
  undo: () => void;
  /** True when strokes were added or erased since the last clear/markClean. */
  hasNewInk: () => boolean;
  markClean: () => void;
};

type InkCanvasProps = {
  ref?: Ref<InkCanvasHandle>;
  tool?: InkTool;
  className?: string;
  onInkChange?: (state: { strokeCount: number; dirty: boolean }) => void;
};

const PEN_WIDTH = 2.6;
const ERASER_WIDTH = 28;
const INK_COLOR = "#111827";

function strokeWidth(stroke: Stroke, pressure: number) {
  if (stroke.erase) return ERASER_WIDTH;
  // Mouse reports 0.5 constant; pens report real pressure in (0, 1].
  return PEN_WIDTH * (0.55 + pressure * 0.9);
}

function drawSegment(ctx: CanvasRenderingContext2D, stroke: Stroke, from: Point, to: Point) {
  ctx.globalCompositeOperation = stroke.erase ? "destination-out" : "source-over";
  ctx.strokeStyle = INK_COLOR;
  ctx.lineWidth = strokeWidth(stroke, (from.pressure + to.pressure) / 2);
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

function drawDot(ctx: CanvasRenderingContext2D, stroke: Stroke, p: Point) {
  ctx.globalCompositeOperation = stroke.erase ? "destination-out" : "source-over";
  ctx.fillStyle = INK_COLOR;
  ctx.beginPath();
  ctx.arc(p.x, p.y, strokeWidth(stroke, p.pressure) / 2, 0, Math.PI * 2);
  ctx.fill();
}

export function InkCanvas({ ref, tool = "pen", className, onInkChange }: InkCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const activeRef = useRef<{ pointerId: number; stroke: Stroke } | null>(null);
  const dirtyRef = useRef(false);
  const penSeenRef = useRef(false);
  const toolRef = useRef(tool);
  const onInkChangeRef = useRef(onInkChange);

  useEffect(() => {
    toolRef.current = tool;
    onInkChangeRef.current = onInkChange;
  });

  const notify = useCallback(() => {
    onInkChangeRef.current?.({
      strokeCount: strokesRef.current.filter((s) => !s.erase).length,
      dirty: dirtyRef.current,
    });
  }, []);

  const getCtx = useCallback(() => {
    const ctx = canvasRef.current?.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    return ctx;
  }, []);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = getCtx();
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const stroke of strokesRef.current) {
      const pts = stroke.points;
      if (pts.length === 1) drawDot(ctx, stroke, pts[0]);
      for (let i = 1; i < pts.length; i++) drawSegment(ctx, stroke, pts[i - 1], pts[i]);
    }
  }, [getCtx]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = container.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      redraw();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [redraw]);

  const toPoint = (e: PointerEvent | React.PointerEvent): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const pressure = e.pointerType === "mouse" || e.pressure === 0 ? 0.5 : e.pressure;
    return { x: e.clientX - rect.left, y: e.clientY - rect.top, pressure };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "pen") penSeenRef.current = true;
    // Palm rejection: once a stylus has been used, ignore touch input.
    if (e.pointerType === "touch" && penSeenRef.current) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (activeRef.current) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // Apple Pencil's barrel/eraser button reports buttons === 32.
    const erase = toolRef.current === "eraser" || (e.buttons & 32) !== 0;
    const stroke: Stroke = { points: [toPoint(e)], erase };
    strokesRef.current.push(stroke);
    activeRef.current = { pointerId: e.pointerId, stroke };
    const ctx = getCtx();
    if (ctx) drawDot(ctx, stroke, stroke.points[0]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    e.preventDefault();
    const ctx = getCtx();
    if (!ctx) return;
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const p = toPoint(ev);
      const pts = active.stroke.points;
      const last = pts[pts.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 0.5) continue;
      pts.push(p);
      drawSegment(ctx, active.stroke, last, p);
    }
  };

  const endStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    activeRef.current = null;
    dirtyRef.current = true;
    notify();
  };

  useImperativeHandle(
    ref,
    () => ({
      exportCroppedPng: async () => {
        const canvas = canvasRef.current;
        return canvas ? cropCanvasToPng(canvas) : null;
      },
      clear: () => {
        strokesRef.current = [];
        activeRef.current = null;
        dirtyRef.current = false;
        redraw();
        notify();
      },
      undo: () => {
        if (!strokesRef.current.length) return;
        strokesRef.current.pop();
        dirtyRef.current = true;
        redraw();
        notify();
      },
      hasNewInk: () => dirtyRef.current,
      markClean: () => {
        dirtyRef.current = false;
        notify();
      },
    }),
    [redraw, notify],
  );

  return (
    <div
      ref={containerRef}
      className={cn("relative h-full w-full overflow-hidden", className)}
    >
      <canvas
        ref={canvasRef}
        aria-label="Handwriting canvas"
        className={cn(
          "absolute inset-0 touch-none select-none",
          tool === "eraser" ? "cursor-cell" : "cursor-crosshair",
        )}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endStroke}
        onPointerCancel={endStroke}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}
