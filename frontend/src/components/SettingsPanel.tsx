import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Cloud, Cpu, Eye, EyeOff, Loader2, PlugZap, Save, ScanText, XCircle } from 'lucide-react';
import { saveSettings, useSettings } from '../lib/settings';
import { testProvider } from '../lib/translator';
import { LANG_OPTIONS, TONE_OPTIONS, type AppConfig } from '../types';

type Draft = AppConfig;

const GROQ_SUGGESTED = ['llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.1-8b-instant'];
const OLLAMA_SUGGESTED = ['qwen2.5:7b', 'gemma2:9b', 'qwen2.5vl:7b'];

/** Settings are stored in this browser's localStorage only. */
export default function SettingsPanel() {
  const saved = useSettings();
  const [draft, setDraft] = useState<Draft>(saved);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<'test' | null>(null);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [justSaved, setJustSaved] = useState(false);

  // Another tab changed the settings
  useEffect(() => setDraft(saved), [saved]);

  const dirty = useMemo(() => (Object.keys(saved) as Array<keyof AppConfig>).some((k) => draft[k] !== saved[k]), [draft, saved]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setTest(null);
    setJustSaved(false);
  };

  const save = () => {
    saveSettings(draft);
    setJustSaved(true);
  };

  const runTest = async () => {
    setBusy('test');
    try {
      const r = await testProvider(draft, draft.provider);
      setTest(r);
      if (r.ok) setModels(r.models);
    } catch (e) {
      setTest({ ok: false, message: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const isGroq = draft.provider === 'groq';
  const modelList = Array.from(new Set([...(isGroq ? GROQ_SUGGESTED : OLLAMA_SUGGESTED), ...models]));

  return (
    <div className="flex flex-col gap-6 p-5">
      {/* Provider */}
      <section>
        <span className="label">Nhà cung cấp AI</span>
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-ink-700 bg-ink-900 p-1">
          {(
            [
              { v: 'groq', label: 'Groq Cloud', icon: Cloud },
              { v: 'ollama', label: 'Ollama Local', icon: Cpu },
            ] as const
          ).map(({ v, label, icon: Icon }) => (
            <button
              key={v}
              onClick={() => {
                set('provider', v);
                setModels([]);
              }}
              className={`flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition ${
                draft.provider === v ? 'bg-hanko text-white shadow' : 'text-ink-400 hover:text-ink-200'
              }`}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </div>
      </section>

      {isGroq ? (
        <section className="space-y-4">
          <div>
            <label className="label" htmlFor="groq-key">
              Groq API key
            </label>
            <div className="relative">
              <input
                id="groq-key"
                type={showKey ? 'text' : 'password'}
                className="field pr-10 font-mono"
                placeholder="gsk_…"
                value={draft.groqApiKey}
                onChange={(e) => set('groqApiKey', e.target.value)}
                autoComplete="off"
              />
              <button
                type="button"
                className="absolute right-1 top-1/2 -translate-y-1/2 btn-icon"
                onClick={() => setShowKey((s) => !s)}
                aria-label="Hiện/ẩn key"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="mt-1.5 text-xs text-ink-500">
              Key chỉ lưu trong localStorage của trình duyệt này. Lấy key miễn phí tại{' '}
              <a className="text-hanko hover:underline" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">
                console.groq.com/keys
              </a>
            </p>
          </div>
          <ModelInput id="groq-model" label="Model dịch" value={draft.groqModel} options={modelList} onChange={(v) => set('groqModel', v)} />
        </section>
      ) : (
        <section className="space-y-4">
          <div>
            <label className="label" htmlFor="ollama-url">
              Địa chỉ Ollama
            </label>
            <input
              id="ollama-url"
              className="field font-mono"
              value={draft.ollamaUrl}
              onChange={(e) => set('ollamaUrl', e.target.value)}
              placeholder="http://127.0.0.1:11434"
            />
          </div>
          <ModelInput id="ollama-model" label="Model dịch" value={draft.ollamaModel} options={modelList} onChange={(v) => set('ollamaModel', v)} />
        </section>
      )}

      <div className="flex gap-2">
        <button className="btn-ghost flex-1" onClick={runTest} disabled={busy !== null}>
          {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
          Kiểm tra kết nối
        </button>
      </div>
      {test && (
        <div
          className={`-mt-3 flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
            test.ok ? 'border-jade/30 bg-jade/10 text-jade' : 'border-hanko/30 bg-hanko-soft text-hanko'
          }`}
        >
          {test.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
          <span className="break-words">{test.message}</span>
        </div>
      )}

      <hr className="border-ink-800" />

      {/* Translation */}
      <section className="space-y-4">
        <div>
          <label className="label" htmlFor="src-lang">
            Ngôn ngữ gốc
          </label>
          <select id="src-lang" className="field" value={draft.sourceLang} onChange={(e) => set('sourceLang', e.target.value as Draft['sourceLang'])}>
            {LANG_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <span className="label">Giọng văn</span>
          <div className="space-y-1.5">
            {TONE_OPTIONS.map((t) => (
              <button
                key={t.value}
                onClick={() => set('tone', t.value)}
                className={`w-full rounded-md border px-3 py-2 text-left transition ${
                  draft.tone === t.value ? 'border-hanko/60 bg-hanko-soft' : 'border-ink-700 bg-ink-900 hover:border-ink-600'
                }`}
              >
                <div className={`text-sm font-medium ${draft.tone === t.value ? 'text-white' : 'text-ink-200'}`}>{t.label}</div>
                <div className="text-xs text-ink-500">{t.hint}</div>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="label" htmlFor="custom-prompt">
            Ghi chú / bảng thuật ngữ
          </label>
          <textarea
            id="custom-prompt"
            className="field min-h-20 resize-y"
            placeholder={'VD: "Luffy" giữ nguyên tên; nhân vật chính xưng "tôi"…'}
            value={draft.customPrompt}
            onChange={(e) => set('customPrompt', e.target.value)}
          />
        </div>
      </section>

      <hr className="border-ink-800" />

      {/* OCR */}
      <section className="space-y-4">
        <div>
          <span className="label">Nhận diện chữ (OCR)</span>
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-ink-700 bg-ink-900 p-1">
            {(
              [
                { v: 'tesseract', label: 'Tesseract' },
                { v: 'vision', label: 'Vision AI' },
              ] as const
            ).map(({ v, label }) => (
              <button
                key={v}
                onClick={() => set('ocrEngine', v)}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
                  draft.ocrEngine === v ? 'bg-ink-700 text-white' : 'text-ink-400 hover:text-ink-200'
                }`}
              >
                <ScanText className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-ink-500">
            {draft.ocrEngine === 'tesseract'
              ? 'Chạy offline, nhanh. Tốt nhất với chữ Latin in rõ.'
              : 'Dùng model vision để đọc chữ – chính xác hơn với chữ viết tay, tiếng Nhật/Trung/Hàn.'}
          </p>
        </div>

        {draft.ocrEngine === 'vision' &&
          (isGroq ? (
            <ModelInput
              id="groq-vision"
              label="Model vision (Groq)"
              value={draft.groqVisionModel}
              options={modelList}
              onChange={(v) => set('groqVisionModel', v)}
            />
          ) : (
            <ModelInput
              id="ollama-vision"
              label="Model vision (Ollama)"
              value={draft.ollamaVisionModel}
              options={modelList}
              onChange={(v) => set('ollamaVisionModel', v)}
            />
          ))}

        {draft.ocrEngine === 'tesseract' && (
          <div>
            <label className="label" htmlFor="min-conf">
              Độ tin cậy tối thiểu: <span className="font-mono text-ink-200">{draft.ocrMinConfidence}</span>
            </label>
            <input
              id="min-conf"
              type="range"
              min={20}
              max={90}
              value={draft.ocrMinConfidence}
              onChange={(e) => set('ocrMinConfidence', Number(e.target.value))}
              className="w-full accent-hanko"
            />
          </div>
        )}

        <div>
          <label className="label" htmlFor="concurrency">
            Số trang xử lý song song: <span className="font-mono text-ink-200">{draft.maxConcurrentPages}</span>
          </label>
          <input
            id="concurrency"
            type="range"
            min={1}
            max={6}
            value={draft.maxConcurrentPages}
            onChange={(e) => set('maxConcurrentPages', Number(e.target.value))}
            className="w-full accent-hanko"
          />
        </div>
      </section>

      <div className="sticky bottom-0 -mx-5 -mb-5 border-t border-ink-800 bg-ink-900/95 p-4 backdrop-blur">
        <button className="btn-primary w-full" onClick={save} disabled={!dirty}>
          <Save className="h-4 w-4" />
          {dirty ? 'Lưu cài đặt' : justSaved ? 'Đã lưu vào trình duyệt' : 'Đã lưu'}
        </button>
      </div>
    </div>
  );
}

function ModelInput({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input id={id} className="field font-mono" list={`${id}-list`} value={value} onChange={(e) => onChange(e.target.value)} />
      <datalist id={`${id}-list`}>
        {options.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
    </div>
  );
}
