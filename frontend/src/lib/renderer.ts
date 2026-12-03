import type { Box, Bubble } from '../types';

// ---------------------------------------------------------------------------
// Font – public/fonts/Inter-Bold.otf (has full Vietnamese glyphs). Replace the file
// or FONT_URL with any Vietnamese-capable font (e.g. a comic font) to change the look.
// ---------------------------------------------------------------------------
const FONT_FAMILY = 'MangaVI';
// BASE_URL keeps this working both at the domain root (local dev) and under
// a sub-path such as GitHub Pages (/local-manga-translator-ts/).
const FONT_URL = `${import.meta.env.BASE_URL}fonts/Inter-Bold.otf`;
let fontReady: Promise<void> | null = null;

export function ensureFont(): Promise<void> {
  if (!fontReady) {
    fontReady = new FontFace(FONT_FAMILY, `url(${FONT_URL})`, { weight: 'bold' })
      .load()
      .then((f) => {
        document.fonts.add(f);
      })
      .catch((err) => console.warn('Không tải được font, dùng font hệ thống', err));
  }
  return fontReady;
}

const fontSpec = (size: number) => `bold ${size}px ${FONT_FAMILY}, "Be Vietnam Pro", Arial, sans-serif`;

type Ctx = CanvasRenderingContext2D;

// ---------------------------------------------------------------------------
// Image decode cache – re-renders reuse the decoded original (keeps them < 50ms)
// ---------------------------------------------------------------------------
const imageCache = new Map<string, HTMLImageElement>();

export function decodeImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không đọc được ảnh'));
    img.src = src;
  });
}

export async function getCachedImage(pageId: string, src: string): Promise<HTMLImageElement> {
  let img = imageCache.get(pageId);
  if (!img) {
    img = await decodeImage(src);
    imageCache.set(pageId, img);
  }
  return img;
}

export function dropCachedImage(pageId?: string) {
  if (pageId) imageCache.delete(pageId);
  else imageCache.clear();
}

export function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { canvas: c, ctx: c.getContext('2d', { willReadFrequently: true })! };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function toHex(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

function hexToRgb(hex: string): [number, number, number] {
  const m = hex.replace('#', '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const sameBox = (a: Box | undefined, b: Box) =>
  !a || (Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5);

const luminance =([r, g, b]: [number, number, number]) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Inpaint padding around the OCR text box (proportional to its size). */
function inflate(box: Box, imgW: number, imgH: number): Box {
  const pad = clamp(Math.min(box.w, box.h) * 0.12, 3, 14);
  const x = clamp(box.x - pad, 0, imgW);
  const y = clamp(box.y - pad, 0, imgH);
  return { x, y, w: clamp(box.w + pad * 2, 1, imgW - x), h: clamp(box.h + pad * 2, 1, imgH - y) };
}

/**
 * Sample the background colour in a ring just outside the inpaint box.
 * Uses the per-channel median of the brightest 60% of pixels, which ignores
 * bubble outlines and stray ink while still adapting to tinted bubbles.
 */
function sampleBackground(ctx: Ctx, box: Box, imgW: number, imgH: number): string {
  const ring = clamp(Math.min(box.w, box.h) * 0.08, 2, 6);
  const x0 = Math.floor(clamp(box.x - ring, 0, imgW - 1));
  const y0 = Math.floor(clamp(box.y - ring, 0, imgH - 1));
  const x1 = Math.ceil(clamp(box.x + box.w + ring, 1, imgW));
  const y1 = Math.ceil(clamp(box.y + box.h + ring, 1, imgH));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return '#ffffff';
  const data = ctx.getImageData(x0, y0, w, h).data;

  const samples: Array<[number, number, number, number]> = [];
  const inner = { x0: box.x - x0, y0: box.y - y0, x1: box.x + box.w - x0, y1: box.y + box.h - y0 };
  const step = Math.max(1, Math.floor(Math.max(w, h) / 200));
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      if (x >= inner.x0 && x < inner.x1 && y >= inner.y0 && y < inner.y1) continue; // only the ring
      const i = (y * w + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      samples.push([r, g, b, 0.299 * r + 0.587 * g + 0.114 * b]);
    }
  }
  if (samples.length === 0) return '#ffffff';
  samples.sort((a, b) => b[3] - a[3]);
  const kept = samples.slice(0, Math.max(1, Math.floor(samples.length * 0.6)));
  const median = (ch: 0 | 1 | 2) => {
    const vals = kept.map((s) => s[ch]).sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)];
  };
  return toHex(median(0), median(1), median(2));
}

function roundRect(ctx: Ctx, b: Box, r: number) {
  const rr = Math.min(r, b.w / 2, b.h / 2);
  ctx.beginPath();
  ctx.moveTo(b.x + rr, b.y);
  ctx.arcTo(b.x + b.w, b.y, b.x + b.w, b.y + b.h, rr);
  ctx.arcTo(b.x + b.w, b.y + b.h, b.x, b.y + b.h, rr);
  ctx.arcTo(b.x, b.y + b.h, b.x, b.y, rr);
  ctx.arcTo(b.x, b.y, b.x + b.w, b.y, rr);
  ctx.closePath();
}

/** Greedy word wrap; words longer than the line are broken by characters. */
export function wrapText(ctx: Ctx, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = '';
    for (let word of words) {
      // Break very long words (or CJK runs) by characters
      while (ctx.measureText(word).width > maxWidth && word.length > 1) {
        let cut = word.length - 1;
        while (cut > 1 && ctx.measureText(word.slice(0, cut) + '-').width > maxWidth) cut--;
        if (line) {
          out.push(line);
          line = '';
        }
        out.push(word.slice(0, cut) + '-');
        word = word.slice(cut);
      }
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !line) line = candidate;
      else {
        out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

const LINE_HEIGHT = 1.18;

interface Fit {
  size: number;
  lines: string[];
}

/** Binary-search the largest font size whose wrapped text fits inside the box. */
export function fitText(ctx: Ctx, text: string, box: Box, fixedSize: number | null): Fit {
  const padX = Math.max(2, box.w * 0.04);
  const padY = Math.max(2, box.h * 0.04);
  const maxW = Math.max(10, box.w - padX * 2);
  const maxH = Math.max(10, box.h - padY * 2);

  if (fixedSize) {
    ctx.font = fontSpec(fixedSize);
    return { size: fixedSize, lines: wrapText(ctx, text, maxW) };
  }

  let lo = 8;
  let hi = clamp(Math.floor(Math.min(maxH, maxW * 0.6)), 9, 72);
  let best: Fit = { size: lo, lines: [] };
  ctx.font = fontSpec(lo);
  best.lines = wrapText(ctx, text, maxW);

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    ctx.font = fontSpec(mid);
    const lines = wrapText(ctx, text, maxW);
    const height = lines.length * mid * LINE_HEIGHT;
    const width = Math.max(...lines.map((l) => ctx.measureText(l).width));
    if (height <= maxH && width <= maxW + 0.5) {
      best = { size: mid, lines };
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Main render
// ---------------------------------------------------------------------------
export interface RenderResult {
  dataUrl: string;
  bubbles: Bubble[];
  ms: number;
}

export function renderPage(img: HTMLImageElement, bubbles: Bubble[], format: 'jpeg' | 'png' = 'jpeg'): RenderResult {
  const t0 = performance.now();
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const { canvas, ctx } = makeCanvas(W, H);
  ctx.drawImage(img, 0, 0);

  const visible = bubbles.filter((b) => !b.hidden && b.translatedText.trim());

  // Pass 1 – sample all background colours from the pristine image before painting anything
  const sampled = new Map<number, string>();
  for (const b of visible) {
    const area = inflate(b.box, W, H);
    sampled.set(b.id, sampleBackground(ctx, area, W, H));
  }

  // Pass 2 – inpaint (fill the original text area with the bubble colour)
  for (const b of visible) {
    const area = inflate(b.box, W, H);
    ctx.fillStyle = b.bgColor ?? sampled.get(b.id)!;
    roundRect(ctx, area, Math.min(area.w, area.h) * 0.25);
    ctx.fill();
  }

  // Pass 3 – typeset Vietnamese text
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const b of visible) {
    const bg = b.bgColor ?? sampled.get(b.id)!;
    // Vietnamese is usually longer than the source – allow the text area to use the inpainted padding
    const tb = sameBox(b.textBox, b.box) ? inflate(b.box, W, H) : b.textBox;
    const { size, lines } = fitText(ctx, b.translatedText.trim(), tb, b.fontSize);
    ctx.font = fontSpec(size);
    const color = b.color ?? (luminance(hexToRgb(bg)) > 140 ? '#111111' : '#ffffff');
    const lh = size * LINE_HEIGHT;
    const cx = tb.x + tb.w / 2;
    let y = tb.y + tb.h / 2 - ((lines.length - 1) * lh) / 2;

    for (const line of lines) {
      if (b.stroke) {
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(2, size * 0.2);
        ctx.strokeStyle = luminance(hexToRgb(color.length === 7 ? color : '#000000')) > 140 ? '#000000' : '#ffffff';
        ctx.strokeText(line, cx, y);
      }
      ctx.fillStyle = color;
      ctx.fillText(line, cx, y);
      y += lh;
    }
  }

  const dataUrl = format === 'png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.92);
  const out = bubbles.map((b) => (sampled.has(b.id) ? { ...b, sampledBg: sampled.get(b.id) } : b));
  return { dataUrl, bubbles: out, ms: performance.now() - t0 };
}
