import { useState } from 'react';
import {
  AlertTriangle,
  Columns2,
  Download,
  FileArchive,
  Globe,
  Languages,
  Loader2,
  MoreHorizontal,
  PenLine,
  RefreshCw,
  ScanSearch,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { dataUrlToBlob, downloadBlob, safeName, zipTranslatedPages } from '../lib/files';
import { deletePage, redetectPage, retranslatePage } from '../lib/pipeline';
import { STATUS_LABEL, type ClientPage } from '../types';
import UploadDropzone from './UploadDropzone';

type ViewMode = 'split' | 'vi';

interface Props {
  chapters: string[];
  chapter: string | null;
  onChapter: (c: string) => void;
  pages: ClientPage[];
  onEdit: (pageId: string) => void;
}

export default function PageGallery({ chapters, chapter, onChapter, pages, onEdit }: Props) {
  const [view, setView] = useState<ViewMode>('split');
  const [zipping, setZipping] = useState(false);

  const done = pages.filter((p) => p.translatedBase64);
  const processing = pages.filter((p) => !['done', 'error'].includes(p.status)).length;

  const exportZip = async () => {
    if (!chapter || done.length === 0) return;
    setZipping(true);
    try {
      await zipTranslatedPages(pages, `${safeName(chapter)} VI.zip`);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setZipping(false);
    }
  };

  if (chapters.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-8">
        <div className="w-full max-w-xl space-y-8">
          <div className="space-y-3 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-hanko-soft text-hanko">
              <Languages className="h-8 w-8" />
            </div>
            <h2 className="text-2xl font-bold text-white">Chưa có trang nào</h2>
            <p className="text-sm leading-relaxed text-ink-400">
              Giữ tab này mở, rồi mở một chương trên <span className="text-ink-200">novelcool.com</span> với userscript đã cài và bấm{' '}
              <span className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-xs text-ink-200">Translate Visible</span> – ảnh được
              chuyển sang tab này để dịch ngay trong trình duyệt. Hoặc tải ảnh lên trực tiếp:
            </p>
          </div>
          <UploadDropzone />
          <div className="text-center">
            <a className="inline-flex items-center gap-1.5 text-sm text-hanko hover:underline" href="/manga-translator.user.js" target="_blank" rel="noreferrer">
              <Globe className="h-4 w-4" /> Cài userscript Tampermonkey
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3 border-b border-ink-800 bg-ink-900/60 px-5 py-3 backdrop-blur">
        <select
          className="field w-auto max-w-xs py-1.5 font-medium"
          value={chapter ?? ''}
          onChange={(e) => onChapter(e.target.value)}
          aria-label="Chọn chương"
        >
          {chapters.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <span className="text-xs text-ink-400">
          {done.length}/{pages.length} trang
          {processing > 0 && (
            <span className="ml-2 inline-flex items-center gap-1 text-amber">
              <Loader2 className="h-3 w-3 animate-spin" /> {processing} đang xử lý
            </span>
          )}
        </span>

        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-md border border-ink-700 bg-ink-900 p-0.5">
            <button
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs ${view === 'split' ? 'bg-ink-700 text-white' : 'text-ink-400'}`}
              onClick={() => setView('split')}
            >
              <Columns2 className="h-3.5 w-3.5" /> Gốc | VI
            </button>
            <button
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs ${view === 'vi' ? 'bg-ink-700 text-white' : 'text-ink-400'}`}
              onClick={() => setView('vi')}
            >
              <Square className="h-3.5 w-3.5" /> Chỉ VI
            </button>
          </div>
          <button className="btn-ghost py-1.5" onClick={exportZip} disabled={zipping || done.length === 0}>
            {zipping ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileArchive className="h-4 w-4" />}
            Tải ZIP chương
          </button>
        </div>
      </div>

      {/* Pages */}
      <div className="flex-1 overflow-y-auto">
        <div className={`mx-auto space-y-6 px-5 py-6 ${view === 'split' ? 'max-w-6xl' : 'max-w-3xl'}`}>
          {pages.map((p, i) => (
            <PageCard key={p.pageId} page={p} number={i + 1} view={view} onEdit={() => onEdit(p.pageId)} />
          ))}
          <div className="pt-2">
            <div className="mb-2 flex items-center gap-2 text-xs text-ink-500">
              <Upload className="h-3.5 w-3.5" /> Thêm trang
            </div>
            <UploadDropzone compact />
          </div>
        </div>
      </div>
    </div>
  );
}

function PageCard({ page, number, view, onEdit }: { page: ClientPage; number: number; view: ViewMode; onEdit: () => void }) {
  const [menu, setMenu] = useState(false);
  const working = !['done', 'error'].includes(page.status);
  const visibleBubbles = page.bubbles.filter((b) => !b.hidden).length;

  const download = () => {
    if (page.translatedBase64) downloadBlob(dataUrlToBlob(page.translatedBase64), `${safeName(page.chapterTitle)}-${String(number).padStart(3, '0')}.jpg`);
  };

  return (
    <article className="overflow-hidden rounded-xl border border-ink-800 bg-ink-900">
      <header className="flex items-center gap-3 border-b border-ink-800 px-4 py-2.5">
        <span className="font-mono text-xs text-ink-500">#{String(number).padStart(2, '0')}</span>
        <StatusBadge page={page} />
        {page.status === 'done' && <span className="text-xs text-ink-500">{visibleBubbles} bong bóng</span>}
        <span className="text-xs text-ink-600">
          {page.width}×{page.height}
        </span>
        <div className="relative ml-auto flex items-center gap-1">
          <button className="btn-primary px-2.5 py-1 text-xs" onClick={onEdit} disabled={!page.translatedBase64}>
            <PenLine className="h-3.5 w-3.5" /> Sửa bong bóng
          </button>
          <button className="btn-icon" onClick={download} disabled={!page.translatedBase64} title="Tải ảnh">
            <Download className="h-4 w-4" />
          </button>
          <button className="btn-icon" onClick={() => setMenu((m) => !m)} title="Thêm">
            <MoreHorizontal className="h-4 w-4" />
          </button>
          {menu && (
            <div
              className="absolute right-0 top-9 z-20 w-52 overflow-hidden rounded-lg border border-ink-700 bg-ink-850 py-1 shadow-2xl"
              onMouseLeave={() => setMenu(false)}
            >
              <MenuItem
                icon={RefreshCw}
                label="Dịch lại (giữ vị trí)"
                disabled={working || page.bubbles.length === 0}
                onClick={() => {
                  setMenu(false);
                  void retranslatePage(page.pageId);
                }}
              />
              <MenuItem
                icon={ScanSearch}
                label="Nhận diện lại từ đầu"
                disabled={working}
                onClick={() => {
                  setMenu(false);
                  redetectPage(page.pageId);
                }}
              />
              <MenuItem
                icon={Trash2}
                label="Xóa trang"
                danger
                onClick={() => {
                  setMenu(false);
                  deletePage(page.pageId);
                }}
              />
            </div>
          )}
        </div>
      </header>

      {page.status === 'error' && (
        <div className="flex items-start gap-2 border-b border-hanko/20 bg-hanko-soft px-4 py-2 text-xs text-hanko">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="break-all">{page.error}</span>
        </div>
      )}

      <div className={`grid gap-px bg-ink-800 ${view === 'split' ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {view === 'split' && <Pane label="Gốc" src={page.originalBase64} page={page} />}
        <Pane label="Tiếng Việt" src={page.translatedBase64 ?? undefined} page={page} working={working} onClick={page.translatedBase64 ? onEdit : undefined} />
      </div>
    </article>
  );
}

function Pane({ label, src, page, working, onClick }: { label: string; src?: string; page: ClientPage; working?: boolean; onClick?: () => void }) {
  return (
    <div className="relative bg-ink-950">
      <span className="absolute left-2 top-2 z-10 rounded bg-black/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white backdrop-blur">
        {label}
      </span>
      {src ? (
        <img
          src={src}
          alt={`${label} – ${page.chapterTitle}`}
          className={`block h-auto w-full ${onClick ? 'cursor-zoom-in' : ''}`}
          onClick={onClick}
          loading="lazy"
        />
      ) : (
        <div className="screentone flex w-full items-center justify-center" style={{ aspectRatio: `${page.width || 3} / ${page.height || 4}` }}>
          {working ? (
            <div className="flex flex-col items-center gap-2 rounded-lg bg-ink-900/90 px-4 py-3 text-xs text-ink-300">
              <Loader2 className="h-5 w-5 animate-spin text-hanko" />
              {STATUS_LABEL[page.status]}…
            </div>
          ) : (
            <span className="text-xs text-ink-500">Không có ảnh</span>
          )}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ page }: { page: ClientPage }) {
  const color =
    page.status === 'done'
      ? 'bg-jade/15 text-jade'
      : page.status === 'error'
        ? 'bg-hanko-soft text-hanko'
        : 'bg-amber/15 text-amber';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${color}`}>
      {!['done', 'error'].includes(page.status) && <Loader2 className="h-3 w-3 animate-spin" />}
      {STATUS_LABEL[page.status]}
    </span>
  );
}

function MenuItem({
  icon: Icon,
  label,
  onClick,
  disabled,
  danger,
}: {
  icon: typeof Trash2;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition hover:bg-ink-700 disabled:opacity-40 ${
        danger ? 'text-hanko' : 'text-ink-200'
      }`}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon className="h-4 w-4" /> {label}
    </button>
  );
}
