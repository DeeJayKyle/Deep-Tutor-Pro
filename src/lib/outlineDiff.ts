import type { OutlineProposal, Topic, Unit, Workspace } from './model';
import { withTopics } from './curriculum';

// An outline read again from the curriculum never replaces the tutor's: it
// waits as a proposal, and each difference is taken over or left.

export interface OutlineChange {
  id: string;
  kind: 'new' | 'changed' | 'gone' | 'text';
  title: string;
  before: string;
  after: string;
  /** Ticked at first. Leaving a topic out is never suggested. */
  suggested: boolean;
}

const TEXTS = { overview: 'Course description', aims: 'Aims', outcomes: 'Learning outcomes', teachingMethods: 'Teaching methods', assessment: 'Assessment', references: 'Recommended references' } as const;
type TextKey = keyof typeof TEXTS;
const words = (v: string | string[]) => (Array.isArray(v) ? v.join('\n') : v).trim();
const topicText = (t: Topic) => [`${t.title} (${t.hours} h)`, ...t.objectives.map((o) => `• ${o}`), ...t.subtopics.map((s) => `– ${s}`), t.practicals && `Practicals: ${t.practicals}`].filter(Boolean).join('\n');

export function outlineChanges(unit: Unit, p: OutlineProposal): OutlineChange[] {
  const mine = new Map(unit.topics.map((t) => [t.id, t]));
  const theirs = new Set(p.topics.map((t) => t.id));
  const out: OutlineChange[] = [];
  for (const t of p.topics) {
    const was = mine.get(t.id);
    const after = topicText(t);
    if (!was) out.push({ id: `topic:${t.id}`, kind: 'new', title: t.title, before: '', after, suggested: true });
    else if (topicText(was) !== after) out.push({ id: `topic:${t.id}`, kind: 'changed', title: was.title, before: topicText(was), after, suggested: false });
  }
  for (const t of unit.topics) if (!theirs.has(t.id)) out.push({ id: `gone:${t.id}`, kind: 'gone', title: t.title, before: topicText(t), after: '', suggested: false });
  for (const key of Object.keys(TEXTS) as TextKey[]) {
    const [before, after] = [words(unit[key]), words(p[key])];
    if (after && before !== after) out.push({ id: `text:${key}`, kind: 'text', title: TEXTS[key], before, after, suggested: !before });
  }
  return out;
}

/** Take over the chosen differences; the proposal is done with then. */
export function takeOutline(ws: Workspace, unitId: string, chosen: ReadonlySet<string>, t: string): Workspace {
  const unit = ws.units.find((u) => u.id === unitId);
  const p = unit?.proposal;
  if (!unit || !p) return ws;
  let topics = unit.topics.filter((x) => !chosen.has(`gone:${x.id}`));
  p.topics.forEach((x, i) => {
    if (!chosen.has(`topic:${x.id}`)) return;
    if (topics.some((y) => y.id === x.id)) topics = topics.map((y) => (y.id === x.id ? x : y));
    else {
      // After the nearest topic before it that is in the outline.
      const at = p.topics.slice(0, i).reverse().map((y) => topics.findIndex((z) => z.id === y.id)).find((k) => k >= 0);
      topics = at === undefined ? [x, ...topics] : [...topics.slice(0, at + 1), x, ...topics.slice(at + 1)];
    }
  });
  const texts = Object.fromEntries((Object.keys(TEXTS) as TextKey[]).filter((k) => chosen.has(`text:${k}`)).map((k) => [k, p[k]]));
  const next = withTopics(ws, unitId, topics, t);
  return { ...next, units: next.units.map((u) => (u.id === unitId ? { ...u, ...texts, proposal: undefined, outlineSuggested: undefined, updatedAt: t } : u)) };
}
