import { describe, expect, it } from 'vitest';
import { collisions, mergeItem, mergeWorkspaces, stampEdits } from '../src/lib/merge';
import { normalizeWorkspace } from '../src/lib/workspace';
import type { MarkEntry, Unit, Workspace } from '../src/lib/model';

const T = (n: number) => `2026-01-01T00:00:${String(n).padStart(2, '0')}.000Z`;
/** What the store does on every edit, for one device. */
function edit<X extends { updatedAt: string }>(item: X, change: Partial<X>, at: number, device: string): X {
  const next = { ...item, ...change };
  return { ...next, updatedAt: T(at), edits: stampEdits(item, next, `${T(at)}|${device}`) };
}
const bare = <X extends object>(x: X) => ({ ...x, edits: undefined });
/** Merge both ways round and check that the devices agree. */
function both<X extends object>(a: X, b: X): X {
  const ab = mergeItem(a, b);
  expect(mergeItem(b, a)).toEqual(ab);
  return ab;
}

const unit = normalizeWorkspace({ units: [{ id: 'u', title: 'Pharmacology', overview: 'o', createdAt: T(0), updatedAt: T(0), hours: { lecture: 10, total: 10 }, topics: [{ id: 't1', title: 'ADME', hours: 4 }, { id: 't2', title: 'PD', hours: 6 }] }] }).units[0] as Unit;

describe('field-by-field merging', () => {
  it('keeps edits to different fields of the same item', () => {
    const a = edit(unit, { title: 'Pharmacology I' }, 1, 'A');
    const b = edit(unit, { overview: 'New overview' }, 2, 'B');
    expect(both(a, b)).toMatchObject({ title: 'Pharmacology I', overview: 'New overview', updatedAt: T(2) });
  });

  it('takes the newest edit of the same field, and breaks ties by device', () => {
    expect(both(edit(unit, { title: 'A' }, 3, 'A'), edit(unit, { title: 'B' }, 2, 'B')).title).toBe('A');
    expect(both(edit(unit, { title: 'A' }, 3, 'A'), edit(unit, { title: 'B' }, 3, 'B')).title).toBe('B');
  });

  it('reaches into nested values and topics', () => {
    const a = edit(unit, { topics: [{ ...unit.topics[0], hours: 5 }, unit.topics[1]], hours: { ...unit.hours, lecture: 12 } }, 1, 'A');
    const b = edit(unit, { topics: [{ ...unit.topics[0], title: 'Kinetics' }, unit.topics[1]], hours: { ...unit.hours, tutorial: 3 } }, 2, 'B');
    const m = both(a, b);
    expect(m.topics[0]).toMatchObject({ hours: 5, title: 'Kinetics' });
    expect(m.hours).toMatchObject({ lecture: 12, tutorial: 3 });
  });

  it('combines added, removed and reordered topics', () => {
    const extra = { ...unit.topics[0], id: 't3', title: 'New' };
    const a = edit(unit, { topics: [unit.topics[0], extra, unit.topics[1]] }, 1, 'A');
    const b = edit(unit, { topics: [unit.topics[1]] }, 2, 'B');
    expect(both(a, b).topics.map((t) => t.id)).toEqual(['t3', 't2']);
    const swapped = edit(unit, { topics: [unit.topics[1], unit.topics[0]] }, 3, 'B');
    expect(both(a, swapped).topics.map((t) => t.id)).toEqual(['t2', 't1', 't3']);
  });

  it('keeps a topic edited after the other device deleted it', () => {
    const gone = edit(unit, { topics: [unit.topics[1]] }, 1, 'A');
    const edited = edit(unit, { topics: [{ ...unit.topics[0], hours: 9 }, unit.topics[1]] }, 2, 'B');
    expect(both(gone, edited).topics.map((t) => t.id)).toEqual(['t1', 't2']);
    const before = edit(unit, { topics: [{ ...unit.topics[0], hours: 9 }, unit.topics[1]] }, 0, 'B');
    expect(both(gone, before).topics.map((t) => t.id)).toEqual(['t2']);
  });

  it('gives the same result whatever order three devices combine in', () => {
    const a = edit(unit, { title: 'A', overview: 'A' }, 1, 'A');
    const b = edit(edit(unit, { title: 'B' }, 2, 'B'), { aims: ['x'] }, 4, 'B');
    const c = edit(unit, { overview: 'C' }, 3, 'C');
    const x = mergeItem(mergeItem(a, b), c);
    expect(bare(mergeItem(a, mergeItem(b, c)))).toEqual(bare(x));
    expect(bare(mergeItem(mergeItem(c, a), b))).toEqual(bare(x));
    expect(x).toMatchObject({ title: 'B', overview: 'C', aims: ['x'] });
  });

  it('works with a device that still runs the previous version (no stamps)', () => {
    const mine = edit(unit, { title: 'Mine' }, 5, 'A');
    const old = { ...unit, overview: 'From the old app', updatedAt: T(3) };
    expect(both(mine, old)).toMatchObject({ title: 'Mine', overview: 'From the old app' });
  });
});

describe('marks', () => {
  const mark = (id: string, score: number, at: number): MarkEntry => ({ id, studentId: 's', unitId: 'u', componentId: 'cat1', score, remark: '', updatedAt: T(at) });
  const ws = (marks: MarkEntry[]): Workspace => ({ ...normalizeWorkspace({ updatedAt: T(0) }), marks });

  it('combines a score and a remark entered on two devices', () => {
    const m = mark('m', 50, 0);
    const merged = mergeWorkspaces(ws([edit(m, { score: 62.5 }, 1, 'A')]), ws([edit(m, { remark: 'late' }, 2, 'B')]));
    expect(merged.marks).toHaveLength(1);
    expect(merged.marks[0]).toMatchObject({ score: 62.5, remark: 'late' });
  });

  it('asks the tutor only when the same cell got two different scores', () => {
    const m = mark('m', 50, 0);
    const a = ws([edit(m, { score: 62 }, 5, 'A'), { ...mark('n1', 40, 5), componentId: 'exam' }]);
    expect(collisions(a, ws([edit(m, { remark: 'x' }, 6, 'B')]), T(3))).toEqual([]);
    expect(collisions(a, ws([edit(m, { score: 70 }, 6, 'B')]), T(3))).toEqual([{ collection: 'marks', id: 'm', path: 'score' }]);
    // Changed before the last sync: already known to both.
    expect(collisions(a, ws([edit(m, { score: 70 }, 2, 'B')]), T(3))).toEqual([]);
  });
});

it('edit stamps survive saving and loading', () => {
  const a = edit(unit, { title: 'X' }, 1, 'A');
  expect(normalizeWorkspace(JSON.parse(JSON.stringify({ units: [{ junk: 1 }, a] }))).units.at(-1)?.edits).toEqual(a.edits);
});
