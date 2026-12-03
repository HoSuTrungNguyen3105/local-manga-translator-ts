import { useEffect, useState } from 'react';
import { addPage, onPageRendered } from '../lib/pipeline';
import { store } from '../lib/store';
import type { SourceLang } from '../types';

/**
 * Bridge between this tab and the Tampermonkey userscript (no server involved):
 *
 *   manga site tab ──GM storage──▶ userscript running in THIS tab ──postMessage──▶ React app
 *   React app ──postMessage──▶ userscript (this tab) ──GM storage──▶ manga site tab (replaces <img>)
 *
 * Messages from the userscript: { mt: 'us', type: 'HELLO' | 'TRANSLATE', job? }
 * Messages to the userscript:   { mt: 'app', type: 'READY' | 'RESULT', ... }
 */
interface Job {
  pageId: string;
  imageBase64: string;
  chapterTitle?: string;
  sourceLang?: SourceLang;
  index?: number;
  sourceUrl?: string;
  force?: boolean;
}

const post = (msg: Record<string, unknown>) => window.postMessage({ mt: 'app', ...msg }, location.origin);

export function useUserscriptBridge(): { connected: boolean; received: number } {
  const [connected, setConnected] = useState(false);
  const [received, setReceived] = useState(0);

  useEffect(() => {
    const onMessage = async (e: MessageEvent) => {
      if (e.source !== window || !e.data || e.data.mt !== 'us') return;
      const { type, job } = e.data as { type: string; job?: Job };
      if (type === 'HELLO') {
        setConnected(true);
        post({ type: 'READY' });
        return;
      }
      if (type === 'TRANSLATE' && job && typeof job.pageId === 'string' && typeof job.imageBase64 === 'string') {
        setConnected(true);
        setReceived((n) => n + 1);
        try {
          const cached = !job.force && store.get(job.pageId)?.status === 'done';
          const page = await addPage({ ...job, source: 'userscript' });
          // Fresh renders are pushed by onPageRendered below; here only errors and cache hits
          if (page.status === 'error') post({ type: 'RESULT', pageId: job.pageId, error: page.error });
          else if (cached && page.translatedBase64) post({ type: 'RESULT', pageId: job.pageId, translatedBase64: page.translatedBase64, bubbles: page.bubbles.filter((b) => !b.hidden).length });
        } catch (err) {
          post({ type: 'RESULT', pageId: job.pageId, error: (err as Error).message });
        }
      }
    };
    window.addEventListener('message', onMessage);

    // Every render (first translation, re-translation, bubble edits) goes back to the manga tab
    const off = onPageRendered((page) => {
      if (page.source !== 'userscript' || !page.translatedBase64) return;
      post({ type: 'RESULT', pageId: page.pageId, translatedBase64: page.translatedBase64, bubbles: page.bubbles.filter((b) => !b.hidden).length });
    });

    post({ type: 'READY' });
    return () => {
      window.removeEventListener('message', onMessage);
      off();
    };
  }, []);

  return { connected, received };
}
