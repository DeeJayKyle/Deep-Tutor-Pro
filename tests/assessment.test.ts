// @vitest-environment node
// After the exam: answer sheets, weak topics, support, slips, checks by colleagues, checklists, and a new semester.
import { describe, expect, it } from 'vitest';
import { checklistPaper, parseSteps } from '../src/lib/checklist';
import { staysHere } from '../src/lib/cloudRules';
import { topicResults } from '../src/lib/gaps';
import { decodeStrip, encodeStrip, markAnswers, pageItems, readSheet, sheetItems, sheetPages } from '../src/lib/omr';
import { isWord, makeLock, pinProblem, tryLock } from '../src/lib/pin';
import { recordOf, recordRows } from '../src/lib/record';
import { paperStamp, readReview, replyFile, reviewFile } from '../src/lib/review';
import { planLookup, schemeOf } from '../src/lib/scheme';
import { entryOf, itemsOf, putItems, stepMarks } from '../src/lib/scripts';
import { firstFree, lastLessons, nextYear, startSemester } from '../src/lib/semester';
import { courseOf } from '../src/lib/share';
import { slipMarkdown } from '../src/lib/slip';
import { concerns } from '../src/lib/support';
import { currentRun, sessionsOf } from '../src/lib/timetable';
import { normalizeWorkspace } from '../src/lib/workspace';
import { setStudents } from '../src/lib/private';
import { weakness } from '../src/state/followUp';
import { photo } from './sheetPhoto';

const topic = (id: string, title: string, hours = 2) => ({ id, title, hours, subtopics: [], objectives: [], practicals: '' });
const mcq = (i: number, title: string, n = 4) => ({ id: `q${i}`, type: 'mcq', prompt: `Question ${i} on ${title}`, options: ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].slice(0, n), answerIndex: i % n, marks: 1, topic: title });
const names = ['Amina Nakato', 'Brian Okello', 'Grace Achieng', 'David Mugisha', 'Esther Namuli', 'Felix Ouma'];
const base = (extra: object = {}) =>
  normalizeWorkspace({
    units: [{ id: 'u1', code: 'PHA', title: 'Pharmacology', year: 1, semester: 1, topics: [topic('a', 'Pharmacokinetics'), topic('b', 'Antibiotics'), topic('c', 'Toxicology')] }],
    classes: [{ id: 'c1', name: 'Year 1', year: 1, semester: 1 }],
    students: names.map((n, i) => ({ id: `s${i}`, firstName: n.split(' ')[0], lastName: n.split(' ')[1], regNo: `DIP/2026/00${i}`, classId: 'c1', status: 'Active' })),
    papers: [{ id: 'p1', unitId: 'u1', kind: 'test', title: 'Test 1', topicIds: ['a', 'b'], sections: [{ id: 's1', title: 'A', type: 'mcq', questions: Array.from({ length: 30 }, (_, i) => mcq(i, i < 15 ? 'Pharmacokinetics' : 'Antibiotics', i === 4 ? 2 : i === 6 ? 8 : 4)) }] }],
    lessons: [{ id: 'l1', unitId: 'u1', day: 1, start: '08:00', end: '10:00', room: 'R1', from: '2026-03-02', until: '2026-03-30', off: ['2026-03-30'], createdAt: '' }],
    settings: { tutorName: 'Kyle', academicYear: '2025/2026', attendanceMin: 75, components: [{ id: 'cat1', name: 'CAT 1', kind: 'coursework', weight: 30, maxScore: 30 }, { id: 'cat2', name: 'CAT 2', kind: 'coursework', weight: 30, maxScore: 30 }, { id: 'exam', name: 'Exam', kind: 'exam', weight: 40, maxScore: 100 }] },
    ...extra,
  });
const at = { paperId: 'p1', unitId: 'u1', componentId: 'cat1' };

describe('answer sheets', () => {
  const ws = base();
  const paper = ws.papers[0];
  const filled = (choose: (i: number) => [number, number][]) => Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i, choose(i)]));

  it('the strip names paper, student and page, and one wrong cell is noticed', () => {
    const code = { paper: 1048575, form: 77, student: 513, page: 3 };
    const bits = encodeStrip(code);
    expect(decodeStrip(bits)).toEqual(code);
    for (let i = 0; i < bits.length; i += 1) expect(decodeStrip(bits.map((b, k) => (k === i ? 1 - b : b)))).toBeNull();
  });
  it('reads a tilted photo with a shadow, and turns it the right way up', () => {
    const marks = filled((i) => [[(i * 3) % (i === 4 ? 2 : 4), 0.55 + (i % 4) * 0.12]]);
    const up = photo(paper, 's2', marks);
    const down = photo(paper, 's2', marks, { corners: [[950, 1330], [40, 1290], [90, 70], [920, 110]] });
    for (const img of [up, down]) {
      const { sheet, changed } = readSheet(img, ws.papers);
      expect(changed).toBe(false);
      expect(sheet.answers.map((a) => a.choice)).toEqual(Array.from({ length: 30 }, (_, i) => (i * 3) % (i === 4 ? 2 : 4)));
      expect(sheet.answers.every((a) => !a.doubt)).toBe(true);
    }
  });
  it('asks about blank, double and faint answers instead of guessing', () => {
    const { sheet } = readSheet(photo(paper, null, filled((i) => (i === 0 ? [] : i === 1 ? [[0, 0.8], [2, 0.75]] : i === 2 ? [[3, 0.27]] : i === 3 ? [[1, 0.85], [2, 0.3]] : [[1, 0.8]]))), ws.papers);
    expect(sheet.student).toBe(0);
    expect(sheet.answers.slice(0, 5)).toEqual([{ choice: null, doubt: 'blank' }, { choice: null, doubt: 'double' }, { choice: 3, doubt: 'faint' }, { choice: 1, doubt: 'faint' }, { choice: 1, doubt: '' }]);
  });
  it('says so when there is no sheet, another paper, or the questions have changed', () => {
    expect(() => readSheet({ width: 400, height: 500, data: new Uint8Array(200_000).fill(200) }, ws.papers)).toThrow(/four black squares/);
    const img = photo(paper, 's1', {});
    expect(() => readSheet(img, [{ ...paper, id: 'other' }])).toThrow(/not on this device/);
    const moved = { ...paper, sections: [{ ...paper.sections[0], questions: [...paper.sections[0].questions].reverse() }] };
    expect(readSheet(img, [moved]).changed).toBe(true);
    expect(readSheet(img, [{ ...paper, title: 'New title' }]).changed).toBe(false);
  });
  it('marks by the key, and leaves out questions without one', () => {
    const items = pageItems(paper, 0);
    const answers = items.map((x) => x.question.answerIndex);
    expect(Object.values(markAnswers(items, answers)).reduce((a, b) => a + b, 0)).toBe(30);
    expect(markAnswers(items, items.map(() => null)).q3).toBe(0);
    items[3].question.answerIndex = null;
    expect('q3' in markAnswers(items, answers)).toBe(false);
    items[3].question.answerIndex = 3;
  });
  it('long papers take more pages, and only questions with options are on them', () => {
    const long = { sections: [{ ...paper.sections[0], questions: Array.from({ length: 80 }, (_, i) => ({ ...paper.sections[0].questions[0], id: `x${i}` })) }] };
    expect(sheetPages(long)).toBe(2);
    expect(pageItems(long, 1)).toHaveLength(5);
    expect(sheetItems({ sections: [{ ...paper.sections[0], questions: [{ ...paper.sections[0].questions[0], options: [] }] }] })).toHaveLength(0);
  });
});

describe('marks by question', () => {
  it('are added without touching the mark, other questions or approved results', () => {
    let ws = base({ marks: [{ id: 'm1', studentId: 's0', unitId: 'u1', componentId: 'cat1', score: 12, updatedAt: 'x' }] });
    ws = putItems(ws, 's0', at, { q1: 1, q2: 0 });
    ws = putItems(ws, 's0', at, { q2: null, q3: 1 });
    expect(itemsOf(ws.marks, 's0', at)).toEqual({ q1: 1, q3: 1 });
    expect(entryOf(ws.marks, 's0', at)).toMatchObject({ id: 'm1', score: 12, paperId: 'p1' });
    const sheet = { id: 'r', classId: 'c1', unitId: 'u1', studentIds: ['s0'], attempt: 1, status: 'approved', grading: { components: ws.settings.components, bands: ws.settings.bands, passMark: 50 }, createdAt: 'x' };
    const locked = { ...ws, results: normalizeWorkspace({ results: [sheet] }).results };
    expect(putItems(locked, 's0', at, { q1: 0 })).toBe(locked);
  });
  it('steps of a practical count once, up to the marks of the station, and are saved', () => {
    const q = { marks: 3, markingPoints: [{ point: 'a', marks: 0.1 }, { point: 'b', marks: 0.2 }, { point: 'c', marks: 3 }] };
    expect(stepMarks(q, [0, 1, 1, 9])).toBe(0.3);
    expect(stepMarks(q, [0, 1, 2])).toBe(3);
    let ws = putItems(base(), 's1', at, { q1: 1 }, { q1: [0, 2] });
    ws = normalizeWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(entryOf(ws.marks, 's1', at)?.steps).toEqual({ q1: [0, 2] });
    // A mark typed in later is no longer explained by the ticks.
    expect(entryOf(putItems(ws, 's1', at, { q1: 0 }).marks, 's1', at)?.steps).toBeUndefined();
    expect(normalizeWorkspace({ marks: [{ studentId: 's', unitId: 'u', componentId: 'c', score: 1, steps: { q: ['x', -1, 2], z: 'no' } }] }).marks[0].steps).toEqual({ q: [2], z: [] });
  });
  it('a checklist is made from pasted steps', () => {
    const steps = parseSteps('1. Washes hands\n\n- Checks the dose (2)\n• Uses 5 ml (0.5 marks)\nb) Explains [3]\nGives 10 (ten)');
    expect(steps).toEqual([{ point: 'Washes hands', marks: 1 }, { point: 'Checks the dose', marks: 2 }, { point: 'Uses 5 ml', marks: 0.5 }, { point: 'Explains', marks: 3 }, { point: 'Gives 10 (ten)', marks: 1 }]);
    const ws = base();
    const paper = checklistPaper(ws.units[0], 'Injection', steps, ws.units[0].topics[1], '2026');
    expect(paper).toMatchObject({ kind: 'practical', status: 'draft', model: '' });
    expect(paper.sections[0].questions[0]).toMatchObject({ marks: 7.5, topic: 'Antibiotics' });
  });
});

describe('what a class has not understood', () => {
  const marked = () => {
    let ws = base();
    for (let s = 0; s < 6; s += 1) ws = putItems(ws, `s${s}`, at, Object.fromEntries(ws.papers[0].sections[0].questions.map((q, i) => [q.id, i < 15 ? 1 : i < 15 + s ? 1 : 0])));
    return ws;
  };
  it('adds up the marks by topic and names a weak one', () => {
    const ws = marked();
    const [a, b, none] = topicResults(ws, ws.units[0], ws.students);
    expect(a).toMatchObject({ percent: 100, students: 6, behind: 0, weak: false });
    // 0+1+2+3+4+5 of 90
    expect(b).toMatchObject({ percent: 16, behind: 6, weak: true });
    expect(none).toBeUndefined();
    expect(topicResults(ws, ws.units[0], ws.students.slice(0, 3)).every((t) => !t.weak)).toBe(true);
  });
  it('tells the assistant about questions, never about students', () => {
    const ws = marked();
    ws.papers[0].sections[0].questions[29].prompt = 'Amina Nakato takes 500 mg. How much is left?';
    setStudents(() => ws.students);
    const text = weakness(topicResults(ws, ws.units[0], ws.students)[1]);
    setStudents(() => []);
    expect(text).toMatch(/earned 16% of the marks on “Antibiotics”/);
    expect(text).toMatch(/Question \d+ on Antibiotics/);
    expect(staysHere(ws.students)({ text })).toBe(false);
    expect(text).not.toMatch(/Nakato|DIP/);
  });
  it('the result slip shows marks, topics and the comment, and is provisional until approved', () => {
    const ws = marked();
    ws.students[2].comments = { u1: 'Read the chapter on antibiotics again.' };
    const text = slipMarkdown(ws, ws.students[2], ws.classes[0], ws.units[0]);
    expect(text).toMatch(/Grace Achieng/);
    expect(text).toMatch(/What went well\n\n- Pharmacokinetics \(100%\)/);
    expect(text).toMatch(/What to work on\n\n- Antibiotics \(13%\)/);
    expect(text).toMatch(/Read the chapter on antibiotics again/);
    ws.marks.forEach((m) => (m.score = 20));
    expect(slipMarkdown(ws, ws.students[2], ws.classes[0], ws.units[0])).toMatch(/\*\*Provisional\.\*\* Not every mark is in yet/);
    expect(normalizeWorkspace(JSON.parse(JSON.stringify(ws))).students[2].comments).toEqual({ u1: 'Read the chapter on antibiotics again.' });
    expect(normalizeWorkspace({ students: [{ id: 'x', comments: [1] }, { id: 'y', comments: { a: 3, b: 'ok' } }] }).students.map((s) => s.comments)).toEqual([undefined, { b: 'ok' }]);
  });
});

describe('students who may need support', () => {
  const mark = (s: number, componentId: string, score: number | null, extra = {}) => ({ id: `${componentId}${s}`, studentId: `s${s}`, unitId: 'u1', componentId, score, updatedAt: 'x', ...extra });
  const reasons = (ws: ReturnType<typeof base>) => Object.fromEntries(concerns(ws, ws.classes[0], ws.units).map((c) => [c.student.id, c.reasons.map((r) => r.sign)]));
  it('gives the reasons, and nothing for a student who does well', () => {
    const ws = base({
      marks: [mark(0, 'cat1', 24), mark(0, 'cat2', 25), mark(1, 'cat1', 27), mark(1, 'cat2', 18), mark(2, 'cat1', 9), mark(2, 'cat2', 10), mark(3, 'cat1', 20), mark(4, 'cat1', null, { special: 'absent' }), mark(4, 'cat2', 22)],
      attendance: [1, 2, 3, 4].map((d) => ({ id: `a${d}`, unitId: 'u1', classId: 'c1', date: `2026-03-0${d}`, absent: d < 3 ? ['s0'] : [], excused: [] })),
    });
    const r = reasons(ws);
    expect(r).toEqual({ s0: ['attendance'], s1: ['falling'], s2: ['marks'], s3: ['missing'], s4: ['marks', 'missing'], s5: ['missing'] });
    const text = JSON.stringify(concerns(ws, ws.classes[0], ws.units).map((c) => c.reasons.map((x) => x.text)));
    expect(text).toMatch(/Present in 2 of 4 lessons \(50%\)/);
    expect(text).toMatch(/CAT 2 60%, after 90% before/);
    expect(text).toMatch(/No mark for CAT 1 \(absent\)/);
  });
  it('says nothing about work that was not given yet, too few registers, or students who left', () => {
    const ws = base({ marks: [mark(0, 'cat1', 24), mark(1, 'cat1', 25)], attendance: [{ id: 'a', unitId: 'u1', classId: 'c1', date: '2026-03-01', absent: ['s0'], excused: [] }] });
    expect(reasons(ws)).toEqual({});
    const left = base({ marks: [0, 1, 2, 3].map((s) => mark(s, 'cat1', 5)) });
    left.students[0].status = 'Discontinued';
    expect(reasons(left).s0).toBeUndefined();
    expect(reasons(left).s1).toEqual(['marks']);
  });
});

describe('a check by a colleague', () => {
  const file = async (b: Blob) => new Blob([await new Response(b).text()]);
  it('goes there and back, and says when the paper has changed since', async () => {
    const ws = base();
    const paper = ws.papers[0];
    const got = await readReview(await file(await reviewFile(ws, paper, ws.units[0])));
    if (!('request' in got)) throw new Error('expected a request');
    expect(got.request).toMatchObject({ from: 'Kyle', unit: 'PHA · Pharmacology' });
    expect(got.request.paper.sections).toEqual(paper.sections);
    const reply = await readReview(await file(await replyFile({ ...got.request, by: ' Ruth ', verdict: 'changes', summary: '', savedAt: '', comments: { q2: 'Two options are right.', q3: '  ', gone: 'x' } })));
    if (!('reply' in reply)) throw new Error('expected a reply');
    expect(reply.paperId).toBe('p1');
    expect(reply.reply).toMatchObject({ by: 'Ruth', verdict: 'changes', stamp: paperStamp(paper), comments: [{ questionId: 'q2', text: 'Two options are right.' }] });
    const kept = normalizeWorkspace(JSON.parse(JSON.stringify({ ...ws, papers: [{ ...paper, reviews: [reply.reply] }] })));
    expect(kept.papers[0].reviews).toEqual([reply.reply]);
    expect(kept.papers[0].status).toBe('draft');
    expect(paperStamp({ ...paper, duration: '1 hour' })).not.toBe(reply.reply.stamp);
    // What colleagues said is not passed on with a shared course.
    expect(courseOf(kept, {}, { title: 'x', papers: true }).items.papers[0].reviews).toBeUndefined();
  });
  it('is refused with a student in it, damaged, or when it is something else', async () => {
    const ws = base();
    ws.papers[0].sections[0].questions[0].prompt = 'Amina Nakato has a fever.';
    await expect(reviewFile(ws, ws.papers[0], undefined)).rejects.toThrow(/names a student/);
    await expect(readReview(new Blob(['{"a":1}']))).rejects.toThrow(/not a paper to check/);
    const clean = base();
    const text = await new Response(await reviewFile(clean, clean.papers[0], undefined)).text();
    await expect(readReview(new Blob([text.replace('Question 5', 'Question 6')]))).rejects.toThrow(/damaged/);
  });
});

describe('a new semester', () => {
  const next = { unitIds: ['u1'], from: '2027-01-04', until: '2027-01-25', academicYear: '2026/2027', classes: { c1: 2 }, paperIds: ['p1'] };
  it('starts every unit at its first topic and leaves the old semester as it was', () => {
    const old = base();
    const before = sessionsOf(old);
    const ws = normalizeWorkspace(JSON.parse(JSON.stringify(startSemester(old, next))));
    const all = sessionsOf(ws).map((s) => `${s.date}:${s.topics.map((t) => t.id).join('')}`);
    expect(all).toEqual(['2026-03-02:a', '2026-03-09:b', '2026-03-16:c', '2026-03-23:', '2027-01-04:a', '2027-01-11:b', '2027-01-18:c', '2027-01-25:']);
    expect(before.map((s) => s.lesson.id)).toEqual(['l1', 'l1', 'l1', 'l1']);
    expect(ws.classes[0]).toMatchObject({ semester: 2, academicYear: '2026/2027' });
    expect(ws.settings.academicYear).toBe('2026/2027');
    const [, copy] = ws.papers;
    expect(copy).toMatchObject({ status: 'draft', academicYear: '2026/2027' });
    expect(copy.sections[0].questions[0].id).not.toBe('q0');
    expect(lastLessons(ws, 'u1')).toHaveLength(1);
    expect(lastLessons(ws, 'u1')[0]).toMatchObject({ from: '2027-01-04', off: [] });
  });
  it('the scheme and the record of work follow the semester that is going on', () => {
    const old = base({ taught: [] });
    const first = sessionsOf(old)[0];
    const ws = startSemester({ ...old, taught: [recordOf(first, { state: 'taught', covered: 100, topic: 'PK', remark: '' })] }, next);
    const run = ws.lessons[1].run!;
    expect(currentRun(ws, 'u1', '2026-03-10')).toBe('');
    expect(currentRun(ws, 'u1', '2026-05-01')).toBe(run);
    expect(currentRun(ws, 'u1', '2028-01-01')).toBe(run);
    expect(schemeOf(ws, ws.units[0], run).lessons.map((l) => l.session?.date)).toEqual(['2027-01-04', '2027-01-11', '2027-01-18']);
    expect(schemeOf(ws, ws.units[0], '').lessons[0]).toMatchObject({ week: 1, session: { date: '2026-03-02' } });
    expect(recordRows(ws, ws.units[0], run)).toEqual([]);
    expect(recordRows(ws, ws.units[0], '')).toHaveLength(1);
    // A plan is written once and used in both.
    const planned = { ...ws, plans: normalizeWorkspace({ plans: [{ id: 'x', unitId: 'u1', topicId: 'a', part: 1, minutes: 120, stages: [{ title: 'Talk', minutes: 120 }] }] }).plans };
    const has = planLookup(planned);
    expect(sessionsOf(planned).filter(has).map((s) => s.date)).toEqual(['2026-03-02', '2027-01-04']);
  });
  it('works out the next year and the first free week', () => {
    expect(['2025/2026', '2026', '2025 - 2026', 'Intake A'].map(nextYear)).toEqual(['2026/2027', '2027', '2026 - 2027', 'Intake A']);
    expect(firstFree(base(), '2026-03-10')).toBe('2026-04-06');
    expect(firstFree(base(), '2026-07-01')).toBe('2026-06-29');
  });
});

describe('a password instead of a PIN', () => {
  it('is accepted when it is long enough, and opens the account', async () => {
    expect(['1234', 'short1', 'aaaaaaaa', '7391', 'blue kettle 7'].map((p) => pinProblem(p) === '')).toEqual([false, false, false, true, true]);
    const lock = await makeLock(' blue kettle 7 ', 'ABCDEFGH2345');
    expect(lock.word).toBe(true);
    expect(isWord('7391')).toBe(false);
    expect(await tryLock(lock, 'blue kettle 7')).toBe('pin');
    expect(await tryLock(lock, 'Blue kettle 7')).toBeNull();
    expect(await tryLock(lock, 'abcd-efgh-2345')).toBe('recovery');
  });
});
