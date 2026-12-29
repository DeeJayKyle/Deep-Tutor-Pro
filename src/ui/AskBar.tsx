import { useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import type { Workspace } from '../lib/model';
import { sortUnits } from '../lib/curriculum';
import { termLabel } from '../lib/scope';
import { askAssistant } from '../state/ask';
import { Button, Input } from './kit';

/** Things the assistant can do now, in the tutor's own courses. */
export function ideas(ws: Workspace): string[] {
  const first = sortUnits(ws.units)[0];
  if (!first) return ['Look for the Diploma in Pharmacy curriculum', 'What can you do for me?'];
  const noted = new Set(ws.notes.map((n) => n.topicId));
  const toWrite = sortUnits(ws.units).find((u) => u.topics.some((t) => !noted.has(t.id)));
  const examined = new Set(ws.papers.filter((p) => p.kind === 'exam').map((p) => p.unitId));
  const toExamine = sortUnits(ws.units).find((u) => !examined.has(u.id));
  return [toWrite && `Write lecture notes for ${termLabel(toWrite.year, toWrite.semester)}`, toExamine && `Set an exam for ${toExamine.title}`, `Make questions for ${first.title}`].filter((x): x is string => !!x);
}

/** Tell the assistant what to do, from the Home page. */
export function AskBar({ ws }: { ws: Workspace }) {
  const [text, setText] = useState('');
  return (
    <section aria-label="Assistant" className="mb-5 rounded-xl border border-accent/40 bg-panel p-4">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) askAssistant(text);
        }}
      >
        <div className="relative min-w-0 flex-1">
          <MessageCircle aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-accent" />
          <Input className="pl-9" aria-label="Tell the assistant what you need" placeholder="Tell the assistant what you need…" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <Button type="submit" variant="primary" aria-label="Ask" icon={<Send className="h-4 w-4" />} disabled={!text.trim()} />
      </form>
      <ul aria-label="Ideas" className="mt-3 flex flex-wrap gap-2">
        {ideas(ws).map((x) => (
          <li key={x}>
            <button type="button" onClick={() => askAssistant(x)} className="rounded-full border border-line px-3 py-1 text-left text-xs text-muted hover:border-accent hover:text-ink">
              {x}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
