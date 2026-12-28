import { useEffect, useRef, useState } from 'react';
import type { Paper } from '../lib/model';
import { store, update } from '../state/store';

// Every change of a paper since the app was opened can be taken back, also
// changes made by AI. Kept outside the page, so leaving it loses nothing.

const histories = new Map<string, { last: Paper; back: Paper[]; forward: Paper[] }>();
const content = (p: Paper) => JSON.stringify([p.title, p.kind, p.instructions, p.duration, p.academicYear, p.sections, p.totalMarks]);

export function usePaperHistory(paper: Paper | undefined): { undo?: () => void; redo?: () => void } {
  const [, redraw] = useState(0);
  const own = useRef(false);
  useEffect(() => {
    if (!paper) return;
    const h = histories.get(paper.id);
    if (!h) histories.set(paper.id, { last: paper, back: [], forward: [] });
    else if (h.last !== paper) {
      if (!own.current && content(h.last) !== content(paper)) {
        h.back = [...h.back.slice(-59), h.last];
        h.forward = [];
      }
      h.last = paper;
    }
    own.current = false;
    redraw((n) => n + 1);
  }, [paper]);
  if (!paper || paper.status === 'final') return {};
  const h = histories.get(paper.id);
  const go = (from: 'back' | 'forward', to: 'back' | 'forward') => {
    const now = store.get().papers.find((p) => p.id === paper.id);
    const target = h?.[from].pop();
    if (!h || !now || !target || now.status === 'final') return;
    h[to].push(now);
    own.current = true;
    const { title, kind, instructions, duration, academicYear, sections, totalMarks, model } = target;
    update((w) => ({ ...w, papers: w.papers.map((p) => (p.id === paper.id ? { ...p, title, kind, instructions, duration, academicYear, sections, totalMarks, model, updatedAt: new Date().toISOString() } : p)) }));
  };
  return { undo: h?.back.length ? () => go('back', 'forward') : undefined, redo: h?.forward.length ? () => go('forward', 'back') : undefined };
}
