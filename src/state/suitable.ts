import type { Reference, Topic, Unit, Workspace } from '../lib/model';
import { searchLibrary } from '../lib/db';
import { getPrefs } from '../lib/prefs';
import { unitReferences } from './helpers';
import { matchUnits } from './library';

// Library documents that would help with a task but are not linked to its
// unit. They are used by themselves, or offered to the tutor first
// (ui/SourceQuestion.tsx), as chosen in the settings.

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

const MATCHED = 3;
/**
 * The documents to work from: those linked to the unit, and then up to three
 * others with passages about these very topics, found by searching the library.
 * Documents the tutor sorted by hand are used only where the tutor put them.
 */
export async function sourcesOf(ws: Workspace, unit: Unit, topics: Topic[]): Promise<Reference[]> {
  const linked = unitReferences(ws, unit);
  if (getPrefs().matchLibrary === 'ask') return linked;
  const others = ws.references.filter((r) => !linked.includes(r) && !r.handSorted && !r.recordOnly && r.category !== 'curriculum' && r.category !== 'past_paper' && r.text.trim());
  const wanted = topics.filter((t) => keywords(t.title).length).slice(0, 12);
  if (!others.length || !wanted.length) return linked;
  const refIds = others.map((r) => r.id);
  const score = new Map<string, number>();
  for (const t of wanted) {
    const hits = await searchLibrary(`${t.title} ${t.subtopics.slice(0, 6).join(' ')}`, others, { refIds, limit: 12 }).catch(() => []);
    // The best passages count most; a document counts once for each topic.
    const best = new Map<string, number>();
    hits.forEach((h, i) => best.set(h.refId, Math.max(best.get(h.refId) ?? 0, 1 - i / 24)));
    for (const [id, s] of best) {
      const doc = others.find((r) => r.id === id)!;
      if (covers(norm(doc.text.slice(0, LOOK)), t)) score.set(id, (score.get(id) ?? 0) + s);
    }
  }
  const found = [...score].sort((a, b) => b[1] - a[1]).slice(0, MATCHED).map(([id]) => others.find((r) => r.id === id)!);
  return [...linked, ...found];
}
