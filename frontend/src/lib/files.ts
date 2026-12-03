import JSZip from 'jszip';
import type { ClientPage } from '../types';

export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, b64] = dataUrl.split(',');
  const mime = head.match(/data:([^;]+)/)?.[1] ?? 'image/jpeg';
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const safeName = (s: string) =>
  s.replace(/[\\/:*?"<>|#&'()]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'chapter';

const sortPages = (a: ClientPage, b: ClientPage) => a.index - b.index || a.createdAt - b.createdAt;

/**
 * Build a ZIP of translated images. One folder per chapter, pages numbered 001, 002…
 * Pass a single chapter's pages for a chapter ZIP, or every page for "download all".
 */
export async function zipTranslatedPages(pages: ClientPage[], filename: string, onProgress?: (pct: number) => void) {
  const done = pages.filter((p) => p.translatedBase64);
  if (done.length === 0) throw new Error('Chưa có ảnh nào được dịch');
  const zip = new JSZip();
  const byChapter = new Map<string, ClientPage[]>();
  for (const p of done) {
    if (!byChapter.has(p.chapterTitle)) byChapter.set(p.chapterTitle, []);
    byChapter.get(p.chapterTitle)!.push(p);
  }
  const used = new Set<string>();
  for (const [chapter, list] of byChapter) {
    let folderName = safeName(chapter);
    for (let n = 2; used.has(folderName); n++) folderName = `${safeName(chapter)} ${n}`;
    used.add(folderName);
    const folder = zip.folder(folderName)!;
    list.sort(sortPages).forEach((p, i) => {
      const ext = p.translatedBase64!.startsWith('data:image/png') ? 'png' : 'jpg';
      folder.file(`${String(i + 1).padStart(3, '0')}.${ext}`, dataUrlToBlob(p.translatedBase64!));
    });
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' }, (m) => onProgress?.(m.percent));
  downloadBlob(blob, filename);
  return done.length;
}
