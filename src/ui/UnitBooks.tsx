import { useEffect, useRef, useState } from 'react';
import { BookDown, BookPlus, ExternalLink, Plus, Search } from 'lucide-react';
import { whereToGet } from '../lib/books';
import type { Unit } from '../lib/model';
import { addOpenBook, citationOf, heldBook, lookUpBooks, suggestBooks, type Suggestion } from '../state/books';
import { useJobs } from '../state/jobs';
import { patch, store, useWorkspace } from '../state/store';
import { A, Badge, Button, Card, useAction, useUi } from './kit';

function Where({ title, authors }: { title: string; authors: string[] }) {
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs text-accent">Where to get it</summary>
      <ul className="mt-1 space-y-1">
        {whereToGet({ title, authors }).map((w) => (
          <li key={w.label}>
            <a href={w.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center gap-1 text-xs hover:text-accent">
              {w.label} <ExternalLink className="h-3 w-3" />
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The reading list of a unit: what is in the library, what is not and where to get it, and more books. */
export function UnitBooks({ unit }: { unit: Unit }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { run, busy } = useAction();
  const looking = useJobs().some((j) => j.id === 'find-books' && j.status === 'running');
  const [step, setStep] = useState('');
  const [more, setMore] = useState<{ found: Suggestion[]; dropped: number } | null>(null);
  const abort = useRef(new AbortController());
  useEffect(() => {
    abort.current = new AbortController();
    return () => abort.current.abort();
  }, []);
  const suggest = () => run('suggest', async () => setMore(await suggestBooks(unit, abort.current.signal, setStep))).finally(() => setStep(''));
  const list = (s: Suggestion) => {
    const now = store.get().units.find((u) => u.id === unit.id);
    const citation = citationOf(s.record);
    if (now && !now.references.includes(citation)) patch('units', unit.id, { references: [...now.references, citation] });
    return citation;
  };
  const download = (s: Suggestion) =>
    run(s.record.url, async () => {
      const ref = await addOpenBook(s.open!, { unitIds: [unit.id], citation: citationOf(s.record), signal: abort.current.signal, onProgress: (m, f) => setStep(f ? `${m} ${Math.round(f * 100)}%` : m) });
      list(s);
      toast(`${ref.name} is in the library`);
    }).finally(() => setStep(''));
  return (
    <Card title="Recommended books">
      {unit.references.length === 0 ? (
        <p className="mb-3 text-sm text-muted">The curriculum names no books for this unit.</p>
      ) : (
        <ul className="mb-3 space-y-3 text-xs">
          {unit.references.map((c, i) => {
            const held = heldBook(ws.references, c);
            const have = held && !held.recordOnly;
            return (
              <li key={i}>
                {c}
                <span className={`block ${have ? 'text-good' : 'text-muted'}`}>
                  {have ? <A to={`/library/${held.id}`}>In your library</A> : held ? <A to={`/library/${held.id}`}>No free copy added: see its details</A> : 'Not in your library'}
                </span>
                {!have && <Where title={held?.name ?? c.slice(0, 160)} authors={[]} />}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {unit.references.length > 0 && (
          <Button size="sm" icon={<Search className="h-3.5 w-3.5" />} busy={looking} onClick={() => void run('books', () => lookUpBooks([unit.id]))}>
            Find and download
          </Button>
        )}
        <Button size="sm" icon={<BookPlus className="h-3.5 w-3.5" />} busy={busy === 'suggest'} disabled={!!busy} onClick={() => void suggest()}>
          Suggest more books
        </Button>
      </div>
      {step && (
        <p role="status" className="mt-2 text-xs">
          {step}
        </p>
      )}
      {more && (
        <div className="mt-3 border-t border-line pt-3">
          {more.found.length === 0 && <p className="text-sm text-muted">No suggestion was found in the library catalogue.</p>}
          <ul className="space-y-3 text-xs">
            {more.found.map((s) => {
              const have = heldBook(ws.references, citationOf(s.record));
              return (
                <li key={s.record.url}>
                  <a href={s.record.url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium hover:text-accent">
                    {s.record.title} <ExternalLink className="inline h-3 w-3" />
                  </a>
                  <span className="block text-muted">{[s.record.authors.slice(0, 3).join(', '), s.record.year || ''].filter(Boolean).join(' · ')}</span>
                  {s.topics && <span className="block">For: {s.topics}</span>}
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {have && !have.recordOnly ? (
                      <Badge tone="good">In your library</Badge>
                    ) : s.open ? (
                      <Button size="sm" icon={<BookDown className="h-3.5 w-3.5" />} busy={busy === s.record.url} disabled={!!busy} onClick={() => void download(s)}>
                        Download ({s.open.license})
                      </Button>
                    ) : null}
                    {unit.references.includes(citationOf(s.record)) ? (
                      <span className="text-good">On the list</span>
                    ) : (
                      <Button size="sm" variant="ghost" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => list(s)}>
                        Add to the list
                      </Button>
                    )}
                  </div>
                  {!s.open && <Where title={s.record.title} authors={s.record.authors} />}
                </li>
              );
            })}
          </ul>
          {more.dropped > 0 && <p className="mt-2 text-xs text-muted">{more.dropped} left out: not found in the library catalogue (Open Library), or named twice.</p>}
        </div>
      )}
      <p className="mt-3 text-xs text-muted">Only books that are free to use are downloaded: open licence (OpenAlex) or out of copyright (Internet Archive).</p>
    </Card>
  );
}
