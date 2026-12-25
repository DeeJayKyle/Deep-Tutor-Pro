import { useEffect, useRef, useState } from 'react';
import { BookOpen, Search, Send, Sparkles, X } from 'lucide-react';
import type { SearchHit } from '../lib/engine/protocol';
import type { Plan, Reference } from '../lib/model';
import { ai } from '../lib/ai/router';
import { searchLibrary } from '../lib/db';
import { unitLabel } from '../lib/workspace';
import { soundsLikeCommand, understand } from '../state/assistant';
import { programmeTitle, unitReferences } from '../state/helpers';
import { usePlace } from '../state/place';
import { useWorkspace } from '../state/store';
import { Markdown } from './Markdown';
import { PlanCard } from './PlanCard';
import { Snippet } from './previews';
import { A, Button, Input, Textarea, useAction, useUi } from './kit';

interface Answer {
  question: string;
  text: string;
  model: string;
  sources: Record<string, Reference | null>;
  plan?: Plan;
}

/** Right-hand pane: the sources behind the open unit, note or paper, and the AI copilot that answers from them. */
export function Inspector({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const place = usePlace();
  const refs = place.unit ? unitReferences(ws, place.unit) : ws.references;
  const about = place.note?.title ?? place.paper?.title ?? (place.unit ? unitLabel(place.unit) : 'your whole library');
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className="text-sm font-semibold">Sources & AI Copilot</span>
        <button type="button" aria-label="Close sources and copilot" onClick={onClose} className="rounded-md p-1 text-muted hover:bg-panel2 hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        <Sources refs={refs} linked={!!place.unit} unitId={place.unit?.id} />
        <Copilot key={place.note?.id ?? place.paper?.id ?? place.unit?.id ?? ''} refs={refs} about={about} />
      </div>
    </div>
  );
}

function Sources({ refs, linked, unitId }: { refs: Reference[]; linked: boolean; unitId?: string }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ q: string; hits: SearchHit[] } | null>(null);
  const query = q.trim();
  useEffect(() => {
    if (query.length < 2) return;
    let on = true;
    const t = setTimeout(() => {
      searchLibrary(query, refs, { refIds: refs.map((r) => r.id), limit: 12 }).then(
        (hits) => on && setFound({ q: query, hits }),
        () => on && setFound({ q: query, hits: [] }),
      );
    }, 120);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [query, refs]);
  return (
    <section aria-label="Sources">
      <div className="mb-2 text-xs font-medium text-muted">{linked ? `References of this unit (${refs.length})` : `Library (${refs.length} documents)`}</div>
      {refs.length > 0 && (
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <Input className="!py-1.5 !pl-8 !text-xs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search inside these documents" aria-label="Search inside these documents" />
        </div>
      )}
      {query.length >= 2 && found ? (
        found.hits.length ? (
          <ul className="space-y-2">
            {found.hits.map((h, i) => (
              <li key={i} className="rounded-lg border border-line p-2 text-xs">
                <div className="mb-0.5 truncate font-medium">
                  <A to={`/library/${h.refId}`}>{refs.find((r) => r.id === h.refId)?.name ?? 'Document'}</A>
                  {h.place && <span className="text-muted"> · {h.place}</span>}
                </div>
                <p className="line-clamp-4">
                  <Snippet text={h.snippet || h.text.slice(0, 300)} />
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted">Nothing in these documents matches “{found.q}”.</p>
        )
      ) : refs.length ? (
        <ul className="space-y-1">
          {refs.slice(0, 12).map((r) => (
            <li key={r.id} className="flex items-center gap-2 text-xs">
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-muted" />
              <a href={`#/library/${r.id}`} className="truncate hover:text-accent" title={r.name}>
                {r.name}
              </a>
            </li>
          ))}
          {refs.length > 12 && <li className="text-xs text-muted">and {refs.length - 12} more</li>}
        </ul>
      ) : (
        <p className="text-xs text-muted">
          {linked ? 'No references linked yet. ' : 'Your library is empty. '}
          <A to={unitId ? `/units/${unitId}` : '/library'} query={unitId ? { tab: 'references' } : undefined}>
            Add references
          </A>
        </p>
      )}
    </section>
  );
}

function Copilot({ refs, about }: { refs: Reference[]; about: string }) {
  const ws = useWorkspace();
  const place = usePlace();
  const { busy, run } = useAction();
  const { toast } = useUi();
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState<Answer[]>([]);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const ask = () =>
    run('ask', async () => {
      const text = question.trim();
      if (!text) return;
      abort.current = new AbortController();
      const history = answers.slice(-3).flatMap((a) => [{ role: 'user' as const, content: a.question }, { role: 'assistant' as const, content: a.text }]);
      // Asked to do something in the app, it offers a plan, as the tutor chat does.
      if (soundsLikeCommand(text)) {
        const at = place.unit ? `\n(The lecturer has open: ${[unitLabel(place.unit), place.topic?.title, place.note && `the notes “${place.note.title}”`].filter(Boolean).join(', ')})` : '';
        const wish = await understand(text + at, history, abort.current.signal);
        if (wish.plan || wish.reply) {
          setAnswers((a) => [...a, { question: text, text: wish.reply || 'This is what I would do:', model: wish.model, sources: {}, plan: wish.plan }]);
          setQuestion('');
          return;
        }
      }
      // The best passages of the unit's documents go with the question, grouped by document as S1, S2…
      const hits = refs.length ? await searchLibrary(`${text} ${place.topic?.title ?? ''}`, refs, { refIds: refs.map((r) => r.id), limit: 10 }).catch(() => []) : [];
      const ids = [...new Set(hits.map((h) => h.refId))];
      const documents = ids.map((id, i) => ({ id: `S${i + 1}`, title: refs.find((r) => r.id === id)?.name ?? 'Document', text: hits.filter((h) => h.refId === id).map((h) => `${h.place ? `[${h.place}]\n` : ''}${h.text}`).join('\n\n') }));
      const open = place.note?.markdown.slice(0, 12_000);
      const context = [place.unit ? `${programmeTitle(ws, place.unit)} — ${unitLabel(place.unit)} (Year ${place.unit.year})` : '', place.topic ? `Topic: ${place.topic.title}` : '', open ? `The lecturer is working on these notes:\n${open}` : '', documents.length ? 'Cite the documents you use as [Source: S1].' : ''].filter(Boolean).join('\n\n');
      const res = await ai.solve({ mode: 'tutor', text, history, images: [], documents, context }, abort.current.signal);
      const cited = res.sources ? {} : Object.fromEntries(ids.map((id, i) => [`S${i + 1}`, refs.find((r) => r.id === id) ?? null]));
      setAnswers((a) => [...a, { question: text, text: res.answer, model: res.model, sources: cited }]);
      setQuestion('');
    });

  return (
    <section aria-label="AI Copilot">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
        <Sparkles className="h-3.5 w-3.5 text-accent" /> Ask about {about}
      </div>
      <div className="space-y-3">
        {answers.map((a, i) => (
          <div key={i} className="rounded-lg border border-line p-3">
            <p className="mb-1 text-xs font-medium">{a.question}</p>
            <Markdown source={a.text} citations={a.sources} className="!text-[13px]" />
            {a.plan && <PlanCard plan={a.plan} onChange={(plan) => setAnswers((list) => list.map((x, k) => (k === i ? { ...x, plan } : x)))} />}
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted">
              <span>{a.model} · check before use</span>
              <button type="button" className="hover:text-accent" onClick={() => void navigator.clipboard.writeText(a.text).then(() => toast('Answer copied', 'info'), () => toast('The answer could not be copied.', 'bad'))}>
                Copy
              </button>
            </div>
          </div>
        ))}
        <Textarea
          rows={3}
          value={question}
          aria-label="Question for the copilot"
          placeholder="Ask, or say what to do: “Write notes on this topic”, “Set a test”…"
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void ask();
          }}
        />
        <Button className="w-full" size="sm" variant="primary" icon={<Send className="h-3.5 w-3.5" />} busy={busy === 'ask'} disabled={!question.trim()} onClick={() => void ask()}>
          Ask Gemini
        </Button>
      </div>
    </section>
  );
}
