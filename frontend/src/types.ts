export type Provider = 'groq' | 'ollama';
export type SourceLang = 'auto' | 'spa' | 'eng' | 'jpn' | 'chi_sim' | 'kor';
export type Tone = 'manga' | 'tienhiep' | 'doithuong';
export type OcrEngine = 'tesseract' | 'vision';
export type PageStatus = 'queued' | 'ocr' | 'translating' | 'rendering' | 'done' | 'error';

/**
 * Settings kept in the browser's localStorage (see lib/settings.ts).
 * The Groq API key is NOT part of this: it only comes from the .env file
 * (VITE_GROQ_API_KEY) and is never entered in the UI or stored here.
 */
export interface AppConfig {
  provider: Provider;
  groqModel: string;
  groqVisionModel: string;
  ollamaUrl: string;
  ollamaModel: string;
  ollamaVisionModel: string;
  sourceLang: SourceLang;
  tone: Tone;
  ocrEngine: OcrEngine;
  ocrMinConfidence: number;
  customPrompt: string;
  maxConcurrentPages: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Bubble {
  id: number;
  /** Area detected by OCR – painted over with the background colour */
  box: Box;
  /** Area where the Vietnamese text is drawn */
  textBox: Box;
  originalText: string;
  translatedText: string;
  /** null = auto-fit */
  fontSize: number | null;
  /** null = auto (contrast with background) */
  color: string | null;
  /** null = sampled from the image */
  bgColor: string | null;
  sampledBg?: string;
  stroke: boolean;
  hidden: boolean;
}

/** A page lives only in memory (this browser tab). Use the ZIP buttons to keep results. */
export interface ClientPage {
  pageId: string;
  chapterTitle: string;
  sourceLang: SourceLang;
  source: 'userscript' | 'upload';
  sourceUrl?: string;
  index: number;
  status: PageStatus;
  error?: string;
  width: number;
  height: number;
  originalBase64: string;
  translatedBase64: string | null;
  bubbles: Bubble[];
  createdAt: number;
  updatedAt: number;
}

export const LANG_OPTIONS: Array<{ value: SourceLang; label: string }> = [
  { value: 'auto', label: 'Tự động (Anh/Tây Ban Nha)' },
  { value: 'spa', label: 'Tiếng Tây Ban Nha' },
  { value: 'eng', label: 'Tiếng Anh' },
  { value: 'jpn', label: 'Tiếng Nhật' },
  { value: 'chi_sim', label: 'Tiếng Trung' },
  { value: 'kor', label: 'Tiếng Hàn' },
];

export const TONE_OPTIONS: Array<{ value: Tone; label: string; hint: string }> = [
  { value: 'manga', label: 'Tự nhiên / Manga', hint: 'Thoại sinh động, xưng hô theo nhân vật' },
  { value: 'tienhiep', label: 'Tiên hiệp / Hán Việt', hint: 'Ta – ngươi, huynh – đệ, cảnh giới…' },
  { value: 'doithuong', label: 'Đời thường', hint: 'Tiếng Việt hiện đại, thân mật' },
];

export const STATUS_LABEL: Record<PageStatus, string> = {
  queued: 'Đang chờ',
  ocr: 'Đang OCR',
  translating: 'Đang dịch',
  rendering: 'Đang vẽ chữ',
  done: 'Hoàn tất',
  error: 'Lỗi',
};
