import type { Workspace } from './model';
import { removeProgramme } from './curriculum';
import { now } from './workspace';

// A small course to try the app with. Everything in it says that it is a
// sample, its students are made up, and all of it goes away together.

export const SAMPLE_ID = 'sample-programme';
export const hasSample = (ws: Pick<Workspace, 'programmes'>): boolean => ws.programmes.some((p) => p.id === SAMPLE_ID);

export function addSample(ws: Workspace, t = now()): Workspace {
  if (hasSample(ws)) return ws;
  const topic = (n: number, title: string, hours: number, objectives: string[], subtopics: string[]) => ({ id: `sample-topic-${n}`, title, hours, objectives, subtopics, practicals: '' });
  const topics = [
    topic(1, 'How medicines enter the body', 4, ['Name the main routes of administration', 'Compare the oral and the intravenous route'], ['Oral route', 'Injections', 'First-pass metabolism']),
    topic(2, 'How the body handles medicines', 6, ['Explain absorption, distribution, metabolism and excretion', 'Use the half-life to describe how a level falls'], ['Absorption', 'Distribution', 'Metabolism', 'Excretion', 'Half-life']),
  ];
  const question = (n: number, prompt: string, options: string[], answerIndex: number, solution: string) => ({
    id: `sample-question-${n}`, type: 'mcq' as const, prompt, options, answerIndex, answer: options[answerIndex], solution, markingPoints: [{ point: options[answerIndex], marks: 1 }], marks: 1, topic: topics[1].title, difficulty: 'easy' as const, outcome: '', unitId: 'sample-unit', topicId: 'sample-topic-2', source: 'manual' as const, status: 'draft' as const, createdAt: t,
  });
  const student = (n: number, firstName: string) => ({
    id: `sample-student-${n}`, regNo: `SAMPLE/00${n}`, firstName, lastName: 'Sample', otherNames: '', gender: '' as const, dateOfBirth: '', nationalId: '', phone: '', email: '', address: '', nationality: '', guardianName: '', guardianPhone: '', guardianRelation: '', classId: 'sample-class', admissionDate: '', sponsorship: '', status: 'Active' as const, notes: 'Not a real person', createdAt: t, updatedAt: t,
  });
  return {
    ...ws,
    programmes: [...ws.programmes, { id: SAMPLE_ID, title: 'Sample course (not real)', institution: '', awardLevel: '', durationYears: 1, totalHours: 10, overview: 'A small course to try the app with. Remove it when you are done.', entryRequirements: '', assessmentPolicy: '', createdAt: t, updatedAt: t }],
    classes: [...ws.classes, { id: 'sample-class', programmeId: SAMPLE_ID, name: 'Sample class', year: 1, semester: 1, intake: '', academicYear: ws.settings.academicYear, notes: '', createdAt: t }],
    units: [...ws.units, { id: 'sample-unit', programmeId: SAMPLE_ID, code: 'SAMPLE 101', title: 'Introduction to medicines', year: 1, semester: 1, creditUnits: 1, hours: { lecture: 10, tutorial: 0, practical: 0, clinical: 0, total: 10 }, overview: 'A sample unit.', aims: [], outcomes: [], topics, teachingMethods: [], assessment: '', references: [], hoursEstimated: false, referenceIds: [], analysed: true, createdAt: t, updatedAt: t }],
    notes: [...ws.notes, {
      id: 'sample-note', unitId: 'sample-unit', topicId: 'sample-topic-2', title: topics[1].title, hourStart: 5, hourEnd: 10, status: 'draft', sourceIds: [], model: '', createdAt: t, updatedAt: t,
      markdown: `# ${topics[1].title}\n\n*Sample notes, to show what a page looks like.*\n\n## Learning objectives\n- Explain absorption, distribution, metabolism and excretion\n- Use the half-life to describe how a level falls\n\n## Four steps\n| Step | What happens |\n|---|---|\n| Absorption | The medicine moves from where it was given into the blood |\n| Distribution | The blood carries it to the tissues |\n| Metabolism | Mostly the liver changes it into other substances |\n| Excretion | Mostly the kidneys remove it |\n\n## Half-life\nThe half-life is the time in which the level in the blood falls by half. After one half-life 50% is left, after two 25%, after three 12.5%.\n`,
    }],
    bank: [...ws.bank,
      question(1, 'A medicine has a half-life of 4 hours. How much of it is left after 8 hours?', ['12.5%', '25%', '50%', '75%'], 1, '8 hours are two half-lives: 100% falls to 50% and then to 25%.'),
      question(2, 'Which organ removes most medicines and their products from the body?', ['The heart', 'The kidney', 'The spleen', 'The stomach'], 1, 'Most are excreted in the urine by the kidneys.'),
    ],
    students: [...ws.students, student(1, 'First'), student(2, 'Second'), student(3, 'Third')],
  };
}

/** Without the sample and everything made in it. */
export function removeSample(ws: Workspace): Workspace {
  const next = removeProgramme(ws, SAMPLE_ID);
  const people = new Set(ws.students.filter((s) => s.id.startsWith('sample-')).map((s) => s.id));
  return { ...next, classes: next.classes.filter((c) => c.id !== 'sample-class'), students: next.students.filter((s) => !people.has(s.id)), marks: next.marks.filter((m) => !people.has(m.studentId)), results: next.results.filter((r) => r.classId !== 'sample-class'), attendance: next.attendance.filter((a) => a.classId !== 'sample-class') };
}
