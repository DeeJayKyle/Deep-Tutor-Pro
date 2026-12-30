import type {
  Attendance,
  HandIn, Placement, SecondMarking, Sitting,
  Collection,
  GradingScheme,
  Lesson, LessonPlan,
  Picture, TaughtLesson, WordForm,
  MarkChange,
  NoteVersion,
  ResultSheet,
  TrashEntry,
  BankQuestion,
  Plan,
  Chat,
  ClassGroup,
  ExamFormat,
  GradeBand,
  GradeComponent,
  MarkEntry,
  Note,
  NoteProposal, OutlineProposal, PaperReview,
  Paper,
  Programme,
  Question,
  Reference,
  Settings,
  Student,
  Topic,
  Unit,
  Workspace,
} from './model';
import { COLLECTIONS, SCHEMA_VERSION } from './model';
import { isPictureData } from './pictures';
import { isDate, lessonProblem, minutes } from './timetable';
import { fromScaled, toScaled } from './grading';

export const uid = (prefix = ''): string =>
  prefix + (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

/** A short mark of a text: when it is the same, the text was not changed. */
export function fingerprint(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${text.length}.${h.toString(36)}`;
}

let skew = 0;
/** How far this device's clock is behind the cloud's. Small differences do not count. */
export const setClockSkew = (ms: number): void => {
  skew = Number.isFinite(ms) && Math.abs(ms) > 5000 ? ms : 0;
};
/** The time edits are stamped with: the cloud's when it is known, so that a wrong clock does not decide which edit is newer. */
export const now = (): string => new Date(Date.now() + skew).toISOString();

export function currentAcademicYear(date = new Date()): string {
  const y = date.getFullYear();
  // Academic years start in the second half of the calendar year in most institutions.
  return date.getMonth() >= 6 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
}

export const DEFAULT_COMPONENTS: GradeComponent[] = [
  { id: 'cat1', name: 'CAT 1', kind: 'coursework', weight: 15, maxScore: 100 },
  { id: 'cat2', name: 'CAT 2', kind: 'coursework', weight: 15, maxScore: 100 },
  { id: 'assign', name: 'Assignment', kind: 'assignment', weight: 10, maxScore: 100 },
  { id: 'exam', name: 'End of semester exam', kind: 'exam', weight: 60, maxScore: 100 },
];

export const DEFAULT_BANDS: GradeBand[] = [
  { min: 80, grade: 'A', points: 5, remark: 'Distinction' },
  { min: 70, grade: 'B+', points: 4.5, remark: 'Very good' },
  { min: 60, grade: 'B', points: 4, remark: 'Credit' },
  { min: 55, grade: 'C+', points: 3.5, remark: 'Good' },
  { min: 50, grade: 'C', points: 3, remark: 'Pass' },
  { min: 45, grade: 'D+', points: 2.5, remark: 'Marginal fail' },
  { min: 40, grade: 'D', points: 2, remark: 'Fail' },
  { min: 0, grade: 'F', points: 0, remark: 'Fail' },
];

export const BUILTIN_FORMATS: ExamFormat[] = [
  {
    id: 'fmt-standard',
    name: 'Standard paper (MCQ + short answer + long essay)',
    duration: '3 hours',
    instructions:
      'Answer ALL questions in Sections A and B, and any TWO questions in Section C. Write your registration number on every answer sheet.',
    styleNotes: '',
    builtIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    sections: [
      { title: 'Section A: Multiple choice questions', type: 'mcq', count: 30, marksEach: 1, choose: 0, instructions: 'Choose the single best answer.' },
      { title: 'Section B: Short answer questions', type: 'short', count: 8, marksEach: 5, choose: 0, instructions: 'Answer all questions.' },
      { title: 'Section C: Long essay questions', type: 'essay', count: 3, marksEach: 15, choose: 2, instructions: 'Answer any two questions.' },
    ],
  },
  {
    id: 'fmt-cat',
    name: 'Continuous assessment test (CAT)',
    duration: '1 hour',
    instructions: 'Answer ALL questions.',
    styleNotes: '',
    builtIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    sections: [
      { title: 'Section A: Multiple choice questions', type: 'mcq', count: 10, marksEach: 1, choose: 0, instructions: '' },
      { title: 'Section B: Short answer questions', type: 'short', count: 4, marksEach: 5, choose: 0, instructions: '' },
      { title: 'Section C: Long essay question', type: 'essay', count: 1, marksEach: 10, choose: 0, instructions: '' },
    ],
  },
  {
    id: 'fmt-assignment',
    name: 'Assignment (structured / case-based)',
    duration: 'Two weeks',
    instructions: 'Submit a typed answer of not more than 2,000 words with references.',
    styleNotes: '',
    builtIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    sections: [{ title: 'Assignment tasks', type: 'case', count: 2, marksEach: 50, choose: 0, instructions: '' }],
  },
];

export function defaultSettings(): Settings {
  return {
    institution: '',
    tutorName: '',
    department: '',
    academicYear: currentAcademicYear(),
    provider: 'gemini',
    noteDetail: 'standard',
    guidance: { all: '', notes: '', papers: '', questions: '' },
    components: DEFAULT_COMPONENTS.map((c) => ({ ...c })),
    bands: DEFAULT_BANDS.map((b) => ({ ...b })),
    passMark: 50,
    capResits: false,
    holidays: [],
    attendanceMin: 75,
    theme: 'light',
  };
}

export function emptyWorkspace(): Workspace {
  return {
    schema: SCHEMA_VERSION,
    programmes: [],
    classes: [],
    units: [],
    notes: [],
    references: [],
    papers: [],
    formats: BUILTIN_FORMATS.map((f) => structuredClone(f)),
    bank: [],
    students: [],
    marks: [],
    chats: [],
    lessons: [],
    plans: [],
    taught: [],
    pictures: [],
    forms: [],
    results: [],
    attendance: [],
    handins: [],
    second: [],
    sittings: [],
    placements: [],
    trash: [],
    versions: [],
    settings: defaultSettings(),
    deleted: {},
    updatedAt: now(),
  };
}

// ---------------------------------------------------------------------------
/** Nothing the tutor made yet: a fresh device that can simply take another copy. */
export function isEmptyWorkspace(ws: Workspace): boolean {
  return COLLECTIONS.every((k) => (k === 'trash' || k === 'versions' ? true : k === 'formats' ? ws.formats.every((f) => f.builtIn) : ws[k].length === 0)) && !ws.settings.updatedAt;
}

// Tolerant normalisation: saved data, restored backups and synced copies all
// pass through here. Missing fields get defaults; malformed items are dropped
// rather than crashing the app.
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : d);
const num = (v: unknown, d = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean) : []);
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(isObj) : []);
const id = (v: unknown, prefix: string): string => str(v) || uid(prefix);
const oneOf = <T extends string>(v: unknown, options: readonly T[], d: T): T =>
  (options as readonly string[]).includes(str(v)) ? (str(v) as T) : d;

const QUESTION_TYPES = ['mcq', 'true_false', 'short', 'structured', 'essay', 'case', 'fill', 'matching', 'calculation', 'practical'] as const;

export function normTopic(r: Raw): Topic {
  return {
    id: id(r.id, 't-'),
    title: str(r.title, 'Untitled topic'),
    hours: Math.max(0, num(r.hours)),
    objectives: strs(r.objectives),
    subtopics: strs(r.subtopics),
    practicals: str(r.practicals),
  };
}

export function normQuestion(r: Raw): Question {
  const given = Array.isArray(r.options) ? r.options.map((o) => str(o)) : [];
  const options = given.filter(Boolean);
  const at = r.answerIndex === null || r.answerIndex === undefined ? -1 : num(r.answerIndex, -1);
  // Empty options are dropped, and the answer stays with its option.
  const ai = given[at] ? given.slice(0, at).filter(Boolean).length : -1;
  return {
    id: id(r.id, 'q-'),
    type: oneOf(r.type, QUESTION_TYPES, 'short'),
    prompt: str(r.prompt),
    options,
    answerIndex: ai >= 0 ? ai : null,
    answer: str(r.answer),
    solution: str(r.solution),
    markingPoints: arr(r.markingPoints).map((p) => ({ point: str(p.point), marks: num(p.marks, 1) })),
    marks: Math.max(0, num(r.marks, 1)),
    topic: str(r.topic),
    difficulty: str(r.difficulty, 'moderate'),
    outcome: str(r.outcome),
    ...(arr(r.rubric).length ? { rubric: arr(r.rubric).map((c) => ({ title: str(c.title), levels: arr(c.levels).map((l) => ({ title: str(l.title), marks: Math.max(0, score(l.marks) || 0) })) })) } : {}),
  };
}

/** Per-field edit stamps ("<ISO time>|<device>"); anything else is dropped. */
function withEdits<T extends object>(raw: Raw, item: T): T {
  if (!isObj(raw.edits)) return item;
  const edits = Object.fromEntries(Object.entries(raw.edits).filter((e): e is [string, string] => typeof e[1] === 'string'));
  return Object.keys(edits).length ? { ...item, edits } : item;
}

const normComponents = (v: unknown): GradeComponent[] =>
  arr(v).map((c) => ({
    id: id(c.id, 'c-'),
    name: str(c.name, 'Component'),
    kind: oneOf(c.kind, ['coursework', 'assignment', 'practical', 'exam', 'other'] as const, 'other'),
    weight: Math.max(0, num(c.weight)),
    maxScore: Math.max(1, num(c.maxScore, 100)),
  }));
const normBands = (v: unknown): GradeBand[] => arr(v).map((b) => ({ min: num(b.min), grade: str(b.grade, '?'), points: num(b.points), remark: str(b.remark) })).sort((a, b) => b.min - a.min);

/** A whole scheme, or nothing: half of one would change results. */
function normScheme(v: unknown): GradingScheme | undefined {
  if (!isObj(v)) return undefined;
  const [components, bands] = [normComponents(v.components), normBands(v.bands)];
  return components.length && bands.length ? { components, bands, passMark: num(v.passMark, 50), ...(v.capResits ? { capResits: true } : {}) } : undefined;
}
const SPECIAL = ['absent', 'exempt', 'withheld'] as const;
const score = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : fromScaled(toScaled(num(v, NaN))));
const DECIDED = ['first', 'second', 'middle'] as const;
const day = (v: unknown): string => (isDate(str(v)) ? str(v) : '');
const scores = (v: unknown): Record<string, number> => (isObj(v) ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (Number.isFinite(score(x)) && score(x) !== null ? [[k, score(x)!]] : []))) : {});
const cellValue = (v: unknown) => SPECIAL.find((s) => s === v) ?? score(v);

const normOutline = (p: Raw): OutlineProposal => ({
  overview: str(p.overview),
  aims: strs(p.aims),
  outcomes: strs(p.outcomes),
  topics: arr(p.topics).map(normTopic),
  teachingMethods: strs(p.teachingMethods),
  assessment: str(p.assessment),
  references: strs(p.references),
  createdAt: str(p.createdAt),
});

function normUnit(r: Raw): Unit {
  const h = isObj(r.hours) ? r.hours : {};
  const t = now();
  return {
    id: id(r.id, 'u-'),
    programmeId: str(r.programmeId) || undefined,
    code: str(r.code),
    title: str(r.title, 'Untitled unit'),
    year: Math.max(1, Math.round(num(r.year, 1))),
    semester: Math.max(0, Math.round(num(r.semester, 1))),
    creditUnits: num(r.creditUnits),
    hours: {
      lecture: num(h.lecture),
      tutorial: num(h.tutorial),
      practical: num(h.practical),
      clinical: num(h.clinical),
      total: num(h.total),
    },
    overview: str(r.overview),
    aims: strs(r.aims),
    outcomes: strs(r.outcomes),
    topics: arr(r.topics).map(normTopic),
    teachingMethods: strs(r.teachingMethods),
    assessment: str(r.assessment),
    references: strs(r.references),
    hoursEstimated: Boolean(r.hoursEstimated),
    referenceIds: strs(r.referenceIds),
    analysed: Boolean(r.analysed),
    ...(normScheme(r.grading) ? { grading: normScheme(r.grading) } : {}),
    ...(isObj(r.proposal) && arr(r.proposal.topics).length ? { proposal: normOutline(r.proposal) } : {}),
    ...(isObj(r.pace) ? { pace: { minutes: Math.min(600, Math.max(10, Math.round(num(r.pace.minutes, 120)))), perWeek: Math.min(20, Math.max(1, Math.round(num(r.pace.perWeek, 1)))) } } : {}),
    ...(r.outlineSuggested ? { outlineSuggested: true } : {}),
    createdAt: str(r.createdAt, t),
    updatedAt: str(r.updatedAt, t),
  };
}

/** Links come from outside: only web addresses are kept. */
const webLink = (v: unknown): string | undefined => (/^https?:\/\//i.test(str(v)) ? str(v) : undefined);

const normGuidance = (v: unknown): Settings['guidance'] => {
  const g = isObj(v) ? v : {};
  return { all: str(g.all), notes: str(g.notes), papers: str(g.papers), questions: str(g.questions) };
};
/** Pictures come from outside too: only a PNG of a sensible size is kept. */
export const LOGO_MAX = 300_000;
export const SAMPLES_MAX = 3;
export const SAMPLE_LENGTH = 12_000;
export const isLogo = (v: unknown): v is string => typeof v === 'string' && v.length <= LOGO_MAX && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(v);
const normLetterhead = (v: unknown): Settings['letterhead'] =>
  isObj(v) ? { logo: isLogo(v.logo) ? v.logo : '', line: str(v.line).slice(0, 300), signatures: strs(v.signatures).map((s) => s.trim().slice(0, 80)).filter(Boolean).slice(0, 4) } : undefined;
const normSamples = (v: unknown): Settings['samples'] =>
  Array.isArray(v) ? arr(v).filter((s) => str(s.text).trim()).slice(0, SAMPLES_MAX).map((s) => ({ id: id(s.id, 'ws-'), title: str(s.title, 'Sample').slice(0, 200), text: str(s.text).slice(0, SAMPLE_LENGTH) })) : undefined;

const normProposal = (v: unknown): NoteProposal | undefined =>
  isObj(v) && str(v.markdown) ? { markdown: str(v.markdown), reason: oneOf(v.reason, ['references', 'online', 'edit'] as const, 'references'), summary: str(v.summary), base: str(v.base), sourceIds: strs(v.sourceIds), model: str(v.model), createdAt: str(v.createdAt) } : undefined;

const normReview = (v: Raw): PaperReview => ({
  id: id(v.id, 'rv-'),
  by: str(v.by).slice(0, 100),
  at: str(v.at, now()),
  verdict: oneOf(v.verdict, ['ready', 'changes'] as const, 'changes'),
  summary: str(v.summary).slice(0, 5000),
  stamp: str(v.stamp),
  comments: arr(v.comments)
    .map((c) => ({ questionId: str(c.questionId), text: str(c.text).slice(0, 5000), ...(c.done === true ? { done: true } : {}) }))
    .filter((c) => c.questionId && c.text.trim()),
});
const normPlan = (p: Raw): Plan => ({
  state: oneOf(p.state, ['waiting', 'asked', 'done', 'dismissed'] as const, 'dismissed'),
  steps: arr(p.steps).map((s) => ({ action: isObj(s.action) ? s.action : {}, text: str(s.text), result: str(s.result) || undefined, link: /^\/[^/]/.test(str(s.link)) ? str(s.link) : undefined, failed: Boolean(s.failed) || undefined, skipped: Boolean(s.skipped) || undefined })),
});

export function normalizeWorkspace(input: unknown): Workspace {
  const ws = normalizeFields(input);
  if (!isObj(input)) return ws;
  // Edit stamps are matched by id: malformed items were dropped, so positions differ.
  for (const key of COLLECTIONS) {
    const stamped = new Map(arr(input[key]).filter((x) => isObj(x.edits)).map((x) => [str(x.id), x]));
    const list = ws[key] as { id: string }[];
    if (stamped.size) (ws as unknown as Record<string, unknown>)[key] = list.map((x) => (stamped.has(x.id) ? withEdits(stamped.get(x.id)!, x) : x));
  }
  if (isObj(input.settings)) ws.settings = withEdits(input.settings, ws.settings);
  // Ids are the storage key: a repeated one (hand-edited backup) gets a new id
  // so neither item is lost.
  for (const key of COLLECTIONS) {
    const seen = new Set<string>();
    for (const item of ws[key] as { id: string }[]) {
      if (seen.has(item.id)) item.id = uid();
      seen.add(item.id);
    }
  }
  return ws;
}

function normalizeFields(input: unknown): Workspace {
  const base = emptyWorkspace();
  if (!isObj(input)) return base;
  const r = input;
  const t = now();
  const s = isObj(r.settings) ? r.settings : {};
  const [components, bands] = [normComponents(s.components), normBands(s.bands)];
  const settings: Settings = {
    ...base.settings,
    institution: str(s.institution),
    tutorName: str(s.tutorName),
    department: str(s.department),
    academicYear: str(s.academicYear, base.settings.academicYear),
    provider: 'gemini',
    noteDetail: oneOf(s.noteDetail, ['brief', 'standard', 'comprehensive'] as const, 'standard'),
    guidance: normGuidance(s.guidance),
    letterhead: normLetterhead(s.letterhead),
    samples: normSamples(s.samples),
    components: components.length ? components : base.settings.components,
    bands: bands.length ? bands : base.settings.bands,
    passMark: num(s.passMark, 50),
    capResits: Boolean(s.capResits),
    holidays: strs(s.holidays).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d)),
    attendanceMin: Math.min(100, Math.max(0, num(s.attendanceMin, 75))),
    theme: oneOf(s.theme, ['dark', 'light', 'system'] as const, 'dark'),
    updatedAt: str(s.updatedAt) || undefined,
  };
  const formats = arr(r.formats).map(
    (f): ExamFormat => ({
      id: id(f.id, 'fmt-'),
      name: str(f.name, 'Exam format'),
      duration: str(f.duration),
      instructions: str(f.instructions),
      styleNotes: str(f.styleNotes),
      builtIn: Boolean(f.builtIn),
      referenceId: str(f.referenceId) || undefined,
      createdAt: str(f.createdAt, t),
      updatedAt: str(f.updatedAt) || undefined,
      sections: arr(f.sections).map((x) => ({
        title: str(x.title),
        type: oneOf(x.type, QUESTION_TYPES, 'short'),
        count: Math.max(1, Math.round(num(x.count, 1))),
        marksEach: Math.max(0, num(x.marksEach, 1)),
        choose: Math.max(0, Math.round(num(x.choose))),
        instructions: str(x.instructions),
      })),
    }),
  );
  for (const builtIn of base.formats) if (!formats.some((f) => f.id === builtIn.id)) formats.push(builtIn);
  return {
    schema: SCHEMA_VERSION,
    programmes: arr(r.programmes).map(
      (p): Programme => ({
        id: id(p.id, 'p-'),
        title: str(p.title, 'Programme'),
        institution: str(p.institution),
        awardLevel: str(p.awardLevel),
        durationYears: Math.max(1, Math.round(num(p.durationYears, 1))),
        totalHours: num(p.totalHours),
        overview: str(p.overview),
        entryRequirements: str(p.entryRequirements),
        assessmentPolicy: str(p.assessmentPolicy),
        sourceReferenceId: str(p.sourceReferenceId) || undefined,
        createdAt: str(p.createdAt, t),
        updatedAt: str(p.updatedAt, t),
      }),
    ),
    classes: arr(r.classes).map(
      (c): ClassGroup => ({
        id: id(c.id, 'cl-'),
        programmeId: str(c.programmeId) || undefined,
        name: str(c.name, 'Class'),
        year: Math.max(1, Math.round(num(c.year, 1))),
        semester: Math.max(0, Math.round(num(c.semester))) || undefined,
        intake: str(c.intake),
        academicYear: str(c.academicYear, settings.academicYear),
        notes: str(c.notes),
        createdAt: str(c.createdAt, t),
        updatedAt: str(c.updatedAt) || undefined,
      }),
    ),
    units: arr(r.units).map(normUnit),
    notes: arr(r.notes).map(
      (n): Note => ({
        id: id(n.id, 'n-'),
        unitId: str(n.unitId),
        topicId: str(n.topicId) || undefined,
        title: str(n.title, 'Lecture notes'),
        markdown: str(n.markdown),
        hourStart: num(n.hourStart, 1),
        hourEnd: num(n.hourEnd, num(n.hourStart, 1)),
        status: oneOf(n.status, ['draft', 'final'] as const, 'draft'),
        sourceIds: strs(n.sourceIds),
        written: str(n.written) || undefined,
        weighed: Array.isArray(n.weighed) ? strs(n.weighed) : undefined,
        checkedAt: str(n.checkedAt) || undefined,
        proposal: normProposal(n.proposal),
        refreshed: isObj(n.refreshed) ? { reason: oneOf(n.refreshed.reason, ['references', 'online'] as const, 'references'), summary: str(n.refreshed.summary), at: str(n.refreshed.at) } : undefined,
        model: str(n.model),
        createdAt: str(n.createdAt, t),
        updatedAt: str(n.updatedAt, t),
      }),
    ),
    references: arr(r.references).map(
      (x): Reference => ({
        id: id(x.id, 'r-'),
        name: str(x.name, 'Document'),
        category: oneOf(x.category, ['curriculum', 'textbook', 'guideline', 'past_paper', 'notes', 'image', 'other'] as const, 'other'),
        mime: str(x.mime),
        size: num(x.size),
        text: str(x.text),
        pages: num(x.pages),
        ocrPages: num(x.ocrPages),
        unitIds: strs(x.unitIds),
        folder: str(x.folder) || undefined,
        url: webLink(x.url),
        license: str(x.license) || undefined,
        citation: str(x.citation) || undefined,
        recordOnly: Boolean(x.recordOnly) || undefined,
        handSorted: Boolean(x.handSorted) || undefined,
        aiOk: x.aiOk === true || undefined,
        keepCopy: Boolean(x.keepCopy) || undefined,
        addedAt: str(x.addedAt, t),
        updatedAt: str(x.updatedAt) || undefined,
      }),
    ),
    papers: arr(r.papers).map(
      (p): Paper => ({
        id: id(p.id, 'pp-'),
        unitId: str(p.unitId),
        kind: oneOf(p.kind, ['exam', 'coursework', 'assignment', 'test', 'quiz', 'practical'] as const, 'exam'),
        title: str(p.title, 'Assessment'),
        instructions: str(p.instructions),
        duration: str(p.duration),
        academicYear: str(p.academicYear, settings.academicYear),
        sections: arr(p.sections).map((sec) => ({
          id: id(sec.id, 's-'),
          title: str(sec.title, 'Section'),
          type: oneOf(sec.type, QUESTION_TYPES, 'short'),
          instructions: str(sec.instructions),
          choose: Math.max(0, Math.round(num(sec.choose))),
          questions: arr(sec.questions).map(normQuestion),
        })),
        ...(p.totalMarks === undefined || p.totalMarks === null ? {} : { totalMarks: Math.max(0, num(p.totalMarks)) }),
        ...(str(p.variantOf) ? { variantOf: str(p.variantOf) } : {}),
        topicIds: strs(p.topicIds),
        formatId: str(p.formatId) || undefined,
        status: oneOf(p.status, ['draft', 'final'] as const, 'draft'),
        model: str(p.model),
        ...(day(p.due) ? { due: day(p.due) } : {}),
        ...(arr(p.reviews).length ? { reviews: arr(p.reviews).map(normReview) } : {}),
        createdAt: str(p.createdAt, t),
        updatedAt: str(p.updatedAt, t),
      }),
    ),
    formats,
    bank: arr(r.bank).map(
      (q): BankQuestion => ({
        ...normQuestion(q),
        unitId: str(q.unitId),
        topicId: str(q.topicId) || undefined,
        source: oneOf(q.source, ['ai', 'paper', 'manual'] as const, 'manual'),
        // Questions from before there was a status: only the tutor's own were surely checked.
        status: oneOf(q.status, ['draft', 'final'] as const, str(q.source, 'manual') === 'manual' ? 'final' : 'draft'),
        usedAt: str(q.usedAt) || undefined,
        createdAt: str(q.createdAt, t),
        updatedAt: str(q.updatedAt) || undefined,
      }),
    ),
    students: arr(r.students).map(normStudent),
    marks: arr(r.marks)
      .map(
        (m): MarkEntry => ({
          id: id(m.id, 'm-'),
          studentId: str(m.studentId),
          unitId: str(m.unitId),
          componentId: str(m.componentId),
          score: SPECIAL.some((x) => x === m.special) ? null : score(m.score),
          ...(SPECIAL.some((x) => x === m.special) ? { special: oneOf(m.special, SPECIAL, 'absent') } : {}),
          ...(num(m.attempt) >= 2 ? { attempt: Math.min(9, Math.round(num(m.attempt))) } : {}),
          ...(str(m.year) ? { year: str(m.year) } : {}),
          ...(arr(m.history).length ? { history: arr(m.history).map((h): MarkChange => ({ at: str(h.at), from: cellValue(h.from), to: cellValue(h.to) })) } : {}),
          ...(isObj(m.items) ? { items: Object.fromEntries(Object.entries(m.items).filter((e): e is [string, number] => Number.isFinite(score(e[1]))).map(([k, v]) => [k, score(v)!])) } : {}),
          ...(isObj(m.levels) ? { levels: Object.fromEntries(Object.entries(m.levels).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => (Number.isInteger(x) && x >= 0 ? x : 0)) : []])) } : {}),
          ...(isObj(m.steps) ? { steps: Object.fromEntries(Object.entries(m.steps).map(([k, v]) => [k, Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x >= 0) : []])) } : {}),
          paperId: str(m.paperId) || undefined,
          remark: str(m.remark),
          updatedAt: str(m.updatedAt, t),
        }),
      )
      .filter((m) => m.studentId && m.unitId && m.componentId && (m.score === null || Number.isFinite(m.score))),
    chats: arr(r.chats).map(
      (c): Chat => ({
        id: id(c.id, 'ch-'),
        kind: oneOf(c.kind, ['solve', 'tutor', 'research'] as const, 'solve'),
        title: str(c.title, 'Conversation'),
        unitId: str(c.unitId) || undefined,
        ...(oneOf(c.mode, ['solve', 'tutor', 'mark'] as const, 'solve') === str(c.mode) ? { mode: oneOf(c.mode, ['solve', 'tutor', 'mark'] as const, 'solve') } : {}),
        messages: arr(c.messages).map((m) => ({
          id: id(m.id, 'msg-'),
          role: oneOf(m.role, ['user', 'assistant'] as const, 'user'),
          content: str(m.content),
          attachments: arr(m.attachments).map((a) => ({
            kind: oneOf(a.kind, ['image', 'document', 'voice'] as const, 'document'),
            name: str(a.name),
            ...(str(a.text) ? { text: str(a.text) } : {}),
            ...(/^data:image\//.test(str(a.image)) ? { image: str(a.image) } : {}),
          })),
          model: str(m.model) || undefined,
          sources: arr(m.sources).map((x) => ({ title: str(x.title), url: str(x.url), provider: str(x.provider) || undefined })),
          error: Boolean(m.error) || undefined,
          plan: isObj(m.plan) ? normPlan(m.plan) : undefined,
          createdAt: str(m.createdAt, t),
        })),
        createdAt: str(c.createdAt, t),
        updatedAt: str(c.updatedAt, t),
      }),
    ),
    lessons: arr(r.lessons)
      .map(
        (l): Lesson => ({
          id: id(l.id, 'l-'),
          unitId: str(l.unitId),
          day: Math.min(7, Math.max(1, Math.round(num(l.day, 1)))),
          start: str(l.start),
          end: str(l.end),
          room: str(l.room),
          from: str(l.from),
          until: str(l.until),
          off: strs(l.off),
          ...(str(l.run) ? { run: str(l.run) } : {}),
          createdAt: str(l.createdAt, t),
          updatedAt: str(l.updatedAt) || undefined,
        }),
      )
      .filter((l) => !lessonProblem(l)),
    plans: arr(r.plans)
      .map(
        (p): LessonPlan => ({
          id: id(p.id, 'lp-'),
          unitId: str(p.unitId),
          topicId: str(p.topicId),
          part: Math.max(1, Math.round(num(p.part, 1))),
          minutes: Math.max(0, Math.round(num(p.minutes, 0))),
          objectives: strs(p.objectives),
          methods: strs(p.methods),
          resources: strs(p.resources),
          stages: arr(p.stages).map((s) => ({ title: str(s.title), minutes: Math.max(0, Math.round(num(s.minutes, 0))), tutor: str(s.tutor), learners: str(s.learners) })),
          assessment: str(p.assessment),
          homework: str(p.homework),
          status: oneOf(p.status, ['draft', 'final'] as const, 'draft'),
          sourceIds: strs(p.sourceIds),
          model: str(p.model),
          createdAt: str(p.createdAt, t),
          updatedAt: str(p.updatedAt, t),
        }),
      )
      .filter((p) => p.unitId && p.topicId),
    taught: arr(r.taught)
      .map((x): TaughtLesson => {
        const state = oneOf(x.state, ['taught', 'partly', 'not'] as const, 'taught');
        return { id: id(x.id, 'tl-'), unitId: str(x.unitId), lessonId: str(x.lessonId), date: str(x.date), start: str(x.start), end: str(x.end), state, covered: state === 'taught' ? 100 : state === 'not' ? 0 : Math.min(95, Math.max(5, Math.round(num(x.covered, 50)))), topic: str(x.topic), remark: str(x.remark), createdAt: str(x.createdAt, t), updatedAt: str(x.updatedAt, t) };
      })
      .filter((x) => x.unitId && isDate(x.date) && minutes(x.end) > minutes(x.start)),
    pictures: arr(r.pictures)
      .map((p): Picture => ({ id: id(p.id, 'pi-'), name: str(p.name), data: isPictureData(p.data) ? p.data : '', width: Math.round(num(p.width, 0)), height: Math.round(num(p.height, 0)), createdAt: str(p.createdAt, t), updatedAt: str(p.updatedAt) || undefined }))
      .filter((p) => p.data && p.width > 0 && p.height > 0 && /^[\w-]+$/.test(p.id)),
    forms: arr(r.forms)
      .map((f): WordForm => ({ id: id(f.id, 'wf-'), name: str(f.name, 'Form'), kind: oneOf(f.kind, ['exam', 'plan'] as const, 'exam'), data: str(f.data), createdAt: str(f.createdAt, t), updatedAt: str(f.updatedAt) || undefined }))
      .filter((f) => /^[A-Za-z0-9+/]+=*$/.test(f.data)),
    results: arr(r.results).flatMap((x): ResultSheet[] => {
      const grading = normScheme(x.grading);
      if (!grading || !str(x.unitId)) return [];
      return [{ id: id(x.id, 'rs-'), classId: str(x.classId), className: str(x.className), unitId: str(x.unitId), academicYear: str(x.academicYear), status: oneOf(x.status, ['approved', 'published'] as const, 'approved'), grading, attempt: Math.max(1, Math.round(num(x.attempt, 1))), studentIds: strs(x.studentIds), approvedBy: str(x.approvedBy), createdAt: str(x.createdAt, t), publishedAt: str(x.publishedAt) || undefined, updatedAt: str(x.updatedAt) || undefined }];
    }),
    attendance: arr(r.attendance)
      .map((a): Attendance => ({ id: id(a.id, 'at-'), unitId: str(a.unitId), classId: str(a.classId), date: str(a.date), lessonId: str(a.lessonId) || undefined, absent: strs(a.absent), excused: strs(a.excused), createdAt: str(a.createdAt, t), updatedAt: str(a.updatedAt) || undefined }))
      .filter((a) => a.unitId && /^\d{4}-\d\d-\d\d$/.test(a.date)),
    handins: arr(r.handins)
      .map((h): HandIn => ({ id: id(h.id, 'hi-'), paperId: str(h.paperId), unitId: str(h.unitId), studentId: str(h.studentId), on: day(h.on), until: day(h.until), excused: h.excused === true, createdAt: str(h.createdAt, t), updatedAt: str(h.updatedAt, t) }))
      .filter((h) => h.paperId && h.studentId),
    second: arr(r.second)
      .map((x): SecondMarking => ({
        id: id(x.id, 'sm-'),
        paperId: str(x.paperId),
        unitId: str(x.unitId),
        componentId: str(x.componentId),
        by: str(x.by),
        tolerance: Math.min(100, Math.max(0, num(x.tolerance, 10))),
        scripts: arr(x.scripts)
          .map((s) => ({ no: Math.round(num(s.no, 0)), studentId: str(s.studentId), items: scores(s.items), ...(DECIDED.includes(s.decided as 'first') ? { decided: s.decided as 'first' } : {}), ...(isObj(s.first) ? { first: scores(s.first) } : {}) }))
          .filter((s) => s.no > 0 && s.studentId),
        createdAt: str(x.createdAt, t),
        updatedAt: str(x.updatedAt, t),
      }))
      .filter((x) => x.paperId && x.scripts.length),
    sittings: arr(r.sittings)
      .map((x): Sitting => ({ id: id(x.id, 'ex-'), unitId: str(x.unitId), classId: str(x.classId), title: str(x.title), date: str(x.date), start: str(x.start), end: str(x.end), room: str(x.room), invigilators: strs(x.invigilators), createdAt: str(x.createdAt, t), updatedAt: str(x.updatedAt, t) }))
      .filter((x) => isDate(x.date) && minutes(x.end) > minutes(x.start)),
    placements: arr(r.placements)
      .map((p): Placement => ({
        id: id(p.id, 'cp-'),
        studentId: str(p.studentId),
        site: str(p.site),
        supervisor: str(p.supervisor),
        from: day(p.from),
        until: day(p.until),
        needed: Math.max(0, Math.round(num(p.needed, 0))),
        log: arr(p.log).map((l) => ({ id: id(l.id, 'ph-'), date: day(l.date), minutes: Math.max(0, Math.round(num(l.minutes, 0))), note: str(l.note) })).filter((l) => l.date && l.minutes),
        skills: arr(p.skills).map((s) => ({ id: id(s.id, 'ps-'), name: str(s.name), on: day(s.on), by: str(s.by) })).filter((s) => s.name),
        createdAt: str(p.createdAt, t),
        updatedAt: str(p.updatedAt, t),
      }))
      .filter((p) => p.studentId),
    trash: arr(r.trash)
      .map((x): TrashEntry => ({ id: id(x.id, 'tr-'), label: str(x.label, 'Deleted'), items: normKept(x.items), createdAt: str(x.createdAt, t) }))
      .filter((x) => x.createdAt > daysAgo(TRASH_DAYS) && Object.keys(x.items).length),
    versions: arr(r.versions).map((v): NoteVersion => ({ id: id(v.id, 'v-'), noteId: str(v.noteId), title: str(v.title), markdown: str(v.markdown), ...(v.byAi ? { byAi: true } : {}), createdAt: str(v.createdAt, t) })).filter((v) => v.noteId && v.markdown),
    settings,
    deleted: normDeleted(r.deleted),
    updatedAt: str(r.updatedAt, t),
  };
}

export const TRASH_DAYS = 30;
const daysAgo = (days: number) => new Date(Date.now() - days * 864e5).toISOString();

/** What the recycle bin holds is checked when it is put back; here only its shape. */
function normKept(v: unknown): TrashEntry['items'] {
  if (!isObj(v)) return {};
  const out: TrashEntry['items'] = {};
  for (const key of COLLECTIONS) {
    const items = arr(v[key]).filter((x): x is Raw & { id: string } => typeof x.id === 'string' && !!x.id);
    if (items.length) out[key as Collection] = items;
  }
  return out;
}

const TOMBSTONE_DAYS = 180;

function normDeleted(v: unknown): Record<string, string> {
  if (!isObj(v)) return {};
  const cutoff = new Date(Date.now() - TOMBSTONE_DAYS * 864e5).toISOString();
  const out: Record<string, string> = {};
  for (const [k, when] of Object.entries(v)) if (typeof when === 'string' && when > cutoff) out[k] = when;
  return out;
}

export function normStudent(s: Raw): Student {
  const t = now();
  return {
    id: id(s.id, 'st-'),
    regNo: str(s.regNo),
    firstName: str(s.firstName),
    lastName: str(s.lastName),
    otherNames: str(s.otherNames),
    gender: oneOf(s.gender, ['Female', 'Male', 'Other', ''] as const, ''),
    dateOfBirth: str(s.dateOfBirth),
    nationalId: str(s.nationalId),
    phone: str(s.phone),
    email: str(s.email),
    address: str(s.address),
    nationality: str(s.nationality),
    guardianName: str(s.guardianName),
    guardianPhone: str(s.guardianPhone),
    guardianRelation: str(s.guardianRelation),
    classId: str(s.classId),
    admissionDate: str(s.admissionDate),
    sponsorship: str(s.sponsorship),
    status: oneOf(s.status, ['Active', 'Suspended', 'Deferred', 'Discontinued', 'Completed', 'Graduated'] as const, 'Active'),
    notes: str(s.notes),
    ...(isObj(s.comments) ? { comments: Object.fromEntries(Object.entries(s.comments).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1])) } : {}),
    createdAt: str(s.createdAt, t),
    updatedAt: str(s.updatedAt, t),
  };
}

export const fullName = (s: Pick<Student, 'firstName' | 'lastName' | 'otherNames'>): string =>
  [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(' ') || 'Unnamed student';

export const unitLabel = (u: Pick<Unit, 'code' | 'title'>): string => (u.code ? `${u.code} · ${u.title}` : u.title);

// ---------------------------------------------------------------------------
// Migration from Deep Tutor Pro 1.x (localStorage "deeptutor_*_v2" keys).
// ---------------------------------------------------------------------------

// Items of the 1.x "Load pharmacy sample" demo, recognised by their fixed ids.
const DEMO_IDS = {
  programme: 'curr-pharm-01',
  unitPrefix: 'unit-pha-',
  notes: /^note-\d{1,2}$/, // user notes were note-<timestamp>
  students: /^std-0\d$/,
  marks: /^mark-0\d$/,
  references: /^ref-(\d{1,2}|demo.*)$/, // user uploads were ref-<timestamp>
};

/** The 1.x gradebook: raw scores out of these maxima, added up to a percentage. */
export const LEGACY_COMPONENTS: GradeComponent[] = [
  { id: 'cat1', name: 'CAT 1', kind: 'coursework', weight: 15, maxScore: 15 },
  { id: 'cat2', name: 'CAT 2', kind: 'coursework', weight: 15, maxScore: 15 },
  { id: 'assign', name: 'Assignment', kind: 'assignment', weight: 10, maxScore: 10 },
  { id: 'prac', name: 'Practical', kind: 'practical', weight: 20, maxScore: 20 },
  { id: 'exam', name: 'Final exam', kind: 'exam', weight: 40, maxScore: 40 },
];

export const LEGACY_BANDS: GradeBand[] = [
  { min: 80, grade: 'A', points: 5, remark: 'Excellent' },
  { min: 75, grade: 'B+', points: 4.5, remark: 'Very good' },
  { min: 70, grade: 'B', points: 4, remark: 'Good' },
  { min: 65, grade: 'C+', points: 3.5, remark: 'Fairly good' },
  { min: 60, grade: 'C', points: 3, remark: 'Fair' },
  { min: 50, grade: 'D', points: 2, remark: 'Pass' },
  { min: 0, grade: 'F', points: 0, remark: 'Fail' },
];

export function migrateLegacy(read: (key: string) => string | null): Workspace | null {
  const parse = (key: string): unknown => {
    try {
      const raw = read(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };
  const pkg = parse('deeptutor_curriculum_package_v2');
  const students = parse('deeptutor_students_biodata_v2');
  const marks = parse('deeptutor_student_marks_v2');
  const notes = parse('deeptutor_lecture_notes_v2');
  const refs = parse('deeptutor_reference_docs_v2');
  if (!isObj(pkg) && !Array.isArray(students) && !Array.isArray(refs) && !Array.isArray(notes)) return null;

  // Only the 1.x demo sample is left behind; everything the tutor entered is carried over,
  // even when the demo curriculum is still stored alongside it.
  const ws = emptyWorkspace();
  const t = now();
  const demoUnit = (id: string) => id.startsWith(DEMO_IDS.unitPrefix);
  if (isObj(pkg)) {
    const isDemoPkg = str(pkg.id) === DEMO_IDS.programme;
    const units = arr(pkg.courseUnits).filter((cu) => !(isDemoPkg && demoUnit(str(cu.id))));
    if (!isDemoPkg || units.length) {
      const programme: Programme = {
        id: uid('p-'),
        title: str(pkg.title, 'Programme'),
        institution: str(pkg.institution),
        awardLevel: str(pkg.level),
        durationYears: Math.max(1, Math.round(num(pkg.durationYears, 1))),
        totalHours: num(pkg.totalCurriculumHours),
        overview: str(pkg.overviewSummary),
        entryRequirements: '',
        assessmentPolicy: '',
        createdAt: t,
        updatedAt: t,
      };
      ws.programmes.push(programme);
      for (const cu of units) {
        ws.units.push({
          ...normUnit({}),
          id: str(cu.id) || uid('u-'),
          programmeId: programme.id,
          code: str(cu.code),
          title: str(cu.title, 'Unit'),
          year: Math.max(1, Math.round(num(cu.yearOfStudy, 1))),
          semester: Math.round(num(cu.semester, 1)),
          creditUnits: num(cu.creditUnits),
          hours: {
            lecture: num(cu.lectureHours),
            tutorial: num(cu.tutorialHours),
            practical: num(cu.practicalHours),
            clinical: 0,
            total: num(cu.totalContactHours),
          },
          overview: str(cu.courseOverview),
          aims: strs(cu.generalObjectives),
          topics: arr(cu.topics).map((tp) =>
            normTopic({ id: tp.id, title: tp.title, hours: tp.allocatedHours, objectives: tp.learningObjectives, subtopics: tp.subtopics, practicals: tp.suggestedPracticals }),
          ),
          analysed: true,
        });
      }
      for (let y = 1; y <= programme.durationYears; y += 1) {
        ws.classes.push({ id: uid('cl-'), programmeId: programme.id, name: `${programme.title} — Year ${y}`, year: y, intake: '', academicYear: ws.settings.academicYear, notes: '', createdAt: t });
      }
    }
  }
  for (const n of arr(notes)) {
    if (DEMO_IDS.notes.test(str(n.id)) && demoUnit(str(n.courseUnitId))) continue;
    const md = [`# ${str(n.title)}`, str(n.theoreticalContent), str(n.workedExamplesOrCases), str(n.clinicalOrLabPracticum)].filter(Boolean).join('\n\n');
    ws.notes.push({ id: str(n.id) || uid('n-'), unitId: str(n.courseUnitId), topicId: str(n.topicId) || undefined, title: str(n.title, 'Lecture notes'), markdown: md, hourStart: 1, hourEnd: 1, status: 'draft', sourceIds: [], model: '', createdAt: t, updatedAt: t });
  }
  for (const r of arr(refs)) {
    if (DEMO_IDS.references.test(str(r.id))) continue;
    ws.references.push({ id: str(r.id) || uid('r-'), name: str(r.name, 'Document'), category: 'other', mime: '', size: 0, text: str(r.extractedText), pages: 0, ocrPages: 0, unitIds: [], addedAt: str(r.uploadedAt, t) });
  }
  const realStudents = arr(students).filter((s) => !DEMO_IDS.students.test(str(s.id)));
  const byCohort = new Map<string, string>();
  for (const s of realStudents) {
    const cohort = str(s.classCohort, `Year ${num(s.yearOfStudy, 1)}`);
    if (!byCohort.has(cohort)) {
      const cls: ClassGroup = { id: uid('cl-'), name: cohort, year: Math.max(1, Math.round(num(s.yearOfStudy, 1))), intake: '', academicYear: ws.settings.academicYear, notes: '', createdAt: t };
      ws.classes.push(cls);
      byCohort.set(cohort, cls.id);
    }
    const [firstName, ...rest] = str(s.fullName).split(/\s+/);
    ws.students.push(
      normStudent({
        id: s.id,
        regNo: s.regNumber,
        firstName,
        lastName: rest.pop() ?? '',
        otherNames: rest.join(' '),
        gender: s.gender,
        dateOfBirth: s.dateOfBirth,
        phone: s.contactPhone,
        email: s.email,
        address: s.homeDistrictAddress,
        guardianName: s.nextOfKinName,
        guardianPhone: s.nextOfKinPhone,
        guardianRelation: s.nextOfKinRelationship,
        classId: byCohort.get(cohort),
        status: s.enrollmentStatus === 'On Leave' ? 'Deferred' : s.enrollmentStatus,
      }),
    );
  }
  const map: [string, string][] = [
    ['cat1Score', 'cat1'],
    ['cat2Score', 'cat2'],
    ['assignmentScore', 'assign'],
    ['practicalScore', 'prac'],
    ['finalExamScore', 'exam'],
  ];
  const known = new Set(ws.students.map((s) => s.id));
  for (const m of arr(marks)) {
    if (DEMO_IDS.marks.test(str(m.id)) || !known.has(str(m.studentId))) continue;
    for (const [field, comp] of map) {
      // Blank or unreadable 1.x scores stay unentered; they must not become a 0 mark.
      const raw = num(m[field], NaN);
      if (!Number.isFinite(raw)) continue;
      // Raw scores are kept on the 1.x scale (see LEGACY_COMPONENTS), so finals and grades are unchanged.
      ws.marks.push({ id: uid('m-'), studentId: str(m.studentId), unitId: str(m.courseUnitId), componentId: comp, score: raw, remark: str(m.remarks), updatedAt: t });
    }
  }
  if (ws.marks.length) {
    ws.settings.components = LEGACY_COMPONENTS.map((c) => ({ ...c }));
    ws.settings.bands = LEGACY_BANDS.map((b) => ({ ...b }));
    ws.settings.passMark = 50;
  }
  if (!ws.units.length && !ws.students.length && !ws.references.length && !ws.notes.length) return null;
  return ws;
}
