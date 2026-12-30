import { inPractice } from '../lib/profiles';
import { startPractice } from '../state/practice';
import { plainText } from '../lib/markdown';
import { unitTerm } from '../lib/scope';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ClipboardList, Library, ListChecks, Zap, FileText, GraduationCap, Search, User, Users, CornerDownLeft } from 'lucide-react';
import { searchLibrary } from '../lib/db';
import { getPrefs, setPrefs } from '../lib/prefs';
import { TYPE_LABEL } from '../lib/papers';
import { setSettings, useWorkspace } from '../state/store';
import { isDark } from './theme';
import { navigate } from '../state/router';
import { fullName, unitLabel } from '../lib/workspace';
import { cx } from './kit';

interface Item {
  id: string;
  label: string;
  sub: string;
  hay: string; // what the search looks in, lower case
  to?: string;
  run?: () => void;
  kind: 'Command' | 'Question' | 'Document' | 'Screen' | 'Unit' | 'Topic' | 'Note' | 'Paper' | 'Student' | 'Class' | 'Programme';
}

const ICON = { Command: Zap, Question: ListChecks, Document: Library, Screen: Search, Unit: BookOpen, Topic: BookOpen, Note: FileText, Paper: ClipboardList, Student: User, Class: Users, Programme: GraduationCap };

/** Letters of `word` found in order inside one or more words of `text`, starting at a word: "phmc" finds "Pharmacology". */
function fuzzy(text: string, word: string): boolean {
  if (word.length < 3) return false;
  for (const start of text.matchAll(/\b\w/g)) {
    let at = start.index;
    if (text[at] !== word[0]) continue;
    let i = 1;
    for (at += 1; i < word.length && at < text.length; at += 1) if (text[at] === word[i]) i += 1;
    // Letters spread too far apart are chance, not a match.
    if (i === word.length && at - start.index <= word.length * 3) return true;
  }
  return false;
}

/** Ranks items by how well every word of the query matches (prefix matches first, near misses last). */
export function rankItems<T extends { label: string; sub: string; hay?: string }>(items: T[], query: string, limit = 12): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items.slice(0, limit);
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const label = item.label.toLowerCase();
    const hay = item.hay ?? `${label} ${item.sub.toLowerCase()}`;
    let score = 0;
    for (const w of words) {
      if (label.startsWith(w)) score += 4;
      else if (label.includes(` ${w}`)) score += 3;
      else if (label.includes(w)) score += 2;
      else if (hay.includes(w)) score += 1;
      else if (fuzzy(label, w)) score += 0.25;
      else {
        score = -1;
        break;
      }
    }
    if (score >= 0) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.item.label.length - b.item.label.length).slice(0, limit).map((x) => x.item);
}

const SCREENS: [string, string][] = [
  ['Home', '/'],
  ['Curriculum', '/curriculum'],
  ['Import a curriculum', '/curriculum?import=1'],
  ['Classes & units', '/units'],
  ['Reference library', '/library'],
  ['Lecture notes', '/notes'],
  ['Exams & coursework', '/assessments'],
  ['New exam or assignment', '/assessments/new'],
  ['Question bank', '/bank'],
  ['Students & marks', '/students'],
  ['Solve & mark', '/solve'],
  ['Assistant', '/research'],
  ['Timetable', '/timetable'],
  ['Exam timetable', '/timetable/exams'],
  ['Teaching hours', '/timetable/hours'],
  ['Placements', '/students/placements'],
  ['Schemes of work & lesson plans', '/scheme'],
  ['Share with colleagues or students', '/share'],
  ['Department overview', '/department'],
  ['Recycle bin', '/bin'],
  ['Settings', '/settings'],
  ['Grading settings', '/settings?tab=grading'],
  ['Accounts & cloud', '/settings?tab=accounts'],
  ['Backup & data', '/settings?tab=data'],
  ['Appearance, text size and updates', '/settings?tab=look'],
];

/** Another dialog (a form, a question) is open: leave it in charge of the keyboard. */
const otherDialogOpen = () => !!document.querySelector('[role="dialog"][aria-modal="true"]:not([data-palette])');

export function CommandPalette() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (otherDialogOpen()) return;
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => {
      if (!otherDialogOpen()) setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('dtp-open-palette', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('dtp-open-palette', onOpen);
    };
  }, []);
  return open ? <Palette onClose={() => setOpen(false)} /> : null;
}

/** Mounted only while open, so the search index is not rebuilt on every edit. */
function Palette({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const add = (item: Omit<Item, 'hay'>, extra = '') => out.push({ ...item, hay: `${item.label} ${item.sub} ${extra}`.toLowerCase() });
    for (const [label, to] of SCREENS) add({ id: `s${to}`, label, sub: 'Go to screen', to, kind: 'Screen' });
    const command = (label: string, words: string, run: () => void) => add({ id: `c${label}`, label, sub: 'Command', run, kind: 'Command' }, words);
    command('New course unit', 'add create', () => navigate('/units', { add: '1' }));
    command(isDark(ws.settings.theme) ? 'Switch to the light look' : 'Switch to the dark look', 'theme light dark mode appearance', () => setSettings({ theme: isDark(ws.settings.theme) ? 'light' : 'dark' }));
    command(getPrefs().density === 'compact' ? 'Use comfortable spacing' : 'Use compact spacing', 'density', () => setPrefs({ density: getPrefs().density === 'compact' ? 'comfortable' : 'compact' }));
    if (!inPractice()) command('Try the app in practice mode', 'sample demo trial learn made up', () => void startPractice());
    command('Show the course unit tree', 'curriculum pane left', () => setPrefs({ treeOpen: true }));
    command('Show sources and questions', 'inspector pane right references', () => setPrefs({ inspectorOpen: true }));
    command('Print this page', '', () => setTimeout(() => window.print(), 50));
    for (const p of ws.programmes) add({ id: p.id, label: p.title, sub: 'Programme', to: `/programmes/${p.id}`, kind: 'Programme' });
    const unitName = new Map(ws.units.map((u) => [u.id, u.code || u.title]));
    const noteOf = new Map(ws.notes.filter((n) => n.topicId).map((n) => [n.topicId, n.id]));
    for (const u of ws.units) {
      add({ id: u.id, label: unitLabel(u), sub: `Course unit · ${unitTerm(u)}`, to: `/units/${u.id}`, kind: 'Unit' });
      for (const t of u.topics) add({ id: t.id, label: t.title, sub: `Topic · ${u.code || u.title}`, to: noteOf.has(t.id) ? `/notes/${noteOf.get(t.id)}` : `/units/${u.id}?tab=notes`, kind: 'Topic' });
    }
    for (const n of ws.notes) add({ id: n.id, label: n.title, sub: 'Lecture notes', to: `/notes/${n.id}`, kind: 'Note' });
    for (const p of ws.papers) add({ id: p.id, label: p.title, sub: `Paper · ${p.status === 'final' ? 'approved' : 'draft'}`, to: `/assessments/${p.id}`, kind: 'Paper' });
    for (const c of ws.classes) add({ id: c.id, label: c.name, sub: `Class · Year ${c.year}`, to: `/students/class/${c.id}`, kind: 'Class' });
    for (const s of ws.students) add({ id: s.id, label: fullName(s), sub: `Student · ${s.regNo || 'no reg. no.'}`, to: `/students/${s.id}`, kind: 'Student' });
    for (const r of ws.references) add({ id: r.id, label: r.name, sub: 'Library document', to: `/library/${r.id}`, kind: 'Document' });
    for (const b of ws.bank) if (b.prompt.trim()) add({ id: b.id, label: plainText(b.prompt).replace(/\s+/g, ' ').slice(0, 160), sub: `Question · ${TYPE_LABEL[b.type]} · ${unitName.get(b.unitId) ?? 'no unit'}`, to: `/bank?unit=${b.unitId}&question=${b.id}`, kind: 'Question' }, b.topic);
    return out;
  }, [ws]);

  // What is written inside notes and documents, below what matches by name.
  const [inside, setInside] = useState<{ q: string; items: Item[] }>({ q: '', items: [] });
  const query = q.trim();
  useEffect(() => {
    if (query.length < 3) return;
    let on = true;
    const t = setTimeout(async () => {
      const words = query.toLowerCase();
      const notes = ws.notes.flatMap((n): Item[] => {
        const at = n.markdown.toLowerCase().indexOf(words);
        if (at < 0) return [];
        const from = Math.max(0, at - 40);
        return [{ id: `in-${n.id}`, label: n.title, sub: `In these notes: …${n.markdown.slice(from, at + 80).replace(/[\s#*|>]+/g, ' ')}…`, to: `/notes/${n.id}`, kind: 'Note', hay: '' }];
      });
      const hits = await searchLibrary(query, ws.references, { limit: 6 }).catch(() => []);
      const documents = hits.map((h, i): Item => ({ id: `in-${h.refId}-${i}`, label: ws.references.find((r) => r.id === h.refId)?.name ?? 'Document', sub: `In this document${h.place ? `, ${h.place}` : ''}: …${h.text.replace(/\s+/g, ' ').slice(0, 120)}…`, to: `/library/${h.refId}`, kind: 'Document', hay: '' }));
      if (on) setInside({ q: query, items: [...notes.slice(0, 6), ...documents] });
    }, 150);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [query, ws.notes, ws.references]);
  const results = useMemo(() => [...rankItems(items, q, 12), ...(inside.q === query && query ? inside.items : [])], [items, q, query, inside]);
  const go = (item?: Item) => {
    if (!item) return;
    onClose();
    if (item.run) return item.run();
    if (!item.to) return;
    const [path, query] = item.to.split('?');
    navigate(path, query ? Object.fromEntries(new URLSearchParams(query)) : undefined);
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/60 p-4 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" data-palette aria-label="Search everything" className="w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search className="h-4 w-4 shrink-0 text-muted" />
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(results.length - 1, a + 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              }
              if (e.key === 'Enter') go(results[active]);
            }}
            placeholder="Search students, units, topics, questions, commands…"
            aria-label="Search everything"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={results[active] ? `pal-${results[active].id}` : undefined}
            className="w-full bg-transparent py-3.5 text-sm text-ink placeholder:text-muted focus:outline-none"
          />
          <kbd className="hidden rounded border border-line px-1.5 text-[0.6875rem] text-muted sm:block">Esc</kbd>
        </div>
        <ul id="palette-results" role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">Nothing matches “{q}”.</li>}
          {results.map((r, i) => {
            const Icon = ICON[r.kind];
            return (
              <li
                ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                key={`${r.kind}-${r.id}`}
                id={`pal-${r.id}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(r)}
                className={cx('flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2', i === active && 'bg-accent/15')}
              >
                <Icon className="h-4 w-4 shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{r.label}</span>
                  <span className="block truncate text-xs text-muted">{r.sub}</span>
                </span>
                {i === active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted" />}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
