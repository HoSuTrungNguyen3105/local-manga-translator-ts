import { useSyncExternalStore } from 'react';
import type { AppConfig } from '../types';

const KEY = 'manga-dich:settings';

// ---------------------------------------------------------------------------
// API key + default models come from the .env file ONLY (never typed into
// the UI, never stored in localStorage). Vite reads frontend/.env and only
// exposes variables prefixed with VITE_. Restart `npm run dev` after editing
// .env – the values are baked in when the dev server starts.
// ---------------------------------------------------------------------------
// Literal accesses only – Vite statically replaces each import.meta.env.VITE_*
// reference, a dynamic import.meta.env[name] lookup would come back empty in
// a production build.
const ENV: Record<string, string> = {
  VITE_GROQ_API_KEY: (import.meta.env.VITE_GROQ_API_KEY as string | undefined) ?? '',
  VITE_GROQ_MODEL: (import.meta.env.VITE_GROQ_MODEL as string | undefined) ?? '',
  VITE_GROQ_VISION_MODEL: (import.meta.env.VITE_GROQ_VISION_MODEL as string | undefined) ?? '',
  VITE_OLLAMA_API_KEY: (import.meta.env.VITE_OLLAMA_API_KEY as string | undefined) ?? '',
  VITE_OLLAMA_URL: (import.meta.env.VITE_OLLAMA_URL as string | undefined) ?? '',
  VITE_OLLAMA_MODEL: (import.meta.env.VITE_OLLAMA_MODEL as string | undefined) ?? '',
  VITE_OLLAMA_VISION_MODEL: (import.meta.env.VITE_OLLAMA_VISION_MODEL as string | undefined) ?? '',
};

const env = (name: string): string => (ENV[name] ?? '').trim();

export const GROQ_API_KEY = env('VITE_GROQ_API_KEY');
export const HAS_GROQ_API_KEY = GROQ_API_KEY.length > 0;
export const GROQ_API_KEY_SOURCE: 'env' | 'none' = HAS_GROQ_API_KEY ? 'env' : 'none';

// Ollama: a local server needs no key, but Ollama Cloud (https://ollama.com)
// requires one – it also only ever comes from the .env file.
export const OLLAMA_API_KEY = env('VITE_OLLAMA_API_KEY');
export const HAS_OLLAMA_API_KEY = OLLAMA_API_KEY.length > 0;
export const OLLAMA_API_KEY_SOURCE: 'env' | 'none' = HAS_OLLAMA_API_KEY ? 'env' : 'none';

/** Authorization header for Ollama calls, or an empty object without a key. */
export const ollamaAuthHeaders = (): Record<string, string> =>
  OLLAMA_API_KEY ? { Authorization: `Bearer ${OLLAMA_API_KEY}` } : {};

export const DEFAULT_CONFIG: AppConfig = {
  provider: 'groq',
  groqModel: env('VITE_GROQ_MODEL') || 'llama-3.3-70b-versatile',
  groqVisionModel: env('VITE_GROQ_VISION_MODEL') || 'meta-llama/llama-4-scout-17b-16e-instruct',
  ollamaUrl: env('VITE_OLLAMA_URL') || 'http://127.0.0.1:11434',
  ollamaModel: env('VITE_OLLAMA_MODEL') || 'qwen2.5:7b',
  ollamaVisionModel: env('VITE_OLLAMA_VISION_MODEL') || 'qwen2.5vl:7b',
  sourceLang: 'auto',
  tone: 'manga',
  ocrEngine: 'tesseract',
  ocrMinConfidence: 55,
  customPrompt: '',
  maxConcurrentPages: 2,
};

function read(): AppConfig {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AppConfig> & Record<string, unknown>;
    // Older versions stored the Groq key in localStorage – drop it for good:
    // from now on the key only ever comes from the .env file.
    delete parsed.groqApiKey;
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

let current = read();
const listeners = new Set<() => void>();

export function getSettings(): AppConfig {
  return current;
}

export function saveSettings(next: AppConfig) {
  current = { ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch (err) {
    console.warn('Không lưu được cài đặt vào localStorage', err);
  }
  listeners.forEach((l) => l());
}

// Keep several open tabs in sync
window.addEventListener('storage', (e) => {
  if (e.key === KEY) {
    current = read();
    listeners.forEach((l) => l());
  }
});

export function useSettings(): AppConfig {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}
