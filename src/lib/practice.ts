import { onScale, scriptTotal } from './itemAnalysis';
import { fromScaled } from './grading';
import { newPlacements } from './placements';
import { blankQuestion, paperMarks } from './papers';
import { startRubric, rubricMarks } from './rubric';
import { stepMarks } from './scripts';
import type { Paper, Question, Workspace } from './model';
import { handInId } from './handins';
import { addSample, SAMPLE_ID } from './sample';
import { addDays, datesOf, mondayOf, today, weekday } from './timetable';
import { emptyWorkspace, normalizeWorkspace, now } from './workspace';

// Practice mode: a whole class with made-up students, marks and lessons around
// today, in an account of its own. Nothing of it can reach the tutor's own
// work, and it is deleted when practice mode is left.

const NAMES = ['Amina Practice', 'Brian Practice', 'Carol Practice', 'Daniel Practice', 'Esther Practice', 'Frank Practice', 'Grace Practice', 'Henry Practice', 'Irene Practice', 'Joel Practice', 'Kate Practice', 'Liam Practice'];
const TEST: [string, string[], number][] = [
  ['Which route gives the fastest effect?', ['Oral', 'Intravenous', 'Rectal', 'Through the skin'], 1],
  ['Which route is spared first-pass metabolism in the liver?', ['A swallowed tablet', 'A swallowed syrup', 'An intravenous injection', 'A swallowed capsule'], 2],
  ['Where are most swallowed medicines absorbed?', ['Mouth', 'Stomach', 'Small intestine', 'Large intestine'], 2],
  ['Which organ changes most medicines into other substances?', ['Heart', 'Liver', 'Lung', 'Spleen'], 1],
  ['A medicine has a half-life of 6 hours. How much is left after 12 hours?', ['75%', '50%', '25%', '12.5%'], 2],
  ['Which organ removes most medicines from the body?', ['Kidney', 'Heart', 'Stomach', 'Skin'], 0],
  ['What does “distribution” mean?', ['The medicine leaves the body', 'The blood carries it to the tissues', 'The liver changes it', 'It dissolves in the stomach'], 1],
  ['Which form should not be crushed?', ['A plain tablet', 'A slow-release tablet', 'A powder', 'A syrup'], 1],
  ['What does “sublingual” mean?', ['Under the skin', 'Into a muscle', 'Under the tongue', 'Into a vein'], 2],
  ['After how many half-lives is about 12.5% left?', ['One', 'Two', 'Three', 'Four'], 2],
];

export function practiceWorkspace(date = today()): Workspace {
  const t = now();
  const base = emptyWorkspace();
  const ws = addSample({ ...base, settings: { ...base.settings, institution: 'Practice College', tutorName: 'Practice tutor', academicYear: `${date.slice(0, 4)}` } }, t);
  const [cat1, cat2] = ws.settings.components;
  const unitId = 'sample-unit';
  const classId = 'sample-class';
  const student = (i: number) => `practice-student-${i + 1}`;
  const q = (id: string, c: Partial<Question>): Question => ({ ...blankQuestion('short'), ...c, id });
  const paper = (id: string, kind: Paper['kind'], title: string, questions: Question[], c: Partial<Paper> = {}): Paper => ({
    id, unitId, kind, title, instructions: 'Answer all questions.', duration: '', academicYear: ws.settings.academicYear, topicIds: ['sample-topic-1', 'sample-topic-2'], status: 'final', model: '', createdAt: t, updatedAt: t,
    sections: [{ id: `${id}-section`, title: kind === 'practical' ? 'Stations' : 'Section A', type: questions[0].type, instructions: '', choose: 0, questions }], ...c,
  });
  const topicTitle = ws.units[0].topics[1].title;
  const test = paper('practice-test', 'test', 'SAMPLE 101 Test 1', TEST.map(([prompt, options, answerIndex], i) => q(`practice-q${i + 1}`, { type: 'mcq', prompt, options, answerIndex, answer: options[answerIndex], markingPoints: [{ point: options[answerIndex], marks: 1 }], marks: 1, topic: ws.units[0].topics[i < 3 || i > 6 ? 0 : 1].title })), { duration: '20 minutes' });
  const rubric = startRubric(20);
  const essay = paper('practice-essay', 'assignment', 'SAMPLE 101 Essay: from the mouth to the kidney', [q('practice-essay-1', { type: 'essay', prompt: 'Describe the way of a swallowed tablet through the body, from the mouth to the kidney.', answer: 'Absorption, first-pass metabolism, distribution and excretion, in this order, each with an example.', marks: 20, topic: topicTitle, rubric })], { due: addDays(date, -4) });
  const steps = ['Washes hands', 'Checks the name of the patient', 'Checks the medicine and the dose', 'Explains what will happen', 'Records the dose given'];
  const practical = paper('practice-practical', 'practical', 'SAMPLE 101 Giving a tablet', [q('practice-station', { type: 'practical', prompt: 'Giving a tablet to a patient', markingPoints: steps.map((point) => ({ point, marks: 2 })), marks: 10, topic: ws.units[0].topics[0].title })]);

  const marks = NAMES.flatMap((_, i) => {
    const mark = { studentId: student(i), unitId, remark: '', updatedAt: t };
    const out = [];
    // The last three did the test on paper: their sheets can be read for practice.
    if (i < 9) {
      const items = Object.fromEntries(test.sections[0].questions.map((x, k) => [x.id, (i * 7 + k * 3) % 11 < 9 - i ? 1 : 0]));
      out.push({ ...mark, id: `practice-m1-${i}`, componentId: cat1.id, score: onScale(scriptTotal(test, items), paperMarks(test), cat1.maxScore), paperId: test.id, items });
    }
    if (cat2 && i < 8) {
      const levels = rubric.map((__, k) => 1 + ((i + k) % 4));
      const value = rubricMarks(essay.sections[0].questions[0], levels)!;
      out.push({ ...mark, id: `practice-m2-${i}`, componentId: cat2.id, score: i < 6 ? onScale(value, 20, cat2.maxScore) : null, paperId: essay.id, items: { 'practice-essay-1': value }, levels: { 'practice-essay-1': levels } });
    }
    const third = ws.settings.components.find((c) => c.kind === 'practical');
    if (third && i < 4) {
      const done = [0, 1, 2, 3, 4].filter((k) => (i + k) % 5 !== 3);
      out.push({ ...mark, id: `practice-m3-${i}`, componentId: third.id, score: null, paperId: practical.id, items: { 'practice-station': stepMarks(practical.sections[0].questions[0], done) }, steps: { 'practice-station': done } });
    }
    return out;
  });

  const monday = mondayOf(date);
  const lesson = (id: string, day: number, start: string, end: string) => ({ id, unitId, day, start, end, room: 'Room 4', from: addDays(monday, -28), until: addDays(monday, 69), off: [], createdAt: t });
  const lessons = [lesson('practice-l1', weekday(date), '10:00', '12:00'), lesson('practice-l2', (weekday(date) % 7) + 1, '08:00', '09:00')];
  const past = lessons.flatMap((l) => datesOf(l).filter((d) => d < date).map((d) => ({ l, d }))).sort((a, b) => a.d.localeCompare(b.d));
  const taught = past.slice(0, -1).map(({ l, d }, i) => ({ id: `tl-${l.id}-${d}`, unitId, lessonId: l.id, date: d, start: l.start, end: l.end, state: i === 2 ? 'partly' : 'taught', covered: i === 2 ? 50 : 100, topic: ws.units[0].topics[i < 3 ? 0 : 1].title, remark: i === 2 ? 'Power cut' : '', createdAt: t, updatedAt: t }));
  const attendance = past.slice(0, 6).map(({ l, d }, i) => ({ id: `practice-a${i}`, unitId, classId, date: d, lessonId: l.id, absent: [student(3), ...(i % 2 ? [student(5)] : [])], excused: i === 1 ? [student(7)] : [], createdAt: t }));

  const due = essay.due!;
  const handins = NAMES.flatMap((_, i) => (i === 10 ? [] : [{ id: handInId(essay.id, student(i)), paperId: essay.id, unitId, studentId: student(i), on: i < 8 ? addDays(due, -(i % 3)) : i === 8 ? addDays(due, 2) : '', until: '', excused: i === 9, createdAt: t, updatedAt: t }]));
  const essayOf = (i: number) => marks.find((m) => m.id === `practice-m2-${i}`)?.items['practice-essay-1'] ?? 0;
  const second = cat2 ? [{ id: 'practice-second', paperId: essay.id, unitId, componentId: cat2.id, by: 'A colleague (made up)', tolerance: 10, scripts: [0, 2, 5, 7].map((i, k) => ({ no: k + 1, studentId: student(i), items: { 'practice-essay-1': fromScaled(Math.round((k === 1 ? Math.max(0, essayOf(i) - 5) : Math.min(20, essayOf(i) + 1)) * 100)) } })), createdAt: t, updatedAt: t }] : [];
  const sitting = (n: number, title: string, days: number, start: string, end: string, room: string, invigilators: string[]) => ({ id: `practice-x${n}`, unitId, classId, title, date: addDays(date, days), start, end, room, invigilators, createdAt: t, updatedAt: t });
  const skills = ['Greets and identifies the patient', 'Reads a prescription', 'Counts and labels tablets', 'Explains how to take a medicine'];
  const placements = newPlacements([0, 1, 2].map(student), { site: 'Practice Hospital, pharmacy', supervisor: 'A supervisor (made up)', from: addDays(date, -14), until: addDays(date, 14), needed: 80 * 60 }, skills, t).map((p, i) => ({
    ...p,
    log: Array.from({ length: 6 - i }, (_, k) => ({ id: `practice-h${i}${k}`, date: addDays(date, -12 + k * 2), minutes: 480, note: '' })),
    skills: p.skills.map((s, k) => (k < 3 - i ? { ...s, on: addDays(date, -6 + k), by: 'A supervisor (made up)' } : s)),
  }));

  return normalizeWorkspace({
    ...ws,
    programmes: ws.programmes.map((p) => (p.id === SAMPLE_ID ? { ...p, title: 'Practice course (not real)', overview: 'Everything here is made up. Try whatever you like.' } : p)),
    classes: ws.classes.map((c) => ({ ...c, name: 'Practice class' })),
    students: NAMES.map((name, i) => ({ ...ws.students[0], id: student(i), regNo: `PRACTICE/${String(i + 1).padStart(3, '0')}`, firstName: name.split(' ')[0], lastName: name.split(' ')[1] })),
    papers: [test, essay, practical],
    marks, lessons, taught, attendance, handins, second, placements,
    sittings: [sitting(1, 'Final exam', 20, '09:00', '12:00', 'Main hall', ['A. Example', 'B. Example']), sitting(2, 'Practical exam', 21, '09:00', '11:00', 'Laboratory', ['A. Example'])],
  });
}
