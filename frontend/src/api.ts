import type { Bubble, ClientPage, PublicConfig, SourceLang } from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

const post = <T>(url: string, body: unknown) => request<T>(url, { method: 'POST', body: JSON.stringify(body) });

export const api = {
  getSettings: () => request<PublicConfig>('/api/settings'),
  saveSettings: (cfg: Partial<PublicConfig> & { groqApiKey?: string }) => post<PublicConfig>('/api/settings', cfg),
  testSettings: (cfg: Partial<PublicConfig> & { groqApiKey?: string }) =>
    post<{ ok: boolean; models: string[]; message: string }>('/api/settings/test', cfg),

  getPage: (id: string) => request<ClientPage>(`/api/pages/${encodeURIComponent(id)}`),
  deletePage: (id: string) => request(`/api/pages/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clearPages: () => request('/api/pages', { method: 'DELETE' }),

  translatePage: (body: {
    imageBase64: string;
    chapterTitle: string;
    sourceLang?: SourceLang;
    index?: number;
    pageId?: string;
  }) => post<{ pageId: string }>('/api/translate-page', { ...body, source: 'upload', wait: false }),

  rerender: (pageId: string, bubbles: Bubble[]) =>
    post<{ translatedBase64: string; bubbles: Bubble[]; ms: number }>('/api/rerender-page', { pageId, bubbles }),
  retranslate: (pageId: string, bubbles?: Bubble[]) => post('/api/retranslate-page', { pageId, bubbles }),
  redetect: (pageId: string, sourceLang?: SourceLang) => post('/api/redetect-page', { pageId, sourceLang }),
};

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
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const safeName = (s: string) => s.replace(/[\\/:*?"<>|#&']+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'chapter';
