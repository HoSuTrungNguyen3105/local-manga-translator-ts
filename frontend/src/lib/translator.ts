import { getSettings, GROQ_API_KEY, ollamaAuthHeaders } from './settings';
import type { AppConfig, Provider, SourceLang, Tone } from '../types';

const GROQ_BASE = 'https://api.groq.com/openai/v1';

export const LANG_NAMES: Record<SourceLang, string> = {
  auto: 'the original language (auto-detect)',
  spa: 'Spanish',
  eng: 'English',
  jpn: 'Japanese',
  chi_sim: 'Chinese',
  kor: 'Korean',
};

const TONE_GUIDE: Record<Tone, string> = {
  manga:
    'Phong cách "Tự nhiên / Manga": lời thoại tự nhiên, sinh động, ngắn gọn như bản dịch manga chuyên nghiệp. ' +
    'Chọn đại từ nhân xưng phù hợp quan hệ nhân vật (tao/mày, tớ/cậu, anh/em, tôi/cô...). Giữ nguyên tiếng hét, cảm thán (Á!, Hả?!, Chết tiệt!).',
  tienhiep:
    'Phong cách "Tiên hiệp / Hán Việt": dùng từ Hán Việt và xưng hô cổ trang (ta, ngươi, huynh, đệ, tỷ, muội, tiền bối, vãn bối, lão phu, bổn tọa...). ' +
    'Chiêu thức, cảnh giới, môn phái dịch theo âm Hán Việt (ví dụ: Trúc Cơ, Kim Đan, Thiên Ma Thần Công).',
  doithuong:
    'Phong cách "Đời thường": tiếng Việt hiện đại, thân mật, giống hội thoại hằng ngày của người Việt, có thể dùng từ lóng nhẹ khi phù hợp.',
};

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  /** data URLs – only for vision calls */
  images?: string[];
}

export interface ChatOptions {
  provider?: Provider;
  model?: string;
  temperature?: number;
  timeoutMs?: number;
}

/** Extract the first JSON object from an LLM reply (handles ```json fences and chatter). */
export function parseJsonLoose<T = unknown>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1)) as T;
    throw new Error(`Model did not return valid JSON: ${cleaned.slice(0, 200)}`);
  }
}

/** Unified chat call that asks for a JSON reply from Groq (OpenAI-compatible) or Ollama. */
export async function chatJson<T = unknown>(messages: ChatMessage[], opts: ChatOptions = {}): Promise<T> {
  const cfg = getSettings();
  const provider = opts.provider ?? cfg.provider;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 120_000);

  try {
    if (provider === 'groq') {
      if (!GROQ_API_KEY) throw new Error('Chưa có VITE_GROQ_API_KEY – chạy local: thêm vào frontend/.env rồi khởi động lại dev server; bản deploy: đặt GitHub Secret VITE_GROQ_API_KEY rồi chạy lại workflow.');
      const body = {
        model: opts.model ?? cfg.groqModel,
        temperature: opts.temperature ?? 0.3,
        response_format: { type: 'json_object' },
        messages: messages.map((m) =>
          m.images?.length
            ? {
                role: m.role,
                content: [
                  { type: 'text', text: m.content },
                  ...m.images.map((url) => ({ type: 'image_url', image_url: { url } })),
                ],
              }
            : { role: m.role, content: m.content },
        ),
      };
      const res = await fetch(`${GROQ_BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_API_KEY}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const json = (await res.json()) as { choices: Array<{ message: { content: string } }> };
      return parseJsonLoose<T>(json.choices?.[0]?.message?.content ?? '');
    }

    // Ollama native API (format: "json" is very reliable on small local models)
    const base = cfg.ollamaUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ollamaAuthHeaders() },
      body: JSON.stringify({
        model: opts.model ?? cfg.ollamaModel,
        stream: false,
        format: 'json',
        options: { temperature: opts.temperature ?? 0.3 },
        messages: messages.map((m) => ({
          role: m.role,
          content: m.content,
          ...(m.images?.length ? { images: m.images.map((u) => u.replace(/^data:[^,]+,/, '')) } : {}),
        })),
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const json = (await res.json()) as { message?: { content?: string } };
    return parseJsonLoose<T>(json.message?.content ?? '');
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw new Error(`${provider}: hết thời gian chờ phản hồi`);
    if (err instanceof TypeError) {
      throw new Error(
        provider === 'ollama'
          ? `Không gọi được Ollama tại ${cfg.ollamaUrl}. Kiểm tra Ollama đang chạy và cho phép trình duyệt gọi (OLLAMA_ORIGINS).`
          : `Không gọi được Groq API (mạng/CORS): ${err.message}`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export interface TranslateInput {
  id: number;
  text: string;
}

export async function translateBubbles(
  bubbles: TranslateInput[],
  opts: { sourceLang: SourceLang; chapterTitle?: string; tone?: Tone },
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const items = bubbles.filter((b) => b.text.trim().length > 0);
  if (items.length === 0) return out;

  const cfg = getSettings();
  const tone = opts.tone ?? cfg.tone;
  const system = [
    'You are an expert manga/comic translator who translates into natural, fluent Vietnamese.',
    `Source language: ${LANG_NAMES[opts.sourceLang]}. The text comes from OCR, so it may contain typos, broken words, or stray symbols — infer the intended meaning.`,
    'All bubbles belong to the SAME page and are listed in reading order: use the whole page as context to keep pronouns, names and tone consistent.',
    TONE_GUIDE[tone],
    'Rules: keep translations concise so they fit inside speech bubbles; never add explanations or notes; keep character names as-is (romanized); ' +
      'sound effects may be translated to Vietnamese onomatopoeia; if a bubble is pure noise/garbage, return an empty string for it.',
    cfg.customPrompt ? `Extra instructions from the user: ${cfg.customPrompt}` : '',
    'Reply ONLY with JSON of the form: {"translations":[{"id":1,"text":"..."}]} containing every id you received.',
  ]
    .filter(Boolean)
    .join('\n');

  const user = JSON.stringify({
    chapter: opts.chapterTitle || undefined,
    bubbles: items.map((b) => ({ id: b.id, text: b.text })),
  });

  const reply = await chatJson<{ translations?: Array<{ id: number | string; text: string }> }>([
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]);

  for (const t of reply.translations ?? []) {
    const id = Number(t.id);
    if (Number.isFinite(id) && typeof t.text === 'string') out.set(id, t.text.trim());
  }
  return out;
}

/** Test connectivity and list the models available for the selected provider. */
export async function testProvider(cfg: AppConfig, provider: Provider): Promise<{ ok: boolean; models: string[]; message: string }> {
  try {
    if (provider === 'groq') {
      if (!GROQ_API_KEY) return { ok: false, models: [], message: 'Chưa có VITE_GROQ_API_KEY – chạy local: thêm vào frontend/.env rồi khởi động lại dev server; bản deploy: đặt GitHub Secret VITE_GROQ_API_KEY rồi chạy lại workflow' };
      const res = await fetch(`${GROQ_BASE}/models`, { headers: { Authorization: `Bearer ${GROQ_API_KEY}` } });
      if (!res.ok) return { ok: false, models: [], message: `Groq ${res.status}: ${(await res.text()).slice(0, 200)}` };
      const json = (await res.json()) as { data: Array<{ id: string }> };
      const models = json.data.map((m) => m.id).sort();
      return { ok: true, models, message: `Kết nối Groq OK – ${models.length} model` };
    }
    const base = cfg.ollamaUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/tags`, { headers: { ...ollamaAuthHeaders() } });
    if (!res.ok) return { ok: false, models: [], message: `Ollama ${res.status}` };
    const json = (await res.json()) as { models: Array<{ name: string }> };
    const models = json.models.map((m) => m.name).sort();
    return { ok: true, models, message: `Kết nối Ollama OK – ${models.length} model` };
  } catch (err) {
    const hint = provider === 'ollama' ? ' – Ollama có đang chạy không? Nếu có, đặt biến môi trường OLLAMA_ORIGINS="*" rồi khởi động lại Ollama.' : '';
    return { ok: false, models: [], message: `Không kết nối được: ${(err as Error).message}${hint}` };
  }
}

/**
 * List the models available for a provider, using the API key from the .env
 * file (Groq) or the local server (Ollama). Called automatically when the
 * app first opens so the model <select> is populated without the user
 * typing a key or a model name anywhere in the UI.
 */
export async function fetchModels(cfg: AppConfig, provider: Provider): Promise<{ ok: boolean; models: string[]; message: string }> {
  return testProvider(cfg, provider);
}
