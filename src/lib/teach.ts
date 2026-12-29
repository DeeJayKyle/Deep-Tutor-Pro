import { blocksWithLines } from './markdown';
import type { LessonStage } from './model';

// A note cut into the pieces that are shown one after the other in class.

export interface TeachPart {
  title: string;
  markdown: string;
}
/** One piece for each heading of the first two levels; a heading with nothing under it goes with what follows. */
export function teachParts(markdown: string): TeachPart[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const heads = blocksWithLines(lines).filter((b) => b.block.type === 'heading' && b.block.level <= 2);
  const cuts = [...new Set([0, ...heads.map((h) => h.from)])];
  const out: TeachPart[] = [];
  let open = '';
  cuts.forEach((from, i) => {
    const head = heads.find((h) => h.from === from);
    const text = open + lines.slice(from, cuts[i + 1]).join('\n').trim();
    if (!text) return;
    if (head && !lines.slice(head.to, cuts[i + 1]).join('').trim() && i < cuts.length - 1) {
      open = `${text}\n\n`;
      return;
    }
    out.push({ title: (head?.block as { text: string } | undefined)?.text ?? '', markdown: withoutTags(text) });
    open = '';
  });
  return out;
}
/** Where a statement comes from is for the tutor, not for the class. */
const withoutTags = (s: string) => s.replace(/[ \t]*\[Source:[^\]\n]*\]/gi, '');

/** The step a lesson has reached after so many seconds, and how long it still takes; overtime is negative. */
export function stepAt(stages: LessonStage[], seconds: number): { index: number; left: number } {
  let end = 0;
  for (const [index, s] of stages.entries()) {
    end += s.minutes * 60;
    if (seconds < end || index === stages.length - 1) return { index, left: end - seconds };
  }
  return { index: -1, left: 0 };
}
