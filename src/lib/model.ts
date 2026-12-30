// Deep Tutor Pro workspace model. Everything the tutor creates lives in one
// Workspace object that is saved on the device; backup files carry it to
// another one.

export const SCHEMA_VERSION = 3;

export type ID = string;

/** Field path → "<ISO time>|<device id>" of its last edit, used to combine devices field by field. */
export type Edits = Record<string, string>;

/** Items that are saved and merged on their own. */
export interface Tracked {
  edits?: Edits;
}

export interface Programme extends Tracked {
  id: ID;
  title: string; // e.g. "Diploma in Pharmacy"
  institution: string;
  awardLevel: string; // Certificate / Diploma / Degree
  durationYears: number;
  totalHours: number;
  overview: string;
  entryRequirements: string;
  assessmentPolicy: string;
  sourceReferenceId?: ID; // the curriculum document it was analysed from
  createdAt: string;
  updatedAt: string;
}

export interface ClassGroup extends Tracked {
  id: ID;
  programmeId?: ID;
  name: string; // e.g. "Diploma in Pharmacy — Year 1 (2026 intake)"
  year: number; // year of study
  semester?: number; // the semester the class is in now
  intake: string; // e.g. "2026"
  academicYear: string; // e.g. "2026/2027"
  notes: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Topic {
  id: ID;
  title: string;
  hours: number; // contact hours from the curriculum
  objectives: string[];
  subtopics: string[];
  practicals: string;
}

export interface UnitHours {
  lecture: number;
  tutorial: number;
  practical: number;
  clinical: number;
  total: number;
}

export interface Unit extends Tracked {
  id: ID;
  programmeId?: ID;
  code: string;
  title: string;
  year: number;
  semester: number;
  creditUnits: number;
  hours: UnitHours;
  overview: string;
  aims: string[];
  outcomes: string[];
  topics: Topic[];
  teachingMethods: string[];
  assessment: string;
  references: string[];
  hoursEstimated: boolean;
  referenceIds: ID[]; // library documents linked to this unit
  analysed: boolean; // detailed outline extracted
  grading?: GradingScheme; // its own components, bands and pass mark; otherwise those of the settings
  proposal?: OutlineProposal; // the outline as read again from the curriculum, waiting for the tutor
  pace?: { minutes: number; perWeek: number }; // lessons where the timetable has none
  outlineSuggested?: boolean; // topics proposed by AI, not in the curriculum; until the tutor has checked them
  createdAt: string;
  updatedAt: string;
}

/** Differences are taken over one by one (lib/outlineDiff.ts). Topics the unit has keep their ids. */
export interface OutlineProposal {
  overview: string;
  aims: string[];
  outcomes: string[];
  topics: Topic[];
  teachingMethods: string[];
  assessment: string;
  references: string[];
  createdAt: string;
}

/** A newer text for a note the tutor approved or edited, waiting for their yes. */
export interface NoteProposal {
  markdown: string;
  reason: 'references' | 'online' | 'edit'; // an edit the tutor asked for, while the text changed
  summary: string; // what changed, in a few words
  base: string; // fingerprint of the text it was made from
  sourceIds: ID[];
  model: string;
  createdAt: string;
}

export interface Note extends Tracked {
  id: ID;
  unitId: ID;
  topicId?: ID;
  title: string;
  markdown: string;
  hourStart: number; // first contact hour this note covers (unit numbering)
  hourEnd: number;
  status: 'draft' | 'final';
  sourceIds: ID[];
  written?: string; // fingerprint of the text as AI wrote it: the same means nobody edited it
  weighed?: ID[]; // library documents already considered for this note
  checkedAt?: string; // when new advances were last looked for online
  proposal?: NoteProposal;
  refreshed?: { reason: 'references' | 'online'; summary: string; at: string }; // the last update
  model: string;
  createdAt: string;
  updatedAt: string;
}

export type ReferenceCategory =
  | 'curriculum'
  | 'textbook'
  | 'guideline'
  | 'past_paper'
  | 'notes'
  | 'image'
  | 'other';

export interface Reference extends Tracked {
  id: ID;
  name: string;
  category: ReferenceCategory;
  mime: string;
  size: number;
  text: string;
  pages: number;
  ocrPages: number;
  unitIds: ID[];
  folder?: string; // where it was in the folder it came from, e.g. "Year 1/Semester 2/PHA 112"
  url?: string; // where it was downloaded from, or can be found
  license?: string;
  citation?: string; // the book named in a curriculum that this is
  recordOnly?: boolean; // only what is known about a book; its text is not here
  handSorted?: boolean; // the tutor chose its category or units: the app does not change them
  aiOk?: boolean; // the tutor lets AI read it although it seems to name students (lib/private.ts)
  keepCopy?: boolean; // the tutor wants this copy kept although the same text is there already
  addedAt: string;
  updatedAt?: string;
}

export type QuestionType =
  | 'mcq'
  | 'true_false'
  | 'short'
  | 'structured'
  | 'essay'
  | 'case'
  | 'fill'
  | 'matching'
  | 'calculation'
  | 'practical';

export interface MarkingPoint {
  point: string;
  marks: number;
}

/** One line of a marking guide: what is judged, and how well it can be done. */
export interface RubricCriterion {
  title: string;
  levels: { title: string; marks: number }[];
}

export interface Question {
  id: ID;
  type: QuestionType;
  prompt: string;
  options: string[];
  answerIndex: number | null;
  answer: string;
  solution: string;
  markingPoints: MarkingPoint[];
  marks: number;
  topic: string;
  difficulty: string;
  outcome: string;
  rubric?: RubricCriterion[]; // marking guide, for essays and reports (lib/rubric.ts)
}

export interface PaperSection {
  id: ID;
  title: string;
  type: QuestionType;
  instructions: string;
  choose: number; // answer any N (0 = all)
  questions: Question[];
}

export type PaperKind = 'exam' | 'coursework' | 'assignment' | 'test' | 'quiz' | 'practical';

export interface Paper extends Tracked {
  id: ID;
  unitId: ID;
  kind: PaperKind;
  title: string;
  instructions: string;
  duration: string;
  academicYear: string;
  sections: PaperSection[];
  totalMarks?: number; // marks the paper is meant to carry (checked against its questions)
  variantOf?: ID; // the paper this version (A/B) was made from
  topicIds: ID[];
  formatId?: ID;
  status: 'draft' | 'final';
  model: string;
  due?: string; // last day to hand it in (lib/handins.ts)
  reviews?: PaperReview[]; // what colleagues said about it
  createdAt: string;
  updatedAt: string;
}

/** A colleague's check of a paper (lib/review.ts). It approves nothing: the tutor does. */
export interface PaperReview {
  id: ID;
  by: string;
  at: string;
  verdict: 'ready' | 'changes';
  summary: string;
  stamp: string; // of the paper as the colleague saw it
  comments: { questionId: ID; text: string; done?: boolean }[];
}

export interface FormatSection {
  title: string;
  type: QuestionType;
  count: number;
  marksEach: number;
  choose: number;
  instructions: string;
}

export interface ExamFormat extends Tracked {
  id: ID;
  name: string;
  duration: string;
  instructions: string;
  styleNotes: string;
  sections: FormatSection[];
  builtIn?: boolean;
  referenceId?: ID; // the past paper it was learned from
  createdAt: string;
  updatedAt?: string;
}

export interface BankQuestion extends Question, Tracked {
  unitId: ID;
  topicId?: ID;
  source: 'ai' | 'paper' | 'manual';
  /** Only the tutor makes a question final; AI questions start as drafts. */
  status: 'draft' | 'final';
  usedAt?: string; // when it was last put into a paper
  createdAt: string;
  updatedAt?: string;
}

export type Gender = 'Female' | 'Male' | 'Other' | '';
export type StudentStatus = 'Active' | 'Suspended' | 'Deferred' | 'Discontinued' | 'Completed' | 'Graduated';

export interface Student extends Tracked {
  id: ID;
  regNo: string;
  firstName: string;
  lastName: string;
  otherNames: string;
  gender: Gender;
  dateOfBirth: string;
  nationalId: string;
  phone: string;
  email: string;
  address: string;
  nationality: string;
  guardianName: string;
  guardianPhone: string;
  guardianRelation: string;
  classId: ID;
  admissionDate: string;
  sponsorship: string;
  status: StudentStatus;
  notes: string;
  comments?: Record<ID, string>; // on the result slip, by unit
  createdAt: string;
  updatedAt: string;
}

export interface GradeComponent {
  id: ID;
  name: string; // e.g. "CAT 1"
  kind: 'coursework' | 'assignment' | 'practical' | 'exam' | 'other';
  weight: number; // percentage of the final mark
  maxScore: number; // marks are entered out of this
}

export interface GradeBand {
  min: number; // inclusive lower bound (percent)
  grade: string;
  points: number;
  remark: string;
}

/** How the final mark of a unit is made. */
export interface GradingScheme {
  components: GradeComponent[];
  bands: GradeBand[];
  passMark: number;
  /** A pass after a resit counts as the pass mark at most. */
  capResits?: boolean;
}

/** Instead of a score: absent counts as 0, exempt is left out, withheld holds the result back. */
export type SpecialMark = 'absent' | 'exempt' | 'withheld';
export type CellValue = number | null | SpecialMark;

/** An earlier value of a mark. */
export interface MarkChange {
  at: string;
  from: CellValue;
  to: CellValue;
}

export interface MarkEntry extends Tracked {
  id: ID;
  studentId: ID;
  unitId: ID;
  componentId: ID;
  score: number | null; // at most two decimals; stored and graded as score × 100
  special?: SpecialMark; // then score is null
  attempt?: number; // 2 = first resit; left out for the first sitting
  year?: string; // academic year it was given in
  history?: MarkChange[];
  paperId?: ID; // the paper it was given for
  items?: Record<ID, number>; // marks for each question of that paper
  steps?: Record<ID, number[]>; // steps ticked in a practical: places in the question's marking points
  levels?: Record<ID, number[]>; // marking guide: the level chosen for each criterion, from 1; 0 = none yet
  remark: string;
  updatedAt: string;
}

/** Results of a class in a unit that the tutor approved: the marks are read-only and graded as they were then. */
export interface ResultSheet extends Tracked {
  id: ID;
  classId: ID;
  className: string;
  unitId: ID;
  academicYear: string;
  status: 'approved' | 'published';
  grading: GradingScheme;
  attempt: number; // sittings up to this one are locked
  studentIds: ID[];
  approvedBy: string;
  createdAt: string; // when it was approved
  publishedAt?: string;
  updatedAt?: string;
}

/** Who missed a lesson. */
export interface Attendance extends Tracked {
  id: ID;
  unitId: ID;
  classId: ID;
  date: string; // "2026-08-17"
  lessonId?: ID;
  absent: ID[];
  excused: ID[];
  createdAt: string;
  updatedAt?: string;
}

/** What a student did about a piece of work with a deadline (lib/handins.ts). */
export interface HandIn extends Tracked {
  id: ID; // made from the paper and the student
  paperId: ID;
  unitId: ID;
  studentId: ID;
  on: string; // day it was handed in; '' = not yet
  until: string; // more time for this student; '' = none
  excused: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Scripts a colleague marks as well (lib/secondMarks.ts). The colleague sees numbers, never names. */
export interface SecondMarking extends Tracked {
  id: ID;
  paperId: ID;
  unitId: ID;
  componentId: ID;
  by: string;
  tolerance: number; // percent of the marks of the paper the two may differ by
  scripts: { no: number; studentId: ID; items: Record<ID, number>; decided?: 'first' | 'second' | 'middle'; first?: Record<ID, number> }[];
  createdAt: string;
  updatedAt: string;
}

/** An exam in the exam timetable (lib/sittings.ts). */
export interface Sitting extends Tracked {
  id: ID;
  unitId: ID;
  classId: ID; // '' = none chosen
  title: string;
  date: string;
  start: string;
  end: string;
  room: string;
  invigilators: string[];
  createdAt: string;
  updatedAt: string;
}

/** Where a student practises, with the hours and skills (lib/placements.ts). */
export interface Placement extends Tracked {
  id: ID;
  studentId: ID;
  site: string;
  supervisor: string;
  from: string;
  until: string;
  needed: number; // minutes to complete; 0 = not set
  log: { id: ID; date: string; minutes: number; note: string }[];
  skills: { id: ID; name: string; on: string; by: string }[]; // on: day it was signed off, '' = not yet
  createdAt: string;
  updatedAt: string;
}

/** Deleted together, and kept for a while so that it can be put back. */
export interface TrashEntry extends Tracked {
  id: ID;
  label: string;
  items: Partial<Record<Collection, { id: string }[]>>;
  createdAt: string;
}

/** An earlier text of a note. */
export interface NoteVersion extends Tracked {
  id: ID;
  noteId: ID;
  title: string;
  markdown: string;
  byAi?: boolean; // an AI edit replaced it
  createdAt: string; // when it was replaced
}

/** One thing the assistant can do; checked again (state/assistant.ts) before it is done. */
export interface PlanStep {
  action: Record<string, unknown>;
  text: string;
  result?: string;
  link?: string;
  failed?: boolean;
  skipped?: boolean; // the tutor left it out
}
export interface Plan {
  state: 'waiting' | 'asked' | 'done' | 'dismissed';
  steps: PlanStep[];
}

export interface ChatMessage {
  id: ID;
  role: 'user' | 'assistant';
  content: string;
  /** `text` is what a document says, for follow-up questions; `image` a photo made small. */
  attachments: { kind: 'image' | 'document' | 'voice'; name: string; text?: string; image?: string }[];
  model?: string;
  sources?: { title: string; url: string; provider?: string }[];
  error?: boolean;
  plan?: Plan; // what the assistant offers to do in the app
  createdAt: string;
}

export interface Chat extends Tracked {
  id: ID;
  kind: 'solve' | 'tutor' | 'research';
  title: string;
  unitId?: ID;
  mode?: 'solve' | 'tutor' | 'mark';
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

/** The tutor's standing instructions to the AI, for everything and per kind of work. */
export interface Guidance {
  all: string;
  notes: string;
  papers: string;
  questions: string;
}

/** A weekly lesson of the timetable; which topics it reaches is worked out (lib/timetable.ts). */
export interface Lesson extends Tracked {
  id: ID;
  unitId: ID;
  day: number; // 1 = Monday … 7 = Sunday
  start: string; // "08:00"
  end: string;
  room: string;
  from: string; // first and last day of the semester, "2026-08-17"
  until: string;
  off: string[]; // days without it: holidays, for example
  run?: string; // lessons of one semester; each run starts at the first topic
  createdAt: string;
  updatedAt?: string;
}

export interface LessonStage {
  title: string;
  minutes: number;
  tutor: string;
  learners: string;
}
/** What is written about one lesson of the scheme of work (lib/scheme.ts), found by its topic and place in it. */
export interface LessonPlan extends Tracked {
  id: ID;
  unitId: ID;
  topicId: ID;
  part: number; // 1 = the first lesson on this topic
  minutes: number; // the length it was planned for
  objectives: string[]; // of this lesson; [] = those of the outline
  methods: string[];
  resources: string[];
  stages: LessonStage[];
  assessment: string;
  homework: string;
  status: 'draft' | 'final';
  sourceIds: ID[];
  model: string; // '' = written by the tutor
  createdAt: string;
  updatedAt: string;
}

/** What became of one lesson of the timetable (lib/record.ts). */
export interface TaughtLesson extends Tracked {
  id: ID; // made from the lesson and the date
  unitId: ID;
  lessonId: ID;
  date: string;
  start: string; // as it was that day
  end: string;
  state: 'taught' | 'partly' | 'not';
  covered: number; // percent of what was planned: 100, less, or 0
  topic: string; // what was taught, or planned if it was not
  remark: string; // stays on this device
  createdAt: string;
  updatedAt: string;
}

/** A picture shown in notes and questions (lib/pictures.ts). */
export interface Picture extends Tracked {
  id: ID;
  name: string;
  data: string; // a PNG or JPEG as a data address
  width: number;
  height: number;
  createdAt: string;
  updatedAt?: string;
}

/** The institution's own Word form, which the app fills in (lib/wordForm.ts). Stays on this device. */
export interface WordForm extends Tracked {
  id: ID;
  name: string;
  kind: 'exam' | 'plan';
  data: string; // the .docx file, base64
  createdAt: string;
  updatedAt?: string;
}

/** What documents carry besides the name of the institution. */
export interface Letterhead {
  /** A PNG picture as a data address; empty = none. */
  logo: string;
  /** Under the name: address, telephone or motto. */
  line: string;
  /** Who signs at the end, e.g. "Prepared by". */
  signatures: string[];
}

/** Something the tutor wrote, to show how they write. */
export interface WritingSample {
  id: ID;
  title: string;
  text: string;
}

export interface Settings extends Tracked {
  institution: string;
  tutorName: string;
  department: string;
  academicYear: string;
  provider: 'gemini'; // the only AI; kept because version 2.2 devices sharing this workspace read it
  noteDetail: 'brief' | 'standard' | 'comprehensive';
  guidance: Guidance;
  letterhead?: Letterhead;
  samples?: WritingSample[];
  components: GradeComponent[];
  bands: GradeBand[];
  passMark: number;
  capResits: boolean;
  holidays: string[]; // days without lessons, for the whole timetable
  attendanceMin: number; // percent of lessons a student has to attend; 0 = not checked
  theme: 'dark' | 'light' | 'system';
  updatedAt?: string; // when settings last changed (used when combining devices)
}

export interface Workspace {
  schema: number;
  programmes: Programme[];
  classes: ClassGroup[];
  units: Unit[];
  notes: Note[];
  references: Reference[];
  papers: Paper[];
  formats: ExamFormat[];
  bank: BankQuestion[];
  students: Student[];
  marks: MarkEntry[];
  chats: Chat[];
  lessons: Lesson[];
  plans: LessonPlan[];
  taught: TaughtLesson[];
  pictures: Picture[];
  forms: WordForm[];
  results: ResultSheet[];
  attendance: Attendance[];
  handins: HandIn[];
  second: SecondMarking[];
  sittings: Sitting[];
  placements: Placement[];
  trash: TrashEntry[];
  versions: NoteVersion[];
  settings: Settings;
  /** Deleted item ids → when, so a deletion is not undone when two devices are combined. */
  deleted: Record<ID, string>;
  updatedAt: string;
}

export type Collection = Exclude<keyof Workspace, 'schema' | 'settings' | 'updatedAt' | 'deleted'>;

export const COLLECTIONS: Collection[] = ['programmes', 'classes', 'units', 'notes', 'references', 'papers', 'formats', 'bank', 'students', 'marks', 'chats', 'lessons', 'plans', 'taught', 'pictures', 'forms', 'results', 'attendance', 'handins', 'second', 'sittings', 'placements', 'trash', 'versions'];
