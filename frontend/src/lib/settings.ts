import { useSyncExternalStore } from 'react';
import type { AppConfig } from '../types';

const KEY = 'manga-dich:settings';

export const DEFAULT_CONFIG: AppConfig = {
  provider: 'groq',
  groqApiKey: '',
  groqModel: 'llama-3.3-70b-versatile',
  groqVisionModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
  ollamaUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen2.5:7b',
  ollamaVisionModel: 'qwen2.5vl:7b',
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
    return raw ? { ...DEFAULT_CONFIG, ...(JSON.parse(raw) as Partial<AppConfig>) } : { ...DEFAULT_CONFIG };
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
