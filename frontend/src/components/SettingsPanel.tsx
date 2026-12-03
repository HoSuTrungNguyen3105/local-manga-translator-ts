import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Cloud, Cpu, KeyRound, Loader2, PlugZap, RefreshCw, Save, ScanText, XCircle } from 'lucide-react';
import { GROQ_API_KEY_SOURCE, HAS_GROQ_API_KEY, HAS_OLLAMA_API_KEY, OLLAMA_API_KEY_SOURCE, saveSettings, useSettings } from '../lib/settings';
import { fetchModels } from '../lib/translator';
import { LANG_OPTIONS, TONE_OPTIONS, type AppConfig, type Provider } from '../types';

type Draft = AppConfig;

/**
 * Settings are stored in this browser's localStorage only – EXCEPT the API
 * key: that only comes from the .env file (VITE_GROQ_API_KEY) and is never
 * entered here. On first load the model list is fetched with that env key
 * and shown in a <select> for the user to pick the translation model.
 */
export default function SettingsPanel() {
  const saved = useSettings();
  const [draft, setDraft] = useState<Draft>(saved);
  const [busy, setBusy] = useState<'test' | null>(null);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsNote, setModelsNote] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const loadSeq = useRef(0);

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

  const loadModels = async (provider: Provider, cfg: Draft) => {
    const seq = ++loadSeq.current;
    if (provider === 'groq' && !HAS_GROQ_API_KEY) {
      setModels([]);
      setModelsNote('Chưa có VITE_GROQ_API_KEY trong frontend/.env nên chưa lấy được danh sách model.');
      return;
    }
    setModelsLoading(true);
    try {
      const r = await fetchModels(cfg, provider);
      if (seq !== loadSeq.current) return;
      if (r.ok) {
        setModels(r.models);
        setModelsNote(null);
      } else {
        setModels([]);
        setModelsNote(r.message);
      }
    } catch (e) {
      if (seq === loadSeq.current) setModelsNote((e as Error).message);
    } finally {
      if (seq === loadSeq.current) setModelsLoading(false);
    }
  };

  // First load (and whenever the provider switches): fetch the model list
  // with the env key and populate the selects automatically.
  useEffect(() => {
    void loadModels(draft.provider, draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.provider]);

  const runTest = async () => {
    setBusy('test');
    try {
      const r = await fetchModels(draft, draft.provider);
      setTest(r);
      if (r.ok) {
        setModels(r.models);
        setModelsNote(null);
      }
    } catch (e) {
      setTest({ ok: false, message: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const isGroq = draft.provider === 'groq';

  return (
    <div className="flex flex-col gap-6 p-5">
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
                setModelsNote(null);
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
            <span className="label">
              <KeyRound className="mr-1 inline h-3.5 w-3.5" />
              Groq API key (từ .env)
            </span>
            <div
              className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                HAS_GROQ_API_KEY ? 'border-jade/30 bg-jade/10 text-jade' : 'border-hanko/30 bg-hanko-soft text-hanko'
              }`}
            >
              {HAS_GROQ_API_KEY ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              <span>
                {HAS_GROQ_API_KEY
                  ? 'Đã cấu hình qua file frontend/.env (VITE_GROQ_API_KEY) – key không nhập và không lưu ở trang này.'
                  : 'Chưa có key: chạy local thì thêm VITE_GROQ_API_KEY vào frontend/.env rồi khởi động lại dev server; bản deploy thì đặt GitHub Secret cùng tên rồi chạy lại workflow.'}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-ink-500">
              Nguồn key: <span className="font-mono">{GROQ_API_KEY_SOURCE === 'env' ? '.env' : 'chưa có'}</span>. Lấy key miễn phí tại{' '}
              <a className="text-hanko hover:underline" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">
                console.groq.com/keys
              </a>
            </p>
          </div>
          <ModelSelect
            id="groq-model"
            label="Model dịch"
            value={draft.groqModel}
            models={models}
            loading={modelsLoading}
            disabled={!HAS_GROQ_API_KEY}
            note={modelsNote}
            onRefresh={() => void loadModels('groq', draft)}
            onChange={(v) => set('groqModel', v)}
          />
        </section>
      ) : (
        <section className="space-y-4">
          <div>
            <span className="label">
              <KeyRound className="mr-1 inline h-3.5 w-3.5" />
              Ollama API key (từ .env)
            </span>
            <div
              className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                HAS_OLLAMA_API_KEY ? 'border-jade/30 bg-jade/10 text-jade' : 'border-ink-700 bg-ink-900 text-ink-400'
              }`}
            >
              {HAS_OLLAMA_API_KEY ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <PlugZap className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              <span>
                {HAS_OLLAMA_API_KEY
                  ? 'Đã cấu hình qua .env (VITE_OLLAMA_API_KEY) – key tự gửi kèm dạng Bearer khi gọi Ollama, không nhập và không lưu ở trang này.'
                  : 'Chưa có VITE_OLLAMA_API_KEY trong .env. Ollama local không cần key; chỉ Ollama Cloud (https://ollama.com) mới cần – khi đó thêm key vào .env / GitHub Secret rồi tải lại trang.'}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-ink-500">
              Nguồn key: <span className="font-mono">{OLLAMA_API_KEY_SOURCE === 'env' ? '.env' : 'chưa có'}</span>
            </p>
          </div>
          <div>
            <label className="label" htmlFor="ollama-url">
              Địa chỉ Ollama
            </label>
            <input
              id="ollama-url"
              className="field font-mono"
              value={draft.ollamaUrl}
              onChange={(e) => set('ollamaUrl', e.target.value)}
              onBlur={() => void loadModels('ollama', draft)}
              placeholder="http://127.0.0.1:11434"
            />
            <p className="mt-1.5 text-xs text-ink-500">Mặc định lấy từ VITE_OLLAMA_URL trong frontend/.env (local: http://127.0.0.1:11434, Cloud: https://ollama.com).</p>
          </div>
          <ModelSelect
            id="ollama-model"
            label="Model dịch"
            value={draft.ollamaModel}
            models={models}
            loading={modelsLoading}
            note={modelsNote}
            onRefresh={() => void loadModels('ollama', draft)}
            onChange={(v) => set('ollamaModel', v)}
          />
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
            <ModelSelect
              id="groq-vision"
              label="Model vision (Groq)"
              value={draft.groqVisionModel}
              models={models}
              loading={modelsLoading}
              disabled={!HAS_GROQ_API_KEY}
              note={modelsNote}
              onRefresh={() => void loadModels('groq', draft)}
              onChange={(v) => set('groqVisionModel', v)}
            />
          ) : (
            <ModelSelect
              id="ollama-vision"
              label="Model vision (Ollama)"
              value={draft.ollamaVisionModel}
              models={models}
              loading={modelsLoading}
              note={modelsNote}
              onRefresh={() => void loadModels('ollama', draft)}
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

function ModelSelect({
  id,
  label,
  value,
  models,
  loading,
  disabled,
  note,
  onRefresh,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  models: string[];
  loading?: boolean;
  disabled?: boolean;
  note?: string | null;
  onRefresh: () => void;
  onChange: (v: string) => void;
}) {
  const options = Array.from(new Set([value, ...models].filter(Boolean)));
  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="label" htmlFor={id}>
          {label}
        </label>
        <button type="button" className="btn-icon" onClick={onRefresh} disabled={loading || disabled} aria-label="Tải lại danh sách model" title="Tải lại danh sách model">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        </button>
      </div>
      <select id={id} className="field font-mono" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <p className="mt-1.5 text-xs text-ink-500">
        {loading
          ? 'Đang lấy danh sách model từ nhà cung cấp…'
          : note
            ? note
            : models.length
              ? `${models.length} model lấy từ API bằng key trong .env – chọn model để dịch.`
              : 'Danh sách model sẽ tự hiện ở đây khi vào trang.'}
      </p>
    </div>
  );
}
