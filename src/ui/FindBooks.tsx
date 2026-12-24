import { useEffect, useRef, useState } from 'react';
import { BookDown, ExternalLink, Search } from 'lucide-react';
import { findOpenBooks, type OpenBook } from '../lib/books';
import { addOpenBook } from '../state/books';
import { useWorkspace } from '../state/store';
import { Badge, Button, Empty, Input, Modal, useAction, useUi } from './kit';

/** Books on a subject that anyone may read and keep. */
export function FindBooks({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { busy, run } = useAction();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<OpenBook[] | null>(null);
  const [step, setStep] = useState('');
  const abort = useRef(new AbortController());
  useEffect(() => {
    abort.current = new AbortController();
    return () => abort.current.abort();
  }, []);
  const add = (b: OpenBook) =>
    run(b.url, async () => {
      try {
        const ref = await addOpenBook(b, { signal: abort.current.signal, onProgress: (m, f) => setStep(f ? `${m} ${Math.round(f * 100)}%` : m) });
        toast(`${ref.name} is in the library`);
      } finally {
        setStep('');
      }
    });
  return (
    <Modal open wide onClose={onClose} title="Find free books online">
      <form
        className="mb-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run('search', async () => setFound(await findOpenBooks(q, abort.current.signal)));
        }}
      >
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Subject or title, e.g. pharmacology" aria-label="Subject or title" autoFocus />
        <Button type="submit" variant="primary" icon={<Search className="h-4 w-4" />} busy={busy === 'search'} disabled={q.trim().length < 3}>
          Search
        </Button>
      </form>
      <p className="mb-3 text-xs text-muted">Open-licence books from OpenAlex and books out of copyright from the Internet Archive. Look at the year: old medical books can hold advice that is no longer safe.</p>
      {step && (
        <p role="status" className="mb-3 text-xs">
          {step}
        </p>
      )}
      {found?.length === 0 && <Empty title="No free books found">Try fewer or other words.</Empty>}
      <ul className="divide-y divide-line">
        {found?.map((b) => {
          const held = ws.references.some((r) => r.url === b.url && !r.recordOnly);
          return (
            <li key={b.url} className="flex flex-wrap items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1 basis-60">
                <a href={b.url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium hover:text-accent">
                  {b.title} <ExternalLink className="inline h-3 w-3" />
                </a>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                  {b.year > 0 && <span>{b.year}</span>}
                  <span className="truncate">{b.authors.slice(0, 3).join(', ')}</span>
                  <Badge>{b.license}</Badge>
                  <span>{b.provider}</span>
                </div>
              </div>
              {held ? (
                <span className="text-xs text-good">In your library</span>
              ) : b.file || b.archiveId ? (
                <Button size="sm" icon={<BookDown className="h-3.5 w-3.5" />} busy={busy === b.url} disabled={!!busy} onClick={() => void add(b)}>
                  Add
                </Button>
              ) : (
                <span className="text-xs text-muted">Read on its page</span>
              )}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
