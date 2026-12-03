import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, type Image } from '@napi-rs/canvas';
import { createWorker, PSM, type Worker, type Line } from 'tesseract.js';
import { BACKEND_ROOT, state } from '../state.js';
import type { Box, SourceLang } from '../types.js';
import { chatJson, LANG_NAMES } from './translator.js';

export interface OcrBubble {
  box: Box;
  text: string;
  /** Suggested typesetting area (e.g. the inner rectangle of the detected speech bubble) */
  textBox?: Box;
}

interface OcrLine {
  box: Box;
  text: string;
  confidence: number;
}

// ---------------------------------------------------------------------------
// Tesseract worker cache (one worker per language set, created lazily)
// ---------------------------------------------------------------------------
const LANG_SETS: Record<SourceLang, string[]> = {
  auto: ['eng', 'spa'],
  eng: ['eng'],
  spa: ['spa'],
  jpn: ['jpn_vert', 'jpn'],
  chi_sim: ['chi_sim', 'chi_sim_vert'],
  kor: ['kor'],
};

/** Downloaded *.traineddata files are cached here so the CDN is hit only once per language. */
const TESS_CACHE = path.join(BACKEND_ROOT, 'data', 'tessdata');

const workers = new Map<string, Promise<Worker>>();
// tesseract workers process one job at a time; serialize calls per worker
const workerLocks = new Map<string, Promise<unknown>>();

function getWorker(lang: SourceLang): { key: string; worker: Promise<Worker> } {
  const langs = LANG_SETS[lang] ?? LANG_SETS.auto;
  const key = langs.join('+');
  if (!workers.has(key)) {
    console.log(`[ocr] Loading tesseract worker for "${key}" (first run downloads language data)…`);
    const p = (async () => {
      fs.mkdirSync(TESS_CACHE, { recursive: true });
      const w = await createWorker(langs, 1, {
        cachePath: TESS_CACHE,
        // Optional offline mode: point TESSDATA_PATH at a folder containing <lang>.traineddata(.gz)
        ...(process.env.TESSDATA_PATH ? { langPath: process.env.TESSDATA_PATH, gzip: false } : {}),
        // Without an errorHandler tesseract.js throws inside the worker and crashes the server
        errorHandler: (e: unknown) => console.error('[ocr] tesseract error:', e),
      });
      await w.setParameters({
        tessedit_pageseg_mode: PSM.SPARSE_TEXT,
        preserve_interword_spaces: '1',
      });
      console.log(`[ocr] Worker "${key}" ready`);
      return w;
    })();
    p.catch(() => workers.delete(key));
    workers.set(key, p);
  }
  return { key, worker: workers.get(key)! };
}

async function runLocked<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = workerLocks.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  workerLocks.set(key, next);
  return next;
}

export async function terminateOcrWorkers() {
  for (const p of workers.values()) {
    try {
      await (await p).terminate();
    } catch {
      /* ignore */
    }
  }
  workers.clear();
}

// ---------------------------------------------------------------------------
// Pre-processing: grayscale + contrast + upscale small pages (helps tesseract a lot)
// ---------------------------------------------------------------------------
const ocrScale = (img: Image) => Math.min(2.5, Math.max(1, 1800 / img.width));

function toGrayContrast(px: Uint8ClampedArray) {
  for (let i = 0; i < px.length; i += 4) {
    let g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    g = (g - 128) * 1.35 + 128; // mild contrast boost
    g = g < 0 ? 0 : g > 255 ? 255 : g;
    px[i] = px[i + 1] = px[i + 2] = g;
  }
}

/** Full-page image for the sparse pass; already-detected bubble regions are blanked out. */
function preprocessPage(img: Image, blank: Box[]): { buffer: Buffer; scale: number } {
  const scale = ocrScale(img);
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  ctx.fillStyle = '#ffffff';
  for (const b of blank) ctx.fillRect(b.x * scale, b.y * scale, b.w * scale, b.h * scale);
  const data = ctx.getImageData(0, 0, w, h);
  toGrayContrast(data.data);
  ctx.putImageData(data, 0, 0);
  return { buffer: canvas.toBuffer('image/png'), scale };
}

// ---------------------------------------------------------------------------
// Speech-bubble region detection.
// Tesseract struggles on full manga pages (screentones, hatching, art). Instead we
// find bright, compact connected regions (= speech bubbles), mask everything
// outside each region to white, and OCR the regions one by one.
// ---------------------------------------------------------------------------
interface Region {
  /** bbox in original image pixels */
  box: Box;
  /** per-row [minX, maxX] span of the region in analysis pixels (fills text holes) */
  spans: Int32Array;
  ay: number;
  ax: number;
  aScale: number;
}

function detectBubbleRegions(img: Image): Region[] {
  const aScale = Math.min(1, 1000 / img.width);
  const aw = Math.max(1, Math.round(img.width * aScale));
  const ah = Math.max(1, Math.round(img.height * aScale));
  const c = createCanvas(aw, ah);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, aw, ah);
  const px = ctx.getImageData(0, 0, aw, ah).data;

  const N = aw * ah;
  const white = new Uint8Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    white[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2] > 225 ? 1 : 0;
  }

  const label = new Int32Array(N).fill(-1);
  const queue = new Int32Array(N);
  const regions: Region[] = [];
  const minArea = Math.max(350, N * 0.0015);
  const maxArea = N * 0.3;

  for (let start = 0; start < N; start++) {
    if (!white[start] || label[start] !== -1) continue;
    // BFS flood fill (4-connectivity)
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    label[start] = start;
    let area = 0;
    let x0 = aw, y0 = ah, x1 = 0, y1 = 0;
    while (head < tail) {
      const p = queue[head++];
      area++;
      const x = p % aw;
      const y = (p - x) / aw;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && white[p - 1] && label[p - 1] === -1) { label[p - 1] = start; queue[tail++] = p - 1; }
      if (x < aw - 1 && white[p + 1] && label[p + 1] === -1) { label[p + 1] = start; queue[tail++] = p + 1; }
      if (y > 0 && white[p - aw] && label[p - aw] === -1) { label[p - aw] = start; queue[tail++] = p - aw; }
      if (y < ah - 1 && white[p + aw] && label[p + aw] === -1) { label[p + aw] = start; queue[tail++] = p + aw; }
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (area < minArea || area > maxArea || bw < 18 || bh < 14) continue;
    const fill = area / (bw * bh);
    if (fill < 0.4) continue; // gutters / irregular background shapes
    const touches = +(x0 === 0) + +(y0 === 0) + +(x1 === aw - 1) + +(y1 === ah - 1);
    if (touches >= 2) continue; // page margin / background

    // Row spans (fill text holes inside the bubble)
    const spans = new Int32Array(bh * 2).fill(-1);
    for (let y = y0; y <= y1; y++) {
      let mn = -1, mx = -1;
      const row = y * aw;
      for (let x = x0; x <= x1; x++) {
        if (label[row + x] === start) {
          if (mn === -1) mn = x;
          mx = x;
        }
      }
      spans[(y - y0) * 2] = mn;
      spans[(y - y0) * 2 + 1] = mx;
    }
    regions.push({
      box: { x: x0 / aScale, y: y0 / aScale, w: bw / aScale, h: bh / aScale },
      spans,
      ax: x0,
      ay: y0,
      aScale,
    });
    if (regions.length >= 80) break;
  }
  return regions;
}

/** Crop a region, whiten everything outside the bubble shape, upscale for OCR. */
function regionCrop(img: Image, r: Region): { buffer: Buffer; scale: number; ox: number; oy: number } {
  const scale = ocrScale(img);
  const ox = Math.max(0, Math.floor(r.box.x));
  const oy = Math.max(0, Math.floor(r.box.y));
  const cw = Math.min(img.width - ox, Math.ceil(r.box.w));
  const ch = Math.min(img.height - oy, Math.ceil(r.box.h));
  const w = Math.max(1, Math.round(cw * scale));
  const h = Math.max(1, Math.round(ch * scale));
  const canvas = createCanvas(w + 20, h + 20); // white border helps tesseract
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w + 20, h + 20);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, ox, oy, cw, ch, 10, 10, w, h);
  const data = ctx.getImageData(0, 0, w + 20, h + 20);
  const px = data.data;
  const rows = r.spans.length / 2;
  const k = r.aScale * (1 / scale); // crop px → analysis px
  for (let y = 0; y < h; y++) {
    const ay = Math.floor((oy + y / scale) * r.aScale) - r.ay;
    const mn = ay >= 0 && ay < rows ? r.spans[ay * 2] : -1;
    const mx = ay >= 0 && ay < rows ? r.spans[ay * 2 + 1] : -1;
    for (let x = 0; x < w; x++) {
      const axp = Math.floor(ox * r.aScale + x * k);
      if (mn === -1 || axp < mn || axp > mx) {
        const i = ((y + 10) * (w + 20) + (x + 10)) * 4;
        px[i] = px[i + 1] = px[i + 2] = 255;
      }
    }
  }
  toGrayContrast(px);
  ctx.putImageData(data, 0, 0);
  return { buffer: canvas.toBuffer('image/png'), scale, ox: ox - 10 / scale, oy: oy - 10 / scale };
}

const LETTER_RE = /\p{L}/gu;
const CJK_RE = /[぀-ヿ㐀-鿿가-힯]/;

function isPlausibleText(text: string, conf: number, minConf: number): boolean {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return false;
  const letters = (t.match(LETTER_RE) ?? []).length;
  if (CJK_RE.test(t)) return letters >= 1 && conf >= minConf - 15;
  if (letters < 2) return false;
  const nonSpace = t.replace(/\s/g, '').length;
  if (letters / nonSpace < 0.55) return false; // mostly symbols → noise
  return conf >= minConf;
}

// ---------------------------------------------------------------------------
// Bubble clustering: union-find over line boxes that are close to each other
// ---------------------------------------------------------------------------
export function clusterLines(lines: OcrLine[], vertical: boolean): OcrBubble[] {
  const n = lines.length;
  const parent = lines.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = lines[i].box;
      const b = lines[j].box;
      // "Line size" = height for horizontal text, width for vertical columns
      const sa = vertical ? a.w : a.h;
      const sb = vertical ? b.w : b.h;
      const size = Math.min(sa, sb);
      // Similar font size is a strong hint the lines belong to the same bubble
      if (Math.max(sa, sb) / Math.max(1, size) > 2.2) continue;

      const gapX = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
      const gapY = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
      const near = vertical
        ? gapX <= size * 0.9 && gapY <= size * 1.2
        : gapY <= size * 0.9 && gapX <= size * 1.0;
      // Horizontal text in the same bubble also needs some horizontal overlap / centering
      if (near && !vertical) {
        const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const centerDist = Math.abs(a.x + a.w / 2 - (b.x + b.w / 2));
        if (overlap < -size && centerDist > Math.max(a.w, b.w)) continue;
      }
      if (near) union(i, j);
    }
  }

  const groups = new Map<number, OcrLine[]>();
  lines.forEach((l, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(l);
  });

  const bubbles: OcrBubble[] = [];
  for (const g of groups.values()) {
    const x0 = Math.min(...g.map((l) => l.box.x));
    const y0 = Math.min(...g.map((l) => l.box.y));
    const x1 = Math.max(...g.map((l) => l.box.x + l.box.w));
    const y1 = Math.max(...g.map((l) => l.box.y + l.box.h));
    const ordered = vertical
      ? [...g].sort((a, b) => b.box.x - a.box.x) // vertical CJK: right → left columns
      : [...g].sort((a, b) => a.box.y - b.box.y);
    let text = vertical
      ? ordered.map((l) => l.text.replace(/\s+/g, '')).join('')
      : ordered.map((l) => l.text.trim()).join(' ');
    text = text
      .replace(/(\p{L})-\s+(\p{L})/gu, '$1$2') // join hyphenated line breaks
      .replace(/\s+/g, ' ')
      .trim();
    bubbles.push({ box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, text });
  }
  return bubbles;
}

/** Sort bubbles in reading order. Manga (jpn) reads right → left. */
export function readingOrder<T extends { box: Box }>(items: T[], imgHeight: number, rtl: boolean): T[] {
  const band = Math.max(40, imgHeight * 0.06);
  return [...items].sort((a, b) => {
    const ra = Math.floor((a.box.y + a.box.h / 2) / band);
    const rb = Math.floor((b.box.y + b.box.h / 2) / band);
    if (ra !== rb) return ra - rb;
    return rtl ? b.box.x - a.box.x : a.box.x - b.box.x;
  });
}

function linesFromResult(
  blocks: Array<{ paragraphs?: Array<{ lines?: Line[] }> }> | null | undefined,
  scale: number,
  ox: number,
  oy: number,
): Array<Line & { box: Box }> {
  const out: Array<Line & { box: Box }> = [];
  for (const block of blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const { x0, y0, x1, y1 } = line.bbox;
        out.push({ ...line, box: { x: ox + x0 / scale, y: oy + y0 / scale, w: (x1 - x0) / scale, h: (y1 - y0) / scale } });
      }
    }
  }
  return out;
}

async function tesseractOcr(img: Image, lang: SourceLang): Promise<OcrBubble[]> {
  const { key, worker } = getWorker(lang);
  const w = await worker;
  const minConf = state.config.ocrMinConfidence;
  const bubbles: OcrBubble[] = [];
  const vertical = lang === 'jpn';

  // Pass 1 – OCR each detected speech-bubble region (masked crop, single text block)
  const regions = detectBubbleRegions(img);
  const textRegions: Box[] = [];
  await runLocked(key, async () => {
    await w.setParameters({ tessedit_pageseg_mode: vertical ? PSM.SINGLE_BLOCK_VERT_TEXT : PSM.SINGLE_BLOCK });
    for (const r of regions) {
      const crop = regionCrop(img, r);
      const res = await w.recognize(crop.buffer, {}, { blocks: true });
      const lines: OcrLine[] = [];
      for (const l of linesFromResult(res.data.blocks, crop.scale, crop.ox, crop.oy)) {
        if (l.box.h < 5 || l.box.w < 5) continue;
        if (!isPlausibleText(l.text, l.confidence, minConf - 10)) continue;
        lines.push({ box: l.box, text: l.text.trim(), confidence: l.confidence });
      }
      if (lines.length === 0) continue;
      textRegions.push(r.box);
      const clusters = clusterLines(lines, vertical);
      if (clusters.length === 1) {
        // One text block in this bubble → let the Vietnamese use the bubble's inner rectangle
        const b = clusters[0];
        const inner = { x: r.box.x + r.box.w * 0.15, y: r.box.y + r.box.h * 0.15, w: r.box.w * 0.7, h: r.box.h * 0.7 };
        const x0 = Math.min(inner.x, b.box.x), y0 = Math.min(inner.y, b.box.y);
        const x1 = Math.max(inner.x + inner.w, b.box.x + b.box.w), y1 = Math.max(inner.y + inner.h, b.box.y + b.box.h);
        b.textBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }
      bubbles.push(...clusters);
    }
  });

  // Pass 2 – sparse OCR on the rest of the page (captions, text over art, borderless bubbles)
  const page = preprocessPage(img, textRegions);
  const result = await runLocked(key, async () => {
    await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    return w.recognize(page.buffer, {}, { blocks: true });
  });
  const extra: OcrLine[] = [];
  for (const l of linesFromResult(result.data.blocks, page.scale, 0, 0)) {
    const box = l.box;
    if (box.h < 6 || box.w < 6) continue;
    if (box.h > img.height * 0.2 || box.w > img.width * 0.9) continue; // giant junk region
    // Stricter on free text: art produces lots of confident-looking garbage
    if (!isPlausibleText(l.text, l.confidence, minConf + 10)) continue;
    extra.push({ box, text: l.text.trim(), confidence: l.confidence });
  }
  const extraVertical = vertical || (extra.length > 0 && extra.filter((l) => l.box.h > l.box.w * 2.5).length > extra.length * 0.6);
  bubbles.push(...clusterLines(extra, extraVertical));

  console.log(`[ocr] ${regions.length} bubble regions, ${textRegions.length} with text, ${extra.length} free lines`);
  return bubbles;
}

// ---------------------------------------------------------------------------
// Vision fallback: ask a vision LLM (Groq llama-4-scout / Ollama qwen2.5vl) for text + boxes
// ---------------------------------------------------------------------------
async function visionOcr(img: Image, lang: SourceLang): Promise<OcrBubble[]> {
  const maxSide = 1280;
  const s = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.round(img.width * s);
  const h = Math.round(img.height * s);
  const c = createCanvas(w, h);
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  const dataUrl = `data:image/jpeg;base64,${c.toBuffer('image/jpeg', 85).toString('base64')}`;

  const cfg = state.config;
  const model = cfg.provider === 'groq' ? cfg.groqVisionModel : cfg.ollamaVisionModel;
  const prompt =
    `Find every speech bubble, caption and text box on this comic page (language: ${LANG_NAMES[lang]}). ` +
    'For each one return the exact transcribed text and a tight bounding box around the TEXT (not the whole bubble) ' +
    'as [x0, y0, x1, y1] in normalized coordinates from 0 to 1000 relative to the image width/height. ' +
    'Skip page numbers, watermarks and website URLs. ' +
    'Reply ONLY with JSON: {"bubbles":[{"text":"...","box":[x0,y0,x1,y1]}]}';

  const reply = await chatJson<{ bubbles?: Array<{ text: string; box: number[] }> }>(
    [{ role: 'user', content: prompt, images: [dataUrl] }],
    { model, temperature: 0.1, timeoutMs: 180_000 },
  );

  const out: OcrBubble[] = [];
  for (const b of reply.bubbles ?? []) {
    if (!b?.text || !Array.isArray(b.box) || b.box.length !== 4) continue;
    const [x0, y0, x1, y1] = b.box.map(Number);
    if ([x0, y0, x1, y1].some((v) => !Number.isFinite(v))) continue;
    // Some models answer in pixels of the (downscaled) image instead of 0..1000 – detect that
    const looksPixel = Math.max(x0, y0, x1, y1) > 1000;
    const fx = looksPixel ? 1 / s : img.width / 1000;
    const fy = looksPixel ? 1 / s : img.height / 1000;
    const box = { x: x0 * fx, y: y0 * fy, w: (x1 - x0) * fx, h: (y1 - y0) * fy };
    if (box.w > 4 && box.h > 4) out.push({ box, text: b.text.trim() });
  }
  return out;
}

export async function detectBubbles(img: Image, lang: SourceLang): Promise<OcrBubble[]> {
  let bubbles: OcrBubble[];
  if (state.config.ocrEngine === 'vision') {
    try {
      bubbles = await visionOcr(img, lang);
    } catch (err) {
      console.warn('[ocr] Vision OCR failed, falling back to tesseract:', (err as Error).message);
      bubbles = await tesseractOcr(img, lang);
    }
  } else {
    bubbles = await tesseractOcr(img, lang);
  }
  return readingOrder(bubbles, img.height, lang === 'jpn');
}
