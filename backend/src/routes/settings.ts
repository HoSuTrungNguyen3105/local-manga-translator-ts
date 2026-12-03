import { Router } from 'express';
import { broadcast, publicConfig, saveConfig, state } from '../state.js';
import type { AppConfig, OcrEngine, Provider, SourceLang, Tone } from '../types.js';
import { testProvider } from '../pipeline/translator.js';

export const settingsRouter = Router();

const PROVIDERS: Provider[] = ['groq', 'ollama'];
const LANGS: SourceLang[] = ['auto', 'spa', 'eng', 'jpn', 'chi_sim', 'kor'];
const TONES: Tone[] = ['manga', 'tienhiep', 'doithuong'];
const OCR: OcrEngine[] = ['tesseract', 'vision'];

/** Validate a partial config coming from the UI and merge it into a copy of `base`. */
function mergeConfig(base: AppConfig, body: Record<string, unknown>): AppConfig {
  const next = { ...base };
  const str = (k: keyof AppConfig, max = 500) => {
    if (typeof body[k] === 'string') (next[k] as string) = (body[k] as string).trim().slice(0, max);
  };
  if (PROVIDERS.includes(body.provider as Provider)) next.provider = body.provider as Provider;
  if (LANGS.includes(body.sourceLang as SourceLang)) next.sourceLang = body.sourceLang as SourceLang;
  if (TONES.includes(body.tone as Tone)) next.tone = body.tone as Tone;
  if (OCR.includes(body.ocrEngine as OcrEngine)) next.ocrEngine = body.ocrEngine as OcrEngine;
  // Only overwrite the key when a new non-masked value is sent
  if (typeof body.groqApiKey === 'string' && !body.groqApiKey.startsWith('••')) next.groqApiKey = body.groqApiKey.trim();
  str('groqModel', 200);
  str('groqVisionModel', 200);
  str('ollamaUrl', 300);
  str('ollamaModel', 200);
  str('ollamaVisionModel', 200);
  str('customPrompt', 4000);
  if (typeof body.ocrMinConfidence === 'number') next.ocrMinConfidence = Math.max(0, Math.min(100, body.ocrMinConfidence));
  if (typeof body.maxConcurrentPages === 'number')
    next.maxConcurrentPages = Math.max(1, Math.min(8, Math.round(body.maxConcurrentPages)));
  return next;
}

settingsRouter.get('/', (_req, res) => {
  res.json(publicConfig());
});

settingsRouter.post('/', (req, res) => {
  state.config = mergeConfig(state.config, req.body ?? {});
  saveConfig();
  broadcast({ type: 'SETTINGS_UPDATED' });
  res.json(publicConfig());
});

/** POST /api/settings/test { provider?, ...unsaved overrides } → { ok, models, message } */
settingsRouter.post('/test', async (req, res) => {
  const candidate = mergeConfig(state.config, req.body ?? {});
  const provider = PROVIDERS.includes(req.body?.provider) ? (req.body.provider as Provider) : candidate.provider;
  res.json(await testProvider(candidate, provider));
});
