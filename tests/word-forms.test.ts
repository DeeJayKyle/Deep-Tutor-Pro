import { readFileSync, writeFileSync } from 'node:fs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { exportDocx } from '../src/lib/exportFormats';
import type { LessonPlan, Paper, Picture, Unit } from '../src/lib/model';
import { blankQuestion } from '../src/lib/papers';
import { schemeOf } from '../src/lib/scheme';
import { examContent, fillForm, planContent, readForm } from '../src/lib/wordForm';
import { normalizeWorkspace } from '../src/lib/workspace';

const file = (name: string) => new Uint8Array(readFileSync(`tests/files/${name}`));
const data = `data:image/png;base64,${readFileSync('tests/files/diagram.png').toString('base64')}`;
const heart: Picture = { id: 'pi-1', name: 'Heart', data, width: 300, height: 180, createdAt: '' };
const build = (md: string) => exportDocx(md, { pictures: [heart] });
const unit = { id: 'u1', code: 'PHA 1', title: 'Pharmacology & Care', year: 1, semester: 2, topics: [{ id: 't1', title: 'Drug doses', hours: 2, objectives: ['Work out a dose', 'Name three units'], subtopics: ['Units'], practicals: '' }], teachingMethods: ['Lecture'] } as unknown as Unit;
const plan = { id: 'lp1', unitId: 'u1', topicId: 't1', part: 1, minutes: 120, objectives: [], methods: ['Discussion'], resources: ['Rang & Dale'], stages: [{ title: 'Start', minutes: 20, tutor: 'Asks <why>', learners: 'Answer' }, { title: 'Main', minutes: 60, tutor: 'Explains', learners: 'Listen' }, { title: 'Practice', minutes: 30, tutor: 'Helps', learners: 'Calculate' }, { title: 'End', minutes: 10, tutor: 'Sums up', learners: 'Ask' }], assessment: 'Oral questions', homework: 'Read page 4', status: 'final', createdAt: '', updatedAt: '' } as unknown as LessonPlan;
const ws = normalizeWorkspace({ units: [unit], plans: [plan], settings: { tutorName: 'A. Tutor', institution: 'Test College' } });
const read = async (blob: Blob, part = 'word/document.xml') => {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const xml = await zip.file(part)!.async('string');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  return { zip, xml, lines: Array.from(doc.getElementsByTagNameNS(W, 'p')).map((p) => Array.from(p.getElementsByTagNameNS(W, 't')).map((t) => t.textContent).join('')) };
};
const keep = async (blob: Blob, name: string) => process.env.SAVE_TO && writeFileSync(`${process.env.SAVE_TO}/${name}`, Buffer.from(await blob.arrayBuffer()));

describe('a form without marked places', () => {
  it('is filled by its own labels, and keeps what it says itself', async () => {
    const u = ws.units[0];
    const res = await fillForm(file('plan-form.docx'), planContent(ws, schemeOf(ws, u).lessons[0], u, 'Year 1'), build);
    await keep(res.blob, 'plan-filled.docx');
    const { lines } = await read(res.blob);
    const text = lines.join('\n');
    expect(lines).toContain('A. Tutor');
    expect(lines).toContain('Pharmacology & Care');
    expect(lines).toContain('Year 1');
    expect(text).toMatch(/Topic: Drug doses\s+Duration: 120 minutes/);
    expect(text).toMatch(/Learning Objectives:\nWork out a dose\nName three units/);
    expect(text).toMatch(/Methods: Discussion/);
    for (const s of ['20 min', 'Asks <why>', 'Sums up', 'Calculate', 'Start']) expect(text).toContain(s);
    expect(lines).toContain('Course Unit:');
    // Not known to the app, so left as it was.
    expect(text).toMatch(/Principal’s signature: ____________/);
    expect(lines[lines.indexOf('No. of students') + 1]).toBe('');
    expect(res.added).toEqual(expect.arrayContaining(['Books and materials', 'Assessment', 'Homework']));
    expect(text).toContain('Rang & Dale');
    expect(text).not.toContain('DRAFT');
    expect(lines.filter((l) => l === 'Work out a dose')).toHaveLength(1);
  });
});

describe('a form with names in double braces', () => {
  const q = { ...blankQuestion('short'), prompt: 'Name this organ and give $\\frac{1}{2}$.\n![Heart](pic:pi-1?w=60)', marks: 2 };
  const paper = { id: 'p', unitId: 'u1', kind: 'exam', title: 'Final paper', instructions: 'Answer all.', duration: '2 hours', academicYear: '2026/27', sections: [{ id: 's', title: 'Section A', type: 'short', instructions: '', choose: 0, questions: [q] }], topicIds: [], status: 'draft', createdAt: '', updatedAt: '' } as unknown as Paper;
  it('takes the questions with their pictures, equations and styles', async () => {
    const res = await fillForm(file('exam-form.docx'), examContent(ws, paper, unit, '', {}), build);
    await keep(res.blob, 'exam-filled.docx');
    const { zip, xml, lines } = await read(res.blob);
    expect(lines[0]).toBe('DRAFT, not yet reviewed');
    expect(lines[1]).toBe('Test College');
    expect(lines).toContain('Paper: Final paper  Time: 2 hours');
    expect(xml).toContain('<m:f>');
    expect(lines.indexOf('GOOD LUCK')).toBeGreaterThan(lines.findIndex((l) => l.includes('Name this organ')));
    expect(xml).not.toContain('{{');
    expect((await read(res.blob, 'word/footer1.xml')).lines.join('')).toContain('PHA 1 page');
    expect(Object.keys(zip.files).some((f) => f.startsWith('word/media/dtp'))).toBe(true);
    // Every reference leads somewhere.
    const rels = (await read(res.blob, 'word/_rels/document.xml.rels')).xml;
    for (const m of xml.matchAll(/r:(?:embed|id)="([^"]+)"/g)) expect(rels).toContain(`Id="${m[1]}"`);
    expect(res.added).toEqual([]);
    expect(lines.indexOf('Answer all.')).toBeLessThan(lines.findIndex((l) => l.includes('Name this organ')));
  });
  it('says which places a form has, and refuses what is no Word file', async () => {
    expect((await readForm(file('exam-form.docx'))).places).toEqual(expect.arrayContaining(['title', 'duration', 'questions']));
    await expect(readForm(new Uint8Array([1, 2, 3]))).rejects.toThrow(/\.docx/);
    await expect(readForm(file('sheet.xlsx'))).rejects.toThrow(/\.docx/);
  });
  it('fills any Word file without harm', async () => {
    const res = await fillForm(file('word.docx'), examContent(ws, paper, unit, '', {}), build);
    expect((await read(res.blob)).lines.join('\n')).toContain('Name this organ');
  });
});
