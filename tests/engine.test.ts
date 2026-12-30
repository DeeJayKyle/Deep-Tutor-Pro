// @vitest-environment node
import { practiceWorkspace } from '../src/lib/practice';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import init from '@sqlite.org/sqlite-wasm';
import { deleteJob, kvGet, kvSet, listJobs, loadStored, prepareDatabase, putJob, saveDelta, searchChunks } from '../src/lib/engine/database';
import { applyDelta, diffWorkspace } from '../src/lib/engine/diff';
import { migrateEntries } from '../src/lib/engine/migrate';
import { chunkText, ftsTerms } from '../src/lib/engine/text';
import { normalizeWorkspace } from '../src/lib/workspace';
import type { Workspace } from '../src/lib/model';

let sqlite3: Sqlite3Static;
let db: Database;
beforeAll(async () => {
  sqlite3 = await (init as () => Promise<Sqlite3Static>)();
});
beforeEach(() => {
  db = new sqlite3.oo1.DB(':memory:');
  prepareDatabase(db);
});

const T = '2026-05-01T00:00:00.000Z';
const sample = (): Workspace =>
  normalizeWorkspace({
    updatedAt: T,
    units: [
      { id: 'u2', title: 'Second', createdAt: T, updatedAt: T },
      { id: 'u1', title: 'First', createdAt: T, updatedAt: T },
    ],
    students: [{ id: 's1', firstName: 'Amina', createdAt: T, updatedAt: T }],
    marks: [
      { id: 'm1', studentId: 's1', unitId: 'u1', componentId: 'cat1', score: 72.35, updatedAt: T, remark: 'late' },
      { id: 'm2', studentId: 's1', unitId: 'u1', componentId: 'exam', score: null, updatedAt: T },
    ],
    references: [{ id: 'r1', name: 'Kinetics.pdf', text: '[Page 1]\nIntroduction to drugs.\n\n[Page 2]\nClearance is the volume of plasma cleared of drug per unit time.', addedAt: T }],
    settings: { institution: 'Test School', updatedAt: T },
    deleted: { gone: new Date().toISOString() },
  });
const reload = () => normalizeWorkspace(loadStored(db));

describe('workspace storage', () => {
  it('stores and returns the same workspace, in the same order', () => {
    const ws = sample();
    expect(loadStored(db)).toBeUndefined();
    saveDelta(db, diffWorkspace(null, ws));
    expect(reload()).toEqual(ws);
    expect(reload().units.map((u) => u.id)).toEqual(['u2', 'u1']);
  });

  it('keeps the whole practice workspace: hand-ins, levels, second marks, exams and placements', () => {
    const ws = practiceWorkspace('2026-12-29');
    saveDelta(db, diffWorkspace(null, ws));
    expect(ws.marks.some((m) => m.levels)).toBe(true);
    expect(reload()).toEqual(ws);
  });

  it('keeps marks as whole hundredths', () => {
    saveDelta(db, diffWorkspace(null, sample()));
    expect(db.selectObjects('SELECT id, score_x100, typeof(score_x100) AS t FROM marks ORDER BY id')).toEqual([
      { id: 'm1', score_x100: 7235, t: 'integer' },
      { id: 'm2', score_x100: null, t: 'null' },
    ]);
    expect(() => db.exec("INSERT INTO marks VALUES ('x','s','u','c',7.5,NULL,'','',NULL)")).toThrow();
  });

  it('writes only what changed', () => {
    const a = sample();
    const b = { ...a, units: [a.units[1], { ...a.units[0], title: 'Renamed' }], students: [] };
    const delta = diffWorkspace(a, b);
    expect(delta.upserts.units?.map((u) => u.id)).toEqual(['u2']);
    expect(delta.removes).toEqual({ students: ['s1'] });
    expect(delta.upserts.references).toBeUndefined();
    expect(delta.settings).toBeUndefined();
    saveDelta(db, diffWorkspace(null, a));
    saveDelta(db, delta);
    expect(reload()).toEqual(b);
    expect(applyDelta(a, delta)).toEqual(b);
  });

  it('stores all of a save or none of it', () => {
    const a = sample();
    saveDelta(db, diffWorkspace(null, a));
    const broken = { ...a, units: [], marks: [{ ...a.marks[0], studentId: null as unknown as string }] };
    expect(() => saveDelta(db, diffWorkspace(a, broken))).toThrow();
    expect(reload()).toEqual(a);
  });

  it('refuses a database written by a newer app', () => {
    db.exec('PRAGMA user_version = 99');
    expect(() => prepareDatabase(db)).toThrow(/newer version/);
  });
});

describe('moving from IndexedDB', () => {
  it('moves the workspace and app state once, and changes nothing when repeated', () => {
    const ws = sample();
    const entries: [string, unknown][] = [
      ['workspace', ws],
      ['session', { token: 't' }],
      ['sync-state:s|u', { rev: 4 }],
    ];
    expect(migrateEntries(db, entries)).toBe(true);
    expect(reload()).toEqual(ws);
    expect(kvGet(db, 'sync-state:s|u')).toEqual({ rev: 4 });
    kvSet(db, 'sync-state:s|u', { rev: 9 });
    migrateEntries(db, entries);
    expect({ ...reload(), updatedAt: '' }).toEqual({ ...ws, updatedAt: '' });
    expect(kvGet(db, 'sync-state:s|u')).toEqual({ rev: 9 });
  });

  it('keeps both items when old data holds one id twice', () => {
    const students = [{ id: 's1', firstName: 'Ann', createdAt: T, updatedAt: T }, { id: 's1', firstName: 'Ben', createdAt: T, updatedAt: T }];
    migrateEntries(db, [['workspace', { students }]]);
    expect(reload().students.map((s) => s.firstName)).toEqual(['Ann', 'Ben']);
  });
});

describe('full-text search', () => {
  it('finds passages with their page and marks the match', () => {
    saveDelta(db, diffWorkspace(null, sample()));
    const [hit] = searchChunks(db, 'plasma clearance');
    expect(hit).toMatchObject({ refId: 'r1', place: 'Page 2' });
    expect(hit.snippet).toContain('\u0002Clearance\u0003');
    expect(searchChunks(db, 'cleared')[0].place).toBe('Page 2');
    expect(searchChunks(db, 'plasma', [])).toEqual([]);
    expect(searchChunks(db, 'plasma', ['other'])).toEqual([]);
  });

  it('follows edits and deletions of documents', () => {
    const a = sample();
    const b = { ...a, references: [{ ...a.references[0], text: 'Now about antibiotics only.' }] };
    const c = { ...b, references: [] };
    saveDelta(db, diffWorkspace(null, a));
    saveDelta(db, diffWorkspace(a, b));
    expect(searchChunks(db, 'clearance')).toEqual([]);
    expect(searchChunks(db, 'antibiotic')).toHaveLength(1);
    saveDelta(db, diffWorkspace(b, c));
    expect(searchChunks(db, 'antibiotic')).toEqual([]);
    expect(db.selectValue('SELECT count(*) FROM chunks')).toBe(0);
  });

  it('treats quotes and operators as plain text', () => {
    saveDelta(db, diffWorkspace(null, sample()));
    for (const q of ['"', 'plasma" OR "x', 'NEAR(plasma)', 'a* AND NOT', "'; DROP TABLE kv;--", '()', '']) expect(() => searchChunks(db, q)).not.toThrow();
  });

  it('answers in under 15 ms over a large library', () => {
    const vocab = Array.from({ length: 4000 }, (_, i) => `term${i.toString(36)}`);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const word = () => vocab[Math.floor(rnd() ** 2 * vocab.length)]; // common words are far more frequent than rare ones
    const text = (pages: number) => Array.from({ length: pages }, (_, p) => `[Page ${p + 1}]\n${Array.from({ length: 330 }, word).join(' ')}.`).join('\n\n');
    // 30 textbooks of 250 pages.
    const ws = normalizeWorkspace({ updatedAt: T, references: Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, name: `Book ${i}`, text: text(250), addedAt: T })) });
    saveDelta(db, diffWorkspace(null, ws));
    const chunks = Number(db.selectValue('SELECT count(*) FROM chunks'));
    expect(chunks).toBeGreaterThan(15_000);
    const times: number[] = [];
    for (let i = 0; i < 60; i += 1) {
      const q = [word(), word(), word()].join(' ');
      // The best of three: what else the computer does meanwhile is not the search.
      times.push(Math.min(...[1, 2, 3].map(() => {
        const t = performance.now();
        searchChunks(db, q);
        return performance.now() - t;
      })));
    }
    times.sort((a, b) => a - b);
    console.info(`FTS over ${chunks} passages: median ${times[30].toFixed(1)} ms, p95 ${times[57].toFixed(1)} ms`);
    expect(times[30]).toBeLessThan(15);
  }, 60_000);
});

describe('passages and queries', () => {
  it('splits long text without losing any of it', () => {
    const text = `[Page 1]\n${'One sentence about renal clearance. '.repeat(120)}\n[Slide 2]\n${'x'.repeat(3000)}`;
    const chunks = chunkText(text);
    expect(chunks.every((c) => c.text.length <= 1000)).toBe(true);
    expect(chunks.map((c) => c.text).join('').replace(/\s/g, '')).toBe(text.replace(/\[[^\]]+\]\n/g, '').replace(/\s/g, ''));
    expect(chunks[chunks.length - 1].place).toBe('Slide 2');
  });
  it('drops filler words but searches them when there is nothing else', () => {
    expect(ftsTerms('what is the half-life')).toEqual(['"half"', '("life" OR "life"*)']);
    expect(ftsTerms('the')).toEqual(['("the" OR "the"*)']);
    expect(ftsTerms('?!')).toEqual([]);
  });
});

describe('job queue', () => {
  it('keeps unfinished jobs across restarts', () => {
    const job = { id: 'j1', kind: 'notes', label: 'Writing notes', payload: { unitId: 'u1' }, pending: ['t2'], items: ['t1', 't2'], status: 'paused' as const, errors: [], createdAt: T, updatedAt: T };
    putJob(db, job);
    putJob(db, { ...job, pending: [] });
    expect(listJobs(db)).toEqual([{ ...job, pending: [] }]);
    deleteJob(db, 'j1');
    expect(listJobs(db)).toEqual([]);
  });
});
