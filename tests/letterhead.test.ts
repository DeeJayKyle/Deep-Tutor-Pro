import { describe, expect, it } from 'vitest';
import { emptyWorkspace, normalizeWorkspace, SAMPLE_LENGTH } from '../src/lib/workspace';
import { mergeWorkspaces } from '../src/lib/merge';
import { noteExamples } from '../src/state/papers';
import { docMeta } from '../src/state/helpers';
import { setStudents } from '../src/lib/private';
import type { Student, Unit, Workspace } from '../src/lib/model';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const withSettings = (s: object): Workspace => normalizeWorkspace({ ...emptyWorkspace(), settings: { ...emptyWorkspace().settings, ...s } });

describe('letterhead and samples in saved data', () => {
  it('come back as they were, and are absent in older data', () => {
    const letterhead = { logo: PNG, line: 'Box 1', signatures: ['Prepared by'] };
    const samples = [{ id: 'a', title: 'Mine', text: 'words' }];
    expect(withSettings({ letterhead, samples }).settings).toMatchObject({ letterhead, samples });
    expect(withSettings({}).settings.letterhead).toBeUndefined();
  });
  it('are cleaned when malformed', () => {
    for (const logo of ['https://evil.example/x.png', 'data:image/svg+xml;base64,AAAA', `data:image/png;base64,iVBORw0KGgo${'A'.repeat(400_000)}`, 5]) expect(withSettings({ letterhead: { logo, line: {}, signatures: 'x' } }).settings.letterhead).toEqual({ logo: '', line: '', signatures: [] });
    const { samples } = withSettings({ samples: [null, { text: '' }, { text: 'x'.repeat(99_999) }, { text: 'b' }, { text: 'c' }, { text: 'd' }] }).settings;
    expect(samples).toHaveLength(3);
    expect(samples![0].text).toHaveLength(SAMPLE_LENGTH);
  });
  it('are not lost when an older version of the app sends its settings back', () => {
    const mine = withSettings({ letterhead: { logo: PNG, line: '', signatures: [] }, samples: [{ id: 'a', title: 'M', text: 'w' }], updatedAt: '2026-01-02', edits: { letterhead: '2026-01-02', samples: '2026-01-02', '*': '2026-01-01' } });
    const old = structuredClone(mine);
    delete old.settings.letterhead;
    delete old.settings.samples;
    old.settings.department = 'New';
    old.settings.updatedAt = '2026-01-05';
    old.settings.edits!.department = '2026-01-05';
    for (const w of [mergeWorkspaces(mine, old), mergeWorkspaces(old, mine)]) expect(w.settings).toMatchObject({ department: 'New', letterhead: { logo: PNG }, samples: [{ id: 'a' }] });
  });
});

describe('use of the samples', () => {
  const unit = { id: 'u', programmeId: 'p' } as Unit;
  it('come first among the examples, without those that name a student', () => {
    const ws = withSettings({ samples: [{ id: 'a', title: 'Mine', text: 'How I write.' }, { id: 'b', title: 'Other', text: 'Amina Nakato asked about doses.' }] });
    const students = [{ firstName: 'Amina', lastName: 'Nakato', otherNames: '', regNo: '' } as Student];
    setStudents(() => students);
    expect(noteExamples(ws, unit)).toEqual([{ id: 'E1', title: 'Mine', text: 'How I write.' }]);
    setStudents(() => []);
  });
  it('signature lines only where they are asked for', () => {
    const ws = withSettings({ letterhead: { logo: '', line: '', signatures: ['Prepared by'] } });
    expect(docMeta(ws, 'T', '').signatures).toBeUndefined();
    expect(docMeta(ws, 'T', '', 'final', true).signatures).toEqual(['Prepared by']);
  });
});
