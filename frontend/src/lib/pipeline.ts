import type { Bubble, ClientPage, PageStatus, SourceLang } from '../types';
import { detectBubbles } from './ocr';
import { decodeImage, dropCachedImage, ensureFont, getCachedImage, renderPage } from './renderer';
import { getSettings } from './settings';
import { store } from './store';
import { translateBubbles } from './translator';

// ---------------------------------------------------------------------------
// Concurrency limit for full page pipelines
// ---------------------------------------------------------------------------
let running = 0;
const waiters: Array<() => void> = [];
async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  while (running >= Math.max(1, getSettings().maxConcurrentPages)) {
    await new Promise<void>((r) => waiters.push(r));
  }
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiters.shift()?.();
  }
}

// ---------------------------------------------------------------------------
// "Page rendered" event – the userscript bridge listens to push images back
// ---------------------------------------------------------------------------
type RenderedListener = (page: ClientPage) => void;
const renderedListeners = new Set<RenderedListener>();
export function onPageRendered(fn: RenderedListener) {
  renderedListeners.add(fn);
  return () => renderedListeners.delete(fn);
}
const emitRendered = (id: string) => {
  const p = store.get(id);
  if (p) renderedListeners.forEach((l) => l(p));
};

const setStatus = (id: string, status: PageStatus, error?: string) => store.patch(id, { status, error });

/** Wait until a page reaches done/error. */
function waitFinished(id: string): Promise<ClientPage> {
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      const p = store.get(id);
      if (!p || p.status === 'done' || p.status === 'error') {
        clearInterval(iv);
        resolve(p!);
      }
    }, 250);
  });
}

function hashString(s: string): string {
  // FNV-1a over a sample of the string – fast and good enough for page ids
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(s.length / 4096));
  for (let i = 0; i < s.length; i += step) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0') + s.length.toString(16);
}

export interface AddPageInput {
  imageBase64: string;
  chapterTitle?: string;
  sourceLang?: SourceLang;
  index?: number;
  pageId?: string;
  source?: 'userscript' | 'upload';
  sourceUrl?: string;
  force?: boolean;
}

let pageCounter = 0;

/** Add a page and run OCR → translation → typesetting. Resolves when finished. */
export async function addPage(input: AddPageInput): Promise<ClientPage> {
  const pageId = input.pageId || 'p_' + hashString(input.imageBase64);
  const existing = store.get(pageId);
  if (existing && !input.force && existing.status !== 'error') {
    return existing.status === 'done' ? existing : waitFinished(pageId);
  }

  const img = await decodeImage(input.imageBase64);
  dropCachedImage(pageId);
  const now = Date.now();
  store.set({
    pageId,
    chapterTitle: (input.chapterTitle || 'Không tên').slice(0, 200),
    sourceLang: input.sourceLang ?? getSettings().sourceLang,
    source: input.source ?? 'upload',
    sourceUrl: input.sourceUrl,
    index: existing?.index ?? input.index ?? ++pageCounter,
    status: 'queued',
    width: img.naturalWidth,
    height: img.naturalHeight,
    originalBase64: input.imageBase64,
    translatedBase64: null,
    bubbles: [],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
  await processPage(pageId);
  return store.get(pageId)!;
}

async function processPage(pageId: string) {
  return withSlot(async () => {
    const page = store.get(pageId);
    if (!page) return;
    try {
      const [img] = await Promise.all([getCachedImage(pageId, page.originalBase64), ensureFont()]);

      setStatus(pageId, 'ocr');
      const detected = await detectBubbles(img, page.sourceLang);

      setStatus(pageId, 'translating');
      const bubbles: Bubble[] = detected.map((d, i) => ({
        id: i + 1,
        box: d.box,
        textBox: d.textBox ? { ...d.textBox } : { ...d.box },
        originalText: d.text,
        translatedText: '',
        fontSize: null,
        color: null,
        bgColor: null,
        stroke: false,
        hidden: false,
      }));
      const translations = await translateBubbles(
        bubbles.map((b) => ({ id: b.id, text: b.originalText })),
        { sourceLang: page.sourceLang, chapterTitle: page.chapterTitle },
      );
      for (const b of bubbles) {
        b.translatedText = translations.get(b.id) ?? '';
        if (!b.translatedText) b.hidden = true; // model judged it as noise → keep the art
      }

      setStatus(pageId, 'rendering');
      const result = renderPage(img, bubbles);
      store.patch(pageId, { bubbles: result.bubbles, translatedBase64: result.dataUrl, status: 'done', error: undefined });
      emitRendered(pageId);
    } catch (err) {
      console.error('[pipeline]', err);
      setStatus(pageId, 'error', (err as Error).message ?? String(err));
    }
  });
}

/** Re-translate existing bubbles (keeps boxes and edited source text). */
export async function retranslatePage(pageId: string, bubbles?: Bubble[]): Promise<ClientPage | undefined> {
  if (bubbles) store.patch(pageId, { bubbles });
  await withSlot(async () => {
    const page = store.get(pageId);
    if (!page) return;
    try {
      const img = await getCachedImage(pageId, page.originalBase64);
      setStatus(pageId, 'translating');
      const translations = await translateBubbles(
        page.bubbles.map((b) => ({ id: b.id, text: b.originalText })),
        { sourceLang: page.sourceLang, chapterTitle: page.chapterTitle },
      );
      const next = page.bubbles.map((b) => {
        const t = translations.get(b.id);
        return t !== undefined ? { ...b, translatedText: t } : b;
      });
      await ensureFont();
      const result = renderPage(img, next);
      store.patch(pageId, { bubbles: result.bubbles, translatedBase64: result.dataUrl, status: 'done', error: undefined });
      emitRendered(pageId);
    } catch (err) {
      setStatus(pageId, 'error', (err as Error).message);
    }
  });
  return store.get(pageId);
}

/** Run the whole pipeline again, OCR included. */
export function redetectPage(pageId: string, sourceLang?: SourceLang) {
  const page = store.get(pageId);
  if (!page) return;
  store.patch(pageId, { status: 'queued', sourceLang: sourceLang ?? page.sourceLang });
  void processPage(pageId);
}

/** Fast re-render after edits in the bubble editor. */
export async function rerenderPage(pageId: string, bubbles: Bubble[]) {
  const page = store.get(pageId);
  if (!page) throw new Error('Trang không còn tồn tại');
  const [img] = await Promise.all([getCachedImage(pageId, page.originalBase64), ensureFont()]);
  const result = renderPage(img, bubbles);
  store.patch(pageId, { bubbles: result.bubbles, translatedBase64: result.dataUrl, status: 'done', error: undefined });
  emitRendered(pageId);
  return result;
}

export function deletePage(pageId: string) {
  store.remove(pageId);
  dropCachedImage(pageId);
}

export function clearPages() {
  store.clear();
  dropCachedImage();
  pageCounter = 0;
}
