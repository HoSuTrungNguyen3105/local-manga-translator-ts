import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Globe, Loader2, PanelLeftClose, PanelLeftOpen, Trash2 } from 'lucide-react';
import BubbleEditor from './components/BubbleEditor';
import PageGallery from './components/PageGallery';
import SettingsPanel from './components/SettingsPanel';
import { useUserscriptBridge } from './hooks/useUserscriptBridge';
import { zipTranslatedPages } from './lib/files';
import { clearPages } from './lib/pipeline';
import { usePages } from './lib/store';

export default function App() {
  const pages = usePages();
  const [chapter, setChapter] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sidebar, setSidebar] = useState(true);
  const [zipPct, setZipPct] = useState<number | null>(null);
  const knownChapters = useRef(new Set<string>());
  const bridge = useUserscriptBridge();

  // Chapters ordered by first appearance
  const chapters = useMemo(() => {
    const first = new Map<string, number>();
    for (const p of pages.values()) {
      const t = first.get(p.chapterTitle);
      if (t === undefined || p.createdAt < t) first.set(p.chapterTitle, p.createdAt);
    }
    return [...first.entries()].sort((a, b) => a[1] - b[1]).map(([c]) => c);
  }, [pages]);

  // Follow new chapters automatically (e.g. user opened the next chapter on novelcool)
  useEffect(() => {
    let newest: string | null = null;
    for (const c of chapters) {
      if (!knownChapters.current.has(c)) {
        knownChapters.current.add(c);
        newest = c;
      }
    }
    if (newest) setChapter(newest);
    else if (chapter && !chapters.includes(chapter)) setChapter(chapters.at(-1) ?? null);
    if (chapters.length === 0) knownChapters.current.clear();
  }, [chapters, chapter]);

  const chapterPages = useMemo(
    () =>
      [...pages.values()]
        .filter((p) => p.chapterTitle === chapter)
        .sort((a, b) => a.index - b.index || a.createdAt - b.createdAt),
    [pages, chapter],
  );

  const translatedCount = useMemo(() => [...pages.values()].filter((p) => p.translatedBase64).length, [pages]);

  // Warn before closing the tab – results only live in memory
  useEffect(() => {
    if (translatedCount === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [translatedCount]);

  const editable = chapterPages.filter((p) => p.translatedBase64);
  const editIdx = editable.findIndex((p) => p.pageId === editingId);
  const editing = editIdx >= 0 ? editable[editIdx] : null;

  const downloadAll = async () => {
    setZipPct(0);
    try {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
      await zipTranslatedPages([...pages.values()], `manga-dich-${stamp}.zip`, (p) => setZipPct(Math.round(p)));
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setZipPct(null);
    }
  };

  const clearAll = () => {
    if (confirm('Xóa toàn bộ trang đã dịch? (Nên tải ZIP trước – ảnh không được lưu ở đâu khác)')) clearPages();
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-ink-800 bg-ink-900 px-4">
        <button className="btn-icon" onClick={() => setSidebar((s) => !s)} title="Ẩn/hiện cài đặt">
          {sidebar ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
        </button>
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-hanko text-[13px] font-black text-white shadow-lg shadow-hanko/20">
            VI
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-white">Manga Dịch</div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-ink-500">Chạy 100% trên trình duyệt</div>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <BridgePill connected={bridge.connected} />
          <a className="btn-ghost py-1.5 text-xs" href={`${import.meta.env.BASE_URL}manga-translator.user.js`} target="_blank" rel="noreferrer" title="Mở để cài bằng Tampermonkey">
            <Globe className="h-3.5 w-3.5" /> Userscript
          </a>
          <button className="btn-ghost py-1.5 text-xs" onClick={clearAll} disabled={pages.size === 0}>
            <Trash2 className="h-3.5 w-3.5" /> Xóa tất cả
          </button>
          <button className="btn-primary py-1.5 text-xs" onClick={downloadAll} disabled={translatedCount === 0 || zipPct !== null}>
            {zipPct !== null ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
            {zipPct !== null ? `Đang nén ${zipPct}%` : `Tải tất cả ảnh (ZIP)${translatedCount ? ` · ${translatedCount}` : ''}`}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {sidebar && (
          <aside className="w-[340px] shrink-0 overflow-y-auto border-r border-ink-800 bg-ink-900">
            <SettingsPanel />
          </aside>
        )}
        <main className="min-w-0 flex-1">
          <PageGallery chapters={chapters} chapter={chapter} onChapter={setChapter} pages={chapterPages} onEdit={setEditingId} />
        </main>
      </div>

      {editing && (
        <BubbleEditor
          page={editing}
          onClose={() => setEditingId(null)}
          onPrev={editIdx > 0 ? () => setEditingId(editable[editIdx - 1].pageId) : undefined}
          onNext={editIdx < editable.length - 1 ? () => setEditingId(editable[editIdx + 1].pageId) : undefined}
        />
      )}
    </div>
  );
}

function BridgePill({ connected }: { connected: boolean }) {
  return (
    <span
      className={`hidden items-center gap-2 rounded-full border border-ink-700 px-3 py-1 text-xs lg:inline-flex ${connected ? 'text-jade' : 'text-ink-400'}`}
      title={connected ? 'Userscript đang chạy trong tab này và sẵn sàng nhận ảnh' : 'Chưa thấy userscript – cài Tampermonkey script để dịch trực tiếp trên trang truyện'}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-jade' : 'bg-ink-500'}`} />
      {connected ? 'Userscript đã kết nối' : 'Chưa có userscript'}
    </span>
  );
}
