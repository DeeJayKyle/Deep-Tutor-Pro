import type { Reference, Topic, Unit } from '../lib/model';
import { matchUnits } from './library';

// Library documents that would help with a task but are not linked to its
// unit. They are offered to the tutor, who decides (ui/SourceQuestion.tsx).

export interface Suitable {
  ref: Reference;
  /** Why, in words. */
  why: string;
}

const LOOK = 1_500_000;
const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const COMMON = new Set(['introduction', 'overview', 'general', 'basic', 'basics', 'principles', 'concepts', 'practice', 'management', 'systems', 'system', 'methods', 'types', 'common', 'with', 'their', 'from', 'into', 'other', 'general', 'review', 'drugs']);
export const keywords = (title: string): string[] => norm(title).trim().split(' ').filter((w) => w.length >= 4 && !COMMON.has(w));

/** A document speaks about a topic when all the words of its title are in it. */
const covers = (text: string, topic: Topic): boolean => {
  const words = keywords(topic.title);
  return words.length > 0 && words.every((w) => text.includes(` ${w.length > 6 ? w.slice(0, -2) : w}`));
};

export function suitable(references: Reference[], unit: Unit, topics: Topic[] = unit.topics): Suitable[] {
  const wanted = topics.filter((t) => keywords(t.title).length);
  return references
    .filter((r) => r.category !== 'curriculum' && !r.recordOnly && r.text.trim() && !r.unitIds.includes(unit.id) && !unit.referenceIds.includes(r.id))
    .map((ref) => {
      const text = norm(ref.text.slice(0, LOOK));
      const found = wanted.filter((t) => covers(text, t)).length;
      const named = matchUnits([unit], ref.name, ref.text).length > 0;
      const enough = found >= Math.max(topics.length > 1 ? 2 : 1, wanted.length * 0.4);
      const why = named ? `is about ${unit.title}` : `covers ${found} of ${wanted.length} ${wanted.length === 1 ? 'topic' : 'topics'}`;
      return { ref, why, score: (named ? 100 : 0) + (enough ? (found / Math.max(1, wanted.length)) * 50 : 0) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map(({ ref, why }) => ({ ref, why }));
}
