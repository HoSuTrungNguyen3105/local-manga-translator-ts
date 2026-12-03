import { useRef, useState } from 'react';
import JSZip from 'jszip';
import { Loader2, Upload } from 'lucide-react';
import { fileToDataUrl } from '../lib/files';
import { addPage } from '../lib/pipeline';

const IMAGE_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
const naturalSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Drag & drop local images or .zip/.cbz archives to translate without the userscript.
 * Everything runs in the browser; pages are processed in the background (see lib/pipeline.ts).
 */
export default function UploadDropzone({ compact = false }: { compact?: boolean }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    try {
      // Expand archives into individual images
      const jobs: Array<{ name: string; blob: Blob; chapter: string }> = [];
      const looseChapter = `Tải lên ${new Date().toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}`;
      for (const f of list) {
        if (/\.(zip|cbz)$/i.test(f.name)) {
          setBusy(`Đang giải nén ${f.name}…`);
          const zip = await JSZip.loadAsync(f);
          const entries = Object.values(zip.files)
            .filter((e) => !e.dir && IMAGE_RE.test(e.name) && !e.name.startsWith('__MACOSX'))
            .sort((a, b) => naturalSort(a.name, b.name));
          for (const e of entries) {
            const ext = e.name.split('.').pop()!.toLowerCase();
            const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
            const data = await e.async('arraybuffer');
            jobs.push({ name: e.name, blob: new Blob([data], { type: mime }), chapter: f.name.replace(/\.(zip|cbz)$/i, '') });
          }
        } else if (f.type.startsWith('image/') || IMAGE_RE.test(f.name)) {
          jobs.push({ name: f.name, blob: f, chapter: looseChapter });
        }
      }
      jobs.sort((a, b) => (a.chapter === b.chapter ? naturalSort(a.name, b.name) : 0));

      let i = 0;
      for (const job of jobs) {
        i++;
        setBusy(`Đang đọc ${i}/${jobs.length}…`);
        const imageBase64 = await fileToDataUrl(job.blob);
        void addPage({ imageBase64, chapterTitle: job.chapter, index: i, source: 'upload' });
      }
    } catch (e) {
      alert(`Lỗi tải lên: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        handleFiles(e.dataTransfer.files);
      }}
      onClick={() => !busy && inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
      className={`group cursor-pointer rounded-xl border-2 border-dashed transition ${
        over ? 'border-hanko bg-hanko-soft' : 'border-ink-700 hover:border-ink-500'
      } ${compact ? 'px-4 py-3' : 'px-6 py-12'}`}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/*,.zip,.cbz"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <div className={`flex items-center gap-3 ${compact ? '' : 'flex-col text-center'}`}>
        <div
          className={`flex items-center justify-center rounded-full bg-ink-800 text-ink-300 transition group-hover:text-hanko ${
            compact ? 'h-8 w-8' : 'h-14 w-14'
          }`}
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className={compact ? 'h-4 w-4' : 'h-6 w-6'} />}
        </div>
        <div>
          <div className={`font-medium text-ink-200 ${compact ? 'text-sm' : 'text-base'}`}>
            {busy ?? 'Kéo thả ảnh hoặc file ZIP/CBZ vào đây'}
          </div>
          {!busy && <div className="text-xs text-ink-500">hoặc bấm để chọn file – dịch offline không cần userscript</div>}
        </div>
      </div>
    </div>
  );
}
