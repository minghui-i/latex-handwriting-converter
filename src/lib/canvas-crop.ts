export type InkBounds = { x: number; y: number; width: number; height: number };

const ALPHA_THRESHOLD = 8;

/** Scans the canvas alpha channel for the tightest box containing ink. */
export function findInkBounds(canvas: HTMLCanvasElement): InkBounds | null {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] > ALPHA_THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < 0) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Crops the canvas to its ink plus padding and returns a PNG on a white
 * background (transparent PNGs render as black for some vision models).
 * Large crops are downscaled to keep the upload and token cost small.
 */
export async function cropCanvasToPng(
  canvas: HTMLCanvasElement,
  { padding = 24, maxSide = 1600 }: { padding?: number; maxSide?: number } = {},
): Promise<{ blob: Blob; width: number; height: number } | null> {
  const bounds = findInkBounds(canvas);
  if (!bounds) return null;

  const sx = Math.max(0, bounds.x - padding);
  const sy = Math.max(0, bounds.y - padding);
  const sw = Math.min(canvas.width, bounds.x + bounds.width + padding) - sx;
  const sh = Math.min(canvas.height, bounds.y + bounds.height + padding) - sy;

  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(sw * scale));
  out.height = Math.max(1, Math.round(sh * scale));

  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);

  const blob = await new Promise<Blob | null>((resolve) =>
    out.toBlob(resolve, "image/png"),
  );
  if (!blob) return null;
  return { blob, width: out.width, height: out.height };
}
