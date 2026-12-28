import { beforeEach, describe, expect, it } from 'vitest';
import { createBackup, NEEDS_PASSWORD, readBackup } from '../src/lib/backup';
import { forgetDeletions, keepDeleted, keepVersions, restoreTrash, VERSIONS } from '../src/lib/keep';
import { aiMayRead, namesStudents, setStudents } from '../src/lib/private';
import type { Note, Reference, Workspace } from '../src/lib/model';
import { closeVault, isSealed, newVault, openVault, sealDelta, sealWorkspace, unsealStored } from '../src/lib/vault';
import { makeLock, tryLock } from '../src/lib/pin';
import { mergeItem, stampEdits } from '../src/lib/merge';
import { diffWorkspace } from '../src/lib/engine/diff';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';
import { stampChanges, store, undoable, update } from '../src/state/store';

const T = '2026-12-20T08:00:00.000Z';
const make = (): Workspace =>
  normalizeWorkspace({
    ...emptyWorkspace(),
    units: [{ id: 'u1', title: 'Pharmacology', year: 1 }],
    notes: [{ id: 'n1', unitId: 'u1', title: 'Doses', markdown: 'First text' }],
    students: [{ id: 's1', firstName: 'Amina', lastName: 'Nakato', regNo: 'DIP/PHA/2026/014' }],
    marks: [{ id: 'm1', studentId: 's1', unitId: 'u1', componentId: 'exam', score: 61.5 }],
  });

describe('recycle bin', () => {
  it('keeps what one change deleted together, and puts all of it back', () => {
    const ws = make();
    const gone = stampChanges(ws, keepDeleted(ws, { ...ws, students: [], marks: [] }, T), T);
    expect(gone.trash).toHaveLength(1);
    expect(gone.trash[0].label).toContain('Nakato');
    expect(gone.deleted).toHaveProperty('s1');
    const back = stampChanges(gone, restoreTrash(gone, gone.trash[0].id), '2026-12-21T08:00:00.000Z');
    expect([back.students[0].lastName, back.marks[0].score, back.trash.length]).toEqual(['Nakato', 61.5, 0]);
    // Other devices must not delete it again.
    expect(back.deleted).not.toHaveProperty('s1');
    expect(back.deleted).not.toHaveProperty('m1');
  });
  it('is emptied after 30 days, and survives saving before that', () => {
    const at = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
    const ws = { ...make(), trash: [1, 31].map((d) => ({ id: `t${d}`, label: 'x', items: { students: [{ id: 's9' }] }, createdAt: at(d) })) };
    expect(normalizeWorkspace(JSON.parse(JSON.stringify(ws))).trash.map((t) => t.id)).toEqual(['t1']);
  });
});

describe('versions of notes', () => {
  const edit = (ws: Workspace, markdown: string, more: Partial<Note> = {}) => ({ ...ws, notes: ws.notes.map((n) => ({ ...n, markdown, ...more })) });
  it('keeps the text AI replaced, and typing only now and then', () => {
    let ws = make();
    const step = (markdown: string, at: string, more?: Partial<Note>) => (ws = keepVersions(ws, edit(ws, markdown, more), at));
    step('Second', '2026-12-20T08:00:00.000Z');
    step('Second and', '2026-12-20T08:01:00.000Z');
    expect(ws.versions.map((v) => v.markdown)).toEqual(['First text']);
    step('By AI', '2026-12-20T08:02:00.000Z', { written: 'abc' });
    expect(ws.versions.map((v) => v.markdown)).toEqual(['First text', 'Second and']);
    for (let i = 0; i < 30; i += 1) step(`Text ${i}`, new Date(Date.parse(T) + (i + 1) * 3_600_000).toISOString());
    expect(ws.versions).toHaveLength(VERSIONS);
  });
});

it('a change can be taken back without losing what was done since', () => {
  update(() => make(), { keep: false });
  const undo = undoable((w) => ({ ...w, students: w.students.map((s) => ({ ...s, lastName: 'WRONG' })).concat({ ...w.students[0], id: 's2' }) }));
  update((w) => ({ ...w, units: w.units.map((u) => ({ ...u, title: 'Edited since' })) }));
  undo();
  expect(store.get().students.map((s) => [s.id, s.lastName])).toEqual([['s1', 'Nakato']]);
  expect(store.get().units[0].title).toBe('Edited since');
});

describe('encryption of an account with a PIN', () => {
  beforeEach(() => closeVault());
  it('no name, number or mark can be read in what is stored, and the PIN and the recovery code open it', async () => {
    const ws = make();
    const lock = await makeLock('4829', 'ABCD-EFGH-JKLM');
    const stored = JSON.stringify([await sealWorkspace(ws), await sealDelta(diffWorkspace(null, ws))]);
    expect(stored).not.toMatch(/Nakato|Amina|DIP\/PHA|61\.5/);
    expect(stored).toContain('Pharmacology');
    const sealed = JSON.parse(stored)[0];
    expect(sealed.students.every(isSealed)).toBe(true);
    for (const [typed, how] of [['4829', 'pin'], ['abcd efgh jklm', 'recovery']]) {
      closeVault();
      await expect(unsealStored(sealed)).rejects.toThrow(/PIN is needed/);
      expect(await tryLock(lock, typed)).toBe(how);
      expect(normalizeWorkspace(await unsealStored(sealed)).students[0].lastName).toBe('Nakato');
      expect(normalizeWorkspace(await unsealStored(sealed)).marks[0].score).toBe(61.5);
    }
    closeVault();
    expect(await tryLock(lock, '1111')).toBeNull();
    await expect(unsealStored(sealed)).rejects.toThrow();
  });
  it('another key does not open it, and that is an error, not an empty class', async () => {
    const wrapped = await newVault('4829', 'ABCDEFGHJKLM', 'salt');
    const sealed = await sealWorkspace(make());
    await newVault('4829', 'ABCDEFGHJKLM', 'salt');
    await expect(unsealStored(sealed)).rejects.toThrow();
    await openVault(wrapped.pin, '4829', 'salt');
    expect((await unsealStored(sealed)) as Workspace).toMatchObject({ students: [{ id: 's1' }] });
  });
  it('without a PIN everything is stored as before', async () => {
    const ws = make();
    expect(await sealWorkspace(ws)).toBe(ws);
  });
});

it('a backup with a password opens only with it', async () => {
  const blob = await createBackup(make(), '3.4.0', 'correct horse');
  expect(await blob.text()).not.toMatch(/Nakato|Pharmacology/);
  await expect(readBackup(blob)).rejects.toThrow(NEEDS_PASSWORD);
  await expect(readBackup(blob, 'wrong horse')).rejects.toThrow(/not the password/);
  expect(normalizeWorkspace(await readBackup(blob, 'correct horse')).students[0].lastName).toBe('Nakato');
});

it('AI is not given documents about students until the tutor allows it', () => {
  setStudents(() => make().students);
  const ref = (name: string, text: string, aiOk?: boolean) => ({ id: name, name, text, aiOk }) as Reference;
  expect(aiMayRead(ref('Textbook.pdf', 'Paracetamol is an analgesic.'))).toBe(true);
  expect(aiMayRead(ref('letter.docx', 'Dear Amina Nakato, your placement…'))).toBe(false);
  expect(aiMayRead(ref('list.xlsx', `Reg No Name\n${[1, 2, 3, 4, 5].map((n) => `DIP/NUR/2026/00${n} Someone`).join('\n')}`))).toBe(false);
  expect(aiMayRead(ref('Class list Year 2.pdf', 'scanned'))).toBe(false);
  expect(aiMayRead(ref('letter.docx', 'Dear Amina Nakato, your placement…', true))).toBe(true);
  expect(namesStudents('What is the dose for a 14 kg child?')).toBe(false);
});

describe('clocks and old deletions', () => {
  it('an edit is newer than one made under a clock that was ahead', () => {
    const was = { id: 'n', title: 'a', updatedAt: '2027-05-01T00:00:00.000Z', edits: { '*': '2026-01-01T00:00:00.000Z|x', title: '2027-05-01T00:00:00.000Z|x' } };
    const item = { ...was, title: 'b' };
    const mine = { ...item, edits: stampEdits(was, item, '2026-06-01T00:00:00.000Z|y') };
    expect(mine.edits.title).toBe('2027-05-01T00:00:00.001Z|y');
    expect(mergeItem(was, mine).title).toBe('b');
    expect(stampEdits(was, { ...was, title: 'c' }, '2028-01-01T00:00:00.000Z|y').title).toBe('2028-01-01T00:00:00.000Z|y');
  });
  it('are forgotten after 90 days, unless the cloud was not told yet', () => {
    const ws = { ...emptyWorkspace(), deleted: { old: '2026-01-01T00:00:00.000Z', waits: '2026-01-01T00:00:00.000Z', fresh: '2026-06-01T00:00:00.000Z' } };
    const today = Date.parse('2026-06-20T00:00:00Z');
    expect(Object.keys(forgetDeletions(ws, (id) => id === 'waits', today).deleted)).toEqual(['waits', 'fresh']);
    const lean = { ...ws, deleted: { fresh: ws.deleted.fresh } };
    expect(forgetDeletions(lean, () => false, today)).toBe(lean);
  });
});
