import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig, PageRecord, PageSummary, WsEvent } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(BACKEND_ROOT, 'data');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

const DEFAULT_CONFIG: AppConfig = {
  provider: 'groq',
  groqApiKey: process.env.GROQ_API_KEY ?? '',
  groqModel: 'llama-3.3-70b-versatile',
  groqVisionModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
  ollamaUrl: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
  ollamaModel: 'qwen2.5:7b',
  ollamaVisionModel: 'qwen2.5vl:7b',
  sourceLang: 'auto',
  tone: 'manga',
  ocrEngine: 'tesseract',
  ocrMinConfidence: 55,
  customPrompt: '',
  maxConcurrentPages: 2,
};

function loadConfig(): AppConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) as Partial<AppConfig>;
    const merged = { ...DEFAULT_CONFIG, ...raw };
    // An env key always wins over an empty saved key
    if (!merged.groqApiKey && process.env.GROQ_API_KEY) merged.groqApiKey = process.env.GROQ_API_KEY;
    return merged;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export const state = {
  config: loadConfig(),
  pages: new Map<string, PageRecord>(),
  pageCounter: 0,
};

export function saveConfig(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(state.config, null, 2), 'utf8');
  } catch (err) {
    console.warn('[state] Could not persist settings:', (err as Error).message);
  }
}

/** Config safe to send to the browser (API key masked). */
export function publicConfig() {
  const { groqApiKey, ...rest } = state.config;
  return {
    ...rest,
    hasGroqKey: groqApiKey.length > 0,
    groqKeyHint: groqApiKey ? `••••${groqApiKey.slice(-4)}` : '',
  };
}

export function toSummary(p: PageRecord): PageSummary {
  const { originalBase64: _o, translatedBase64, ...rest } = p;
  return { ...rest, hasTranslation: !!translatedBase64 };
}

// ---------- WebSocket broadcast hook (wired up in index.ts) ----------
type Broadcaster = (event: WsEvent) => void;
let broadcaster: Broadcaster = () => {};
export function setBroadcaster(fn: Broadcaster) {
  broadcaster = fn;
}
export function broadcast(event: WsEvent) {
  broadcaster(event);
}

// ---------- Simple async semaphore to limit concurrent page pipelines ----------
let running = 0;
const waiters: Array<() => void> = [];

export async function withPipelineSlot<T>(fn: () => Promise<T>): Promise<T> {
  while (running >= Math.max(1, state.config.maxConcurrentPages)) {
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiters.shift()?.();
  }
}
