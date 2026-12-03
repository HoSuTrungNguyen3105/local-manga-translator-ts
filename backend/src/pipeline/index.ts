import { broadcast, state, toSummary, withPipelineSlot } from '../state.js';
import type { Bubble, PageRecord, PageStatus } from '../types.js';
import { detectBubbles } from './ocr.js';
import { getCachedImage, renderPage } from './renderer.js';
import { translateBubbles } from './translator.js';

function setStatus(page: PageRecord, status: PageStatus, error?: string) {
  page.status = status;
  page.error = error;
  page.updatedAt = Date.now();
  broadcast({ type: 'PAGE_STATUS', pageId: page.pageId, status, error, page: toSummary(page) });
}

function emitTranslated(page: PageRecord) {
  broadcast({
    type: 'PAGE_TRANSLATED',
    pageId: page.pageId,
    page: toSummary(page),
    originalBase64: page.originalBase64,
    translatedBase64: page.translatedBase64!,
    bubbles: page.bubbles,
  });
}

/** Full pipeline: OCR → clustering → batch translation → inpaint + typeset. */
export async function processPage(page: PageRecord): Promise<PageRecord> {
  return withPipelineSlot(async () => {
    const t0 = Date.now();
    try {
      const img = await getCachedImage(page.pageId, page.originalBase64);

      setStatus(page, 'ocr');
      const detected = await detectBubbles(img, page.sourceLang);
      console.log(`[pipeline] ${page.pageId}: ${detected.length} bubbles detected`);

      setStatus(page, 'translating');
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
        // Empty translation = model judged it as noise → don't paint over the art
        if (!b.translatedText) b.hidden = true;
      }

      setStatus(page, 'rendering');
      const result = renderPage(img, bubbles);
      page.bubbles = result.bubbles;
      page.translatedBase64 = result.dataUrl;
      setStatus(page, 'done');
      emitTranslated(page);
      console.log(`[pipeline] ${page.pageId}: done in ${Date.now() - t0}ms`);
    } catch (err) {
      const msg = (err as Error).message ?? String(err);
      console.error(`[pipeline] ${page.pageId} failed:`, msg);
      setStatus(page, 'error', msg);
    }
    return page;
  });
}

/** Re-translate existing bubbles (keeps boxes and user-edited source text). */
export async function retranslatePage(page: PageRecord): Promise<PageRecord> {
  return withPipelineSlot(async () => {
    try {
      const img = await getCachedImage(page.pageId, page.originalBase64);
      setStatus(page, 'translating');
      const translations = await translateBubbles(
        page.bubbles.map((b) => ({ id: b.id, text: b.originalText })),
        { sourceLang: page.sourceLang, chapterTitle: page.chapterTitle },
      );
      for (const b of page.bubbles) {
        const t = translations.get(b.id);
        if (t !== undefined) b.translatedText = t;
      }
      setStatus(page, 'rendering');
      const result = renderPage(img, page.bubbles);
      page.bubbles = result.bubbles;
      page.translatedBase64 = result.dataUrl;
      setStatus(page, 'done');
      emitTranslated(page);
    } catch (err) {
      setStatus(page, 'error', (err as Error).message);
    }
    return page;
  });
}

/** Fast re-render after edits in the bubble editor. */
export async function rerenderPage(page: PageRecord, bubbles: Bubble[]) {
  const img = await getCachedImage(page.pageId, page.originalBase64);
  const result = renderPage(img, bubbles);
  page.bubbles = result.bubbles;
  page.translatedBase64 = result.dataUrl;
  page.status = 'done';
  page.error = undefined;
  page.updatedAt = Date.now();
  broadcast({
    type: 'PAGE_UPDATED',
    pageId: page.pageId,
    translatedBase64: result.dataUrl,
    bubbles: page.bubbles,
    updatedAt: page.updatedAt,
  });
  return result;
}

export function nextPageIndex() {
  return ++state.pageCounter;
}
