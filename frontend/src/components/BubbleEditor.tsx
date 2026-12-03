import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Move,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { rerenderPage, retranslatePage } from '../lib/pipeline';
import type { Box, Bubble, ClientPage } from '../types';

interface Props {
  page: ClientPage;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}

type DragState = {
  id: number;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  start: Box;
};

const RERENDER_DELAY = 220;

export default function BubbleEditor({ page, onClose, onPrev, onNext }: Props) {
  const [bubbles, setBubbles] = useState<Bubble[]>(() => structuredClone(page.bubbles));
  const [preview, setPreview] = useState<string | undefined>(page.translatedBase64 ?? undefined);
  const [selected, setSelected] = useState<number | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [showBoxes, setShowBoxes] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [retranslating, setRetranslating] = useState(false);
  const [lastMs, setLastMs] = useState<number | null>(null);
  const [scale, setScale] = useState(1);
  const [drag, setDrag] = useState<DragState | null>(null);

  const imgWrapRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dirty = useRef(false);

  // Reset when switching to another page
  useEffect(() => {
    setBubbles(structuredClone(page.bubbles));
    setPreview(page.translatedBase64 ?? undefined);
    setSelected(null);
    dirty.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.pageId]);

  // Pick up external updates (e.g. re-translation finished) when we have no local edits pending
  useEffect(() => {
    if (!dirty.current && page.translatedBase64) setPreview(page.translatedBase64);
  }, [page.translatedBase64]);

  // Track displayed size → image-pixel scale
  useLayoutEffect(() => {
    const el = imgWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / page.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [page.width]);

  const rerender = useCallback(
    (next: Bubble[]) => {
      clearTimeout(timer.current);
      dirty.current = true;
      timer.current = setTimeout(async () => {
        const my = ++seq.current;
        setRendering(true);
        try {
          const res = await rerenderPage(page.pageId, next);
          if (my !== seq.current) return; // a newer render is in flight
          setPreview(res.dataUrl);
          setLastMs(res.ms);
          // Merge sampled background colours without clobbering in-progress edits
          setBubbles((cur) =>
            cur.map((b) => {
              const s = res.bubbles.find((r) => r.id === b.id);
              return s?.sampledBg ? { ...b, sampledBg: s.sampledBg } : b;
            }),
          );
        } catch (e) {
          console.error(e);
        } finally {
          if (my === seq.current) {
            setRendering(false);
            dirty.current = false;
          }
        }
      }, RERENDER_DELAY);
    },
    [page.pageId],
  );

  const update = (id: number, patch: Partial<Bubble>, immediate = true) => {
    setBubbles((cur) => {
      const next = cur.map((b) => (b.id === id ? { ...b, ...patch } : b));
      if (immediate) rerender(next);
      return next;
    });
  };

  const addBubble = () => {
    const id = Math.max(0, ...bubbles.map((b) => b.id)) + 1;
    const w = page.width * 0.3;
    const h = page.height * 0.06;
    const box = { x: (page.width - w) / 2, y: page.height * 0.4, w, h };
    const next = [
      ...bubbles,
      {
        id,
        box,
        textBox: { ...box },
        originalText: '',
        translatedText: 'Lời thoại mới',
        fontSize: null,
        color: null,
        bgColor: null,
        stroke: false,
        hidden: false,
      },
    ];
    setBubbles(next);
    setSelected(id);
    rerender(next);
  };

  const removeBubble = (id: number) => {
    const next = bubbles.filter((b) => b.id !== id);
    setBubbles(next);
    setSelected(null);
    rerender(next);
  };

  const retranslate = async () => {
    setRetranslating(true);
    clearTimeout(timer.current);
    try {
      const res = await retranslatePage(page.pageId, bubbles);
      if (res?.status === 'error') throw new Error(res.error);
      if (res) {
        setBubbles(structuredClone(res.bubbles));
        setPreview(res.translatedBase64 ?? undefined);
      }
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setRetranslating(false);
    }
  };

  // ---------------- Drag / resize text boxes ----------------
  const onPointerDown = (e: React.PointerEvent, b: Bubble, mode: DragState['mode']) => {
    e.stopPropagation();
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setSelected(b.id);
    setDrag({ id: b.id, mode, startX: e.clientX, startY: e.clientY, start: { ...b.textBox } });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const dx = (e.clientX - drag.startX) / scale;
    const dy = (e.clientY - drag.startY) / scale;
    const s = drag.start;
    const tb =
      drag.mode === 'move'
        ? { ...s, x: clamp(s.x + dx, 0, page.width - s.w), y: clamp(s.y + dy, 0, page.height - s.h) }
        : { ...s, w: clamp(s.w + dx, 16, page.width - s.x), h: clamp(s.h + dy, 12, page.height - s.y) };
    update(drag.id, { textBox: tb }, false);
  };

  const onPointerUp = () => {
    if (!drag) return;
    setDrag(null);
    setBubbles((cur) => {
      rerender(cur);
      return cur;
    });
  };

  // ---------------- Keyboard ----------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input, textarea, select');
      if (e.key === 'Escape') {
        if (selected !== null) setSelected(null);
        else onClose();
      }
      if (typing) return;
      if (e.key === 'ArrowLeft' && onPrev) onPrev();
      if (e.key === 'ArrowRight' && onNext) onNext();
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null) update(selected, { hidden: true });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const sel = bubbles.find((b) => b.id === selected) ?? null;
  const shownSrc = showOriginal ? page.originalBase64 : preview;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink-950">
      {/* Top bar */}
      <div className="flex items-center gap-2 border-b border-ink-800 bg-ink-900 px-4 py-2.5">
        <button className="btn-icon" onClick={onClose} title="Đóng (Esc)">
          <X className="h-4 w-4" />
        </button>
        <div className="mr-2 min-w-0">
          <div className="truncate text-sm font-semibold text-white">{page.chapterTitle}</div>
          <div className="text-[11px] text-ink-500">Trình sửa bong bóng thoại</div>
        </div>
        <button className="btn-icon" onClick={onPrev} disabled={!onPrev} title="Trang trước (←)">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button className="btn-icon" onClick={onNext} disabled={!onNext} title="Trang sau (→)">
          <ChevronRight className="h-4 w-4" />
        </button>

        <div className="ml-auto flex items-center gap-2">
          <span className="hidden items-center gap-1.5 font-mono text-[11px] text-ink-500 sm:flex">
            {rendering ? <Loader2 className="h-3 w-3 animate-spin text-hanko" /> : lastMs !== null && `vẽ lại ${Math.round(lastMs)}ms`}
          </span>
          <button
            className={`btn-ghost py-1.5 text-xs ${showOriginal ? 'border-hanko/60 text-white' : ''}`}
            onMouseDown={() => setShowOriginal(true)}
            onMouseUp={() => setShowOriginal(false)}
            onMouseLeave={() => setShowOriginal(false)}
            title="Giữ để xem ảnh gốc"
          >
            <ImageIcon className="h-3.5 w-3.5" /> Giữ xem gốc
          </button>
          <button className="btn-ghost py-1.5 text-xs" onClick={() => setShowBoxes((s) => !s)}>
            {showBoxes ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />} Khung
          </button>
          <button className="btn-ghost py-1.5 text-xs" onClick={addBubble}>
            <Plus className="h-3.5 w-3.5" /> Thêm ô chữ
          </button>
          <button className="btn-ghost py-1.5 text-xs" onClick={retranslate} disabled={retranslating}>
            {retranslating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Dịch lại trang
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Canvas area */}
        <div className="screentone min-w-0 flex-1 overflow-auto" onPointerDown={() => setSelected(null)}>
          <div className="mx-auto w-fit p-6">
            <div
              ref={imgWrapRef}
              className="relative select-none shadow-2xl shadow-black/60"
              style={{ width: `min(${page.width}px, calc(100vw - 420px))`, maxWidth: '100%' }}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            >
              <img src={shownSrc} alt="Trang đang sửa" className="block h-auto w-full" draggable={false} />

              {showBoxes &&
                !showOriginal &&
                bubbles.map((b) => {
                  const isSel = b.id === selected;
                  const tb = b.textBox;
                  return (
                    <div key={b.id}>
                      {/* OCR / inpaint area */}
                      {isSel && (
                        <div
                          className="pointer-events-none absolute border border-dashed border-sky-400/70"
                          style={rectStyle(b.box, scale)}
                        />
                      )}
                      {/* Text area (draggable) */}
                      <div
                        className={`group absolute cursor-move rounded-sm transition-[background,border-color] ${
                          isSel
                            ? 'border-2 border-hanko bg-hanko/5'
                            : b.hidden
                              ? 'border border-dashed border-ink-500/70 bg-[repeating-linear-gradient(45deg,#0003_0_4px,transparent_4px_8px)]'
                              : 'border border-hanko/40 hover:border-hanko hover:bg-hanko/10'
                        }`}
                        style={rectStyle(tb, scale)}
                        onPointerDown={(e) => onPointerDown(e, b, 'move')}
                        onDoubleClick={() => setSelected(b.id)}
                      >
                        <span
                          className={`absolute -left-px -top-5 rounded-t px-1.5 font-mono text-[10px] leading-5 ${
                            isSel ? 'bg-hanko text-white' : 'bg-black/70 text-ink-200 opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          {b.id}
                          {b.hidden ? ' · ẩn' : ''}
                        </span>
                        {isSel && (
                          <div
                            className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border-2 border-white bg-hanko"
                            onPointerDown={(e) => onPointerDown(e, b, 'resize')}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}

              {/* Inline quick editor under the selected bubble */}
              {sel && !showOriginal && !drag && (
                <InlineEditor
                  key={sel.id}
                  bubble={sel}
                  scale={scale}
                  pageWidth={page.width}
                  onChange={(t) => update(sel.id, { translatedText: t })}
                  onDone={() => setSelected(null)}
                />
              )}
            </div>
          </div>
        </div>

        {/* Side panel */}
        <aside className="flex w-[360px] shrink-0 flex-col border-l border-ink-800 bg-ink-900">
          {sel ? (
            <BubbleProps
              bubble={sel}
              onChange={(p) => update(sel.id, p)}
              onReset={() => update(sel.id, { textBox: { ...sel.box } })}
              onDelete={() => removeBubble(sel.id)}
              onBack={() => setSelected(null)}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-ink-800 px-4 py-3">
                <div className="text-sm font-semibold text-white">{bubbles.length} bong bóng</div>
                <div className="text-xs text-ink-500">Bấm vào khung trên ảnh hoặc chọn bên dưới để sửa. Kéo để di chuyển chữ.</div>
              </div>
              <ul className="min-h-0 flex-1 divide-y divide-ink-800 overflow-y-auto">
                {bubbles.map((b) => (
                  <li key={b.id}>
                    <button className="flex w-full gap-3 px-4 py-3 text-left transition hover:bg-ink-850" onClick={() => setSelected(b.id)}>
                      <span className="mt-0.5 font-mono text-xs text-ink-500">{String(b.id).padStart(2, '0')}</span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-sm ${b.hidden ? 'text-ink-500 line-through' : 'text-ink-200'}`}>
                          {b.translatedText || <em className="text-ink-500">(trống)</em>}
                        </span>
                        <span className="block truncate text-xs text-ink-500">{b.originalText}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const rectStyle = (b: Box, s: number): React.CSSProperties => ({
  left: b.x * s,
  top: b.y * s,
  width: b.w * s,
  height: b.h * s,
});

function InlineEditor({
  bubble,
  scale,
  pageWidth,
  onChange,
  onDone,
}: {
  bubble: Bubble;
  scale: number;
  pageWidth: number;
  onChange: (t: string) => void;
  onDone: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const width = Math.max(240, Math.min(360, bubble.textBox.w * scale));
  const left = clamp(bubble.textBox.x * scale, 0, Math.max(0, pageWidth * scale - width));
  return (
    <div
      className="absolute z-20 rounded-lg border border-ink-600 bg-ink-850/95 p-2 shadow-2xl backdrop-blur"
      style={{ left, top: (bubble.textBox.y + bubble.textBox.h) * scale + 8, width }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <textarea
        ref={ref}
        className="field min-h-16 resize-y text-[13px]"
        value={bubble.translatedText}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onDone();
        }}
      />
      <div className="mt-1 flex items-center justify-between text-[10px] text-ink-500">
        <span className="truncate pr-2" title={bubble.originalText}>
          {bubble.originalText}
        </span>
        <span className="shrink-0 font-mono">Ctrl+Enter</span>
      </div>
    </div>
  );
}

function BubbleProps({
  bubble,
  onChange,
  onReset,
  onDelete,
  onBack,
}: {
  bubble: Bubble;
  onChange: (p: Partial<Bubble>) => void;
  onReset: () => void;
  onDelete: () => void;
  onBack: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-3">
        <button className="btn-icon -ml-2" onClick={onBack} title="Quay lại danh sách">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="text-sm font-semibold text-white">Bong bóng #{bubble.id}</div>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        <div>
          <label className="label">Lời thoại tiếng Việt</label>
          <textarea className="field min-h-24 resize-y" value={bubble.translatedText} onChange={(e) => onChange({ translatedText: e.target.value })} />
        </div>
        <div>
          <label className="label">Văn bản gốc (OCR)</label>
          <textarea
            className="field min-h-16 resize-y font-mono text-xs"
            value={bubble.originalText}
            onChange={(e) => onChange({ originalText: e.target.value })}
            title="Sửa lỗi OCR rồi bấm “Dịch lại trang” để dịch lại"
          />
          <p className="mt-1 text-[11px] text-ink-500">Sửa lỗi OCR ở đây rồi bấm “Dịch lại trang”.</p>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="label mb-0 flex items-center gap-1.5">
              <Type className="h-3 w-3" /> Cỡ chữ
            </span>
            <Toggle label="Tự động" checked={bubble.fontSize === null} onChange={(auto) => onChange({ fontSize: auto ? null : 20 })} />
          </div>
          {bubble.fontSize !== null && (
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={8}
                max={90}
                value={bubble.fontSize}
                onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
                className="flex-1 accent-hanko"
              />
              <span className="w-10 text-right font-mono text-xs text-ink-300">{bubble.fontSize}px</span>
            </div>
          )}
        </div>

        <ColorRow label="Màu chữ" value={bubble.color} fallback="#111111" onChange={(color) => onChange({ color })} />
        <ColorRow
          label="Màu nền (che chữ gốc)"
          value={bubble.bgColor}
          fallback={bubble.sampledBg ?? '#ffffff'}
          onChange={(bgColor) => onChange({ bgColor })}
        />

        <div className="space-y-2.5 rounded-lg border border-ink-800 p-3">
          <Toggle label="Viền chữ (cho chữ đè lên tranh)" checked={bubble.stroke} onChange={(stroke) => onChange({ stroke })} />
          <Toggle label="Ẩn bong bóng này (giữ chữ gốc)" checked={bubble.hidden} onChange={(hidden) => onChange({ hidden })} />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button className="btn-ghost text-xs" onClick={onReset}>
            <RotateCcw className="h-3.5 w-3.5" /> Vị trí gốc
          </button>
          <button className="btn-ghost text-xs text-hanko" onClick={onDelete}>
            <Trash2 className="h-3.5 w-3.5" /> Xóa ô
          </button>
        </div>
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-500">
          <Move className="mt-0.5 h-3 w-3 shrink-0" /> Kéo khung đỏ để di chuyển chữ, kéo góc dưới phải để đổi kích thước. Khung xanh nét đứt là vùng
          được tô nền che chữ gốc.
        </p>
      </div>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-xs text-ink-300">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition ${checked ? 'bg-hanko' : 'bg-ink-700'}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
      </button>
    </label>
  );
}

function ColorRow({
  label,
  value,
  fallback,
  onChange,
}: {
  label: string;
  value: string | null;
  fallback: string;
  onChange: (v: string | null) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="label mb-0">{label}</span>
        <Toggle label="Tự động" checked={value === null} onChange={(auto) => onChange(auto ? null : fallback)} />
      </div>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={(value ?? fallback).slice(0, 7)}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-10 cursor-pointer rounded border border-ink-700 bg-transparent"
        />
        <span className="font-mono text-xs text-ink-400">{value ?? `${fallback} (tự động)`}</span>
      </div>
    </div>
  );
}
