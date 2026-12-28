import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { openPdf } from '../lib/extract';
import { Button, Input, Spinner } from './kit';

type Pdf = Awaited<ReturnType<typeof openPdf>>;

/** The pages of a file that was kept, as they look on paper. */
export function PageViewer({ file, start = 1 }: { file: Blob; start?: number }) {
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [url, setUrl] = useState('');
  const [page, setPage] = useState(start);
  const [error, setError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = file.type.startsWith('image/');

  useEffect(() => {
    let off = false;
    let doc: Pdf | null = null;
    if (image) {
      const u = URL.createObjectURL(file);
      setUrl(u);
      return () => URL.revokeObjectURL(u);
    }
    openPdf(file).then(
      (d) => {
        doc = d;
        if (off) void d.loadingTask.destroy();
        else setPdf(d);
      },
      () => setError('This file cannot be shown here.'),
    );
    return () => {
      off = true;
      void doc?.loadingTask.destroy();
    };
  }, [file, image]);

  const n = pdf ? Math.min(Math.max(1, page), pdf.numPages) : 1;
  useEffect(() => {
    if (!pdf) return;
    let task: { cancel: () => void } | null = null;
    let off = false;
    void pdf.getPage(n).then((p) => {
      const el = canvas.current;
      if (off || !el) return;
      const width = el.parentElement!.clientWidth;
      const viewport = p.getViewport({ scale: (width / p.getViewport({ scale: 1 }).width) * Math.min(2, window.devicePixelRatio || 1) });
      el.width = viewport.width;
      el.height = viewport.height;
      const t = p.render({ canvas: el, viewport });
      task = t;
      t.promise.catch(() => undefined); // another page was asked for
    });
    return () => {
      off = true;
      task?.cancel();
    };
  }, [pdf, n]);

  if (error) return <p className="text-sm text-muted">{error}</p>;
  if (image) return <img src={url || undefined} alt="The original file" className="w-full rounded-lg border border-line" />;
  if (!pdf) return <Spinner label="Opening the file…" />;
  return (
    <div>
      <div className="mb-2 flex items-center justify-center gap-2 text-sm">
        <Button size="sm" aria-label="Page before" disabled={n <= 1} icon={<ChevronLeft className="h-4 w-4" />} onClick={() => setPage(n - 1)} />
        <Input type="number" aria-label="Page" className="!w-20 text-center" min={1} max={pdf.numPages} value={page} onChange={(e) => setPage(Number(e.target.value))} />
        <span className="text-muted">of {pdf.numPages}</span>
        <Button size="sm" aria-label="Page after" disabled={n >= pdf.numPages} icon={<ChevronRight className="h-4 w-4" />} onClick={() => setPage(n + 1)} />
      </div>
      <canvas ref={canvas} role="img" aria-label={`Page ${n}`} className="w-full rounded-lg border border-line bg-white" />
    </div>
  );
}
