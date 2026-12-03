import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { broadcast, state, toSummary } from '../state.js';
import type { Box, Bubble, PageRecord, SourceLang } from '../types.js';
import { nextPageIndex, processPage, rerenderPage, retranslatePage } from '../pipeline/index.js';
import { decodeImage, dropCachedImage } from '../pipeline/renderer.js';

export const translateRouter = Router();

const LANGS: SourceLang[] = ['auto', 'spa', 'eng', 'jpn', 'chi_sim', 'kor'];

function toDataUrl(b64: string): string {
  if (b64.startsWith('data:')) return b64;
  // Sniff the format from the magic bytes
  const head = b64.slice(0, 16);
  const mime = head.startsWith('/9j/')
    ? 'image/jpeg'
    : head.startsWith('iVBOR')
      ? 'image/png'
      : head.startsWith('UklGR')
        ? 'image/webp'
        : head.startsWith('R0lGOD')
          ? 'image/gif'
          : 'image/jpeg';
  return `data:${mime};base64,${b64}`;
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const sanitizeBox = (b: Partial<Box> | undefined, fallback?: Box): Box => ({
  x: num(b?.x, fallback?.x ?? 0),
  y: num(b?.y, fallback?.y ?? 0),
  w: Math.max(1, num(b?.w, fallback?.w ?? 1)),
  h: Math.max(1, num(b?.h, fallback?.h ?? 1)),
});

function sanitizeBubbles(input: unknown): Bubble[] {
  if (!Array.isArray(input)) throw new Error('bubbles must be an array');
  return input.map((raw, i) => {
    const b = raw as Partial<Bubble>;
    const box = sanitizeBox(b.box);
    return {
      id: num(b.id, i + 1),
      box,
      textBox: sanitizeBox(b.textBox, box),
      originalText: String(b.originalText ?? ''),
      translatedText: String(b.translatedText ?? ''),
      fontSize: typeof b.fontSize === 'number' && b.fontSize > 0 ? Math.min(200, b.fontSize) : null,
      color: typeof b.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(b.color) ? b.color : null,
      bgColor: typeof b.bgColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(b.bgColor) ? b.bgColor : null,
      stroke: !!b.stroke,
      hidden: !!b.hidden,
    };
  });
}

const getPage = (req: Request, res: Response): PageRecord | undefined => {
  const id = String(req.body?.pageId ?? req.params.id ?? '');
  const page = state.pages.get(id);
  if (!page) res.status(404).json({ error: `Page "${id}" not found` });
  return page;
};

const pageResponse = (p: PageRecord) => ({
  pageId: p.pageId,
  status: p.status,
  error: p.error,
  translatedBase64: p.translatedBase64,
  bubbles: p.bubbles,
  updatedAt: p.updatedAt,
});

/**
 * POST /api/translate-page
 * body: { pageId?, chapterTitle?, imageBase64, sourceLang?, sourceUrl?, source?, force?, wait? }
 * - wait (default true): respond after the pipeline finishes (userscript).
 *   wait=false responds 202 immediately; progress arrives via WebSocket (Web UI uploads).
 */
translateRouter.post('/translate-page', async (req, res) => {
  try {
    const body = req.body ?? {};
    if (typeof body.imageBase64 !== 'string' || body.imageBase64.length < 100) {
      return res.status(400).json({ error: 'imageBase64 is required' });
    }
    const pageId: string =
      typeof body.pageId === 'string' && body.pageId
        ? body.pageId.slice(0, 120)
        : 'p_' + crypto.createHash('sha1').update(body.imageBase64).digest('hex').slice(0, 16);
    const wait = body.wait !== false;
    const existing = state.pages.get(pageId);

    // Cache hit – the same page was already translated (e.g. user scrolled back)
    if (existing && !body.force) {
      if (existing.status === 'done' || !wait) return res.json(pageResponse(existing));
      if (existing.status !== 'error') {
        // still processing – wait for it to finish
        const done = await new Promise<PageRecord>((resolve) => {
          const iv = setInterval(() => {
            if (existing.status === 'done' || existing.status === 'error') {
              clearInterval(iv);
              resolve(existing);
            }
          }, 300);
        });
        return res.json(pageResponse(done));
      }
    }

    const originalBase64 = toDataUrl(body.imageBase64);
    const img = await decodeImage(originalBase64);
    dropCachedImage(pageId);
    const sourceLang: SourceLang = LANGS.includes(body.sourceLang) ? body.sourceLang : state.config.sourceLang;
    const now = Date.now();
    const page: PageRecord = {
      pageId,
      chapterTitle: String(body.chapterTitle ?? 'Không tên').slice(0, 200),
      sourceLang,
      source: body.source === 'upload' ? 'upload' : 'userscript',
      sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : undefined,
      index: existing?.index ?? (typeof body.index === 'number' ? body.index : nextPageIndex()),
      status: 'queued',
      width: img.width,
      height: img.height,
      originalBase64,
      translatedBase64: null,
      bubbles: [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    state.pages.set(pageId, page);
    broadcast({ type: 'PAGE_STATUS', pageId, status: 'queued', page: toSummary(page) });

    const job = processPage(page);
    if (!wait) return res.status(202).json({ pageId, status: 'queued' });
    await job;
    if (page.status === 'error') return res.status(500).json(pageResponse(page));
    return res.json(pageResponse(page));
  } catch (err) {
    console.error('[translate-page]', err);
    res.status(500).json({ error: (err as Error).message });
  }
});

/** POST /api/rerender-page { pageId, bubbles } – redraw from the original with edited bubbles */
translateRouter.post('/rerender-page', async (req, res) => {
  const page = getPage(req, res);
  if (!page) return;
  try {
    const bubbles = sanitizeBubbles(req.body.bubbles);
    const result = await rerenderPage(page, bubbles);
    res.json({ pageId: page.pageId, translatedBase64: result.dataUrl, bubbles: page.bubbles, ms: Math.round(result.ms) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

/** POST /api/retranslate-page { pageId, bubbles? } – translate again (optionally with edited source text) */
translateRouter.post('/retranslate-page', async (req, res) => {
  const page = getPage(req, res);
  if (!page) return;
  try {
    if (req.body.bubbles) page.bubbles = sanitizeBubbles(req.body.bubbles);
    await retranslatePage(page);
    res.json(pageResponse(page));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

/** POST /api/redetect-page { pageId, sourceLang? } – run the whole pipeline again (OCR included) */
translateRouter.post('/redetect-page', async (req, res) => {
  const page = getPage(req, res);
  if (!page) return;
  if (LANGS.includes(req.body.sourceLang)) page.sourceLang = req.body.sourceLang;
  page.status = 'queued';
  processPage(page);
  res.status(202).json({ pageId: page.pageId, status: 'queued' });
});

/** GET /api/pages – summaries (no image data) */
translateRouter.get('/pages', (_req, res) => {
  res.json([...state.pages.values()].map(toSummary));
});

/** GET /api/pages/:id – full record with images */
translateRouter.get('/pages/:id', (req, res) => {
  const page = getPage(req, res);
  if (page) res.json(page);
});

translateRouter.delete('/pages/:id', (req, res) => {
  const page = getPage(req, res);
  if (!page) return;
  state.pages.delete(page.pageId);
  dropCachedImage(page.pageId);
  broadcast({ type: 'PAGE_DELETED', pageId: page.pageId });
  res.json({ ok: true });
});

translateRouter.delete('/pages', (_req, res) => {
  state.pages.clear();
  state.pageCounter = 0;
  dropCachedImage();
  broadcast({ type: 'PAGES_CLEARED' });
  res.json({ ok: true });
});

/**
 * GET /api/updates?since=<ms>&ids=a,b,c
 * Lightweight polling endpoint for the userscript (page CSPs often block WebSockets):
 * returns translated images updated after `since` (e.g. edited in the Web UI).
 */
translateRouter.get('/updates', (req, res) => {
  const since = Number(req.query.since ?? 0) || 0;
  const ids = typeof req.query.ids === 'string' && req.query.ids ? new Set(req.query.ids.split(',')) : null;
  const updates = [...state.pages.values()]
    .filter((p) => p.status === 'done' && p.updatedAt > since && p.translatedBase64 && (!ids || ids.has(p.pageId)))
    .map((p) => ({ pageId: p.pageId, sourceUrl: p.sourceUrl, translatedBase64: p.translatedBase64, updatedAt: p.updatedAt }));
  res.json({ now: Date.now(), updates });
});
