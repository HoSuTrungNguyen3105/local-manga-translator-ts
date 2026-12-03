export type Provider = 'groq' | 'ollama';
export type SourceLang = 'auto' | 'spa' | 'eng' | 'jpn' | 'chi_sim' | 'kor';
export type Tone = 'manga' | 'tienhiep' | 'doithuong';
export type OcrEngine = 'tesseract' | 'vision';

export interface AppConfig {
  provider: Provider;
  groqApiKey: string;
  groqModel: string;
  /** Vision-capable Groq model used when ocrEngine = "vision" */
  groqVisionModel: string;
  ollamaUrl: string;
  ollamaModel: string;
  /** Vision-capable Ollama model used when ocrEngine = "vision" */
  ollamaVisionModel: string;
  sourceLang: SourceLang;
  tone: Tone;
  ocrEngine: OcrEngine;
  /** Minimum tesseract confidence (0-100) for a line to be kept */
  ocrMinConfidence: number;
  /** Extra instructions appended to the translation prompt (glossary, names...) */
  customPrompt: string;
  /** Concurrency limit for the page pipeline */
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
  /** Area detected by OCR – this is what gets inpainted (painted over) */
  box: Box;
  /** Area where the Vietnamese text is drawn (defaults to box, can be dragged in the editor) */
  textBox: Box;
  originalText: string;
  translatedText: string;
  /** null = auto-fit */
  fontSize: number | null;
  /** null = auto (contrast with background) */
  color: string | null;
  /** null = sampled from the image */
  bgColor: string | null;
  /** Sampled background color (filled by the renderer, informational) */
  sampledBg?: string;
  /** Draw a contrasting outline around glyphs (useful for text over art) */
  stroke: boolean;
  /** Don't inpaint / draw this bubble (OCR false positive) */
  hidden: boolean;
}

export type PageStatus = 'queued' | 'ocr' | 'translating' | 'rendering' | 'done' | 'error';

export interface PageRecord {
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

export type PageSummary = Omit<PageRecord, 'originalBase64' | 'translatedBase64'> & {
  hasTranslation: boolean;
};

export type WsEvent =
  | { type: 'HELLO'; pages: PageSummary[] }
  | { type: 'PAGE_STATUS'; pageId: string; status: PageStatus; error?: string; page?: PageSummary }
  | {
      type: 'PAGE_TRANSLATED';
      pageId: string;
      page: PageSummary;
      originalBase64: string;
      translatedBase64: string;
      bubbles: Bubble[];
    }
  | { type: 'PAGE_UPDATED'; pageId: string; translatedBase64: string; bubbles: Bubble[]; updatedAt: number }
  | { type: 'PAGE_DELETED'; pageId: string }
  | { type: 'PAGES_CLEARED' }
  | { type: 'SETTINGS_UPDATED' };
