// What the app asks the AI for. Field names match the JSON the prompts describe.

export interface SourceText {
  id: string;
  title: string;
  text: string;
}
export interface UnitCtx {
  code: string;
  title: string;
  year: number;
  overview?: string;
  total_hours?: number;
}
export interface TopicCtx {
  title: string;
  hours: number;
  objectives: string[];
  subtopics: string[];
  practicals?: string;
}
export type Sources = (SourceText & { refId?: string })[];

export interface OutlineBody {
  text: string;
  title_hint: string;
}
export interface UnitBody {
  programme: string;
  unit: UnitCtx;
  text: string;
}
export interface NotesBody {
  programme: string;
  unit: UnitCtx;
  topic: TopicCtx;
  hour_start: number;
  sources: Sources;
  detail: string;
  /** Titles of the topics taught before and after this one, in order. */
  before?: string[];
  after?: string[];
  /** Books the curriculum recommends for the unit. */
  books?: string[];
  examples?: SourceText[];
  audience?: string;
  instructions?: string;
}
export interface SectionBody {
  title: string;
  type: string;
  count: number;
  marks_each: number;
  choose: number;
  instructions: string;
}
export interface AssessmentBody {
  kind: string;
  programme: string;
  unit: UnitCtx;
  topics: TopicCtx[];
  sections: SectionBody[];
  duration: string;
  difficulty: string;
  style_notes: string;
  instructions: string;
  sources: Sources;
  /** Existing work of this lecturer or college, to follow in style. */
  examples?: SourceText[];
}
export interface QuestionsBody {
  unit: UnitCtx;
  topic: TopicCtx;
  count: number;
  types: string[];
  difficulty: string;
  sources: Sources;
  examples?: SourceText[];
  instructions?: string;
}
export interface Turn {
  role: 'user' | 'assistant';
  content: string;
}
export interface SolveBody {
  mode: 'solve' | 'tutor' | 'mark';
  text: string;
  history: Turn[];
  images: string[];
  documents: SourceText[];
  context?: string;
}

export interface SuggestBody {
  programme: string;
  unit: UnitCtx;
  /** The programme's other units, so that topics are not repeated. */
  siblings: string[];
  sources: SourceText[];
}

export interface LessonsBody {
  programme: string;
  unit: UnitCtx;
  /** What the curriculum says about teaching and assessing this unit. */
  methods: string[];
  assessment: string;
  lessons: { number: number; minutes: number; topic: string; part: number; of: number; subtopics: string[]; objectives: string[]; practicals: string }[];
  /** The lecturer's own notes on these topics, by their headings. */
  notes: { title: string; headings: string[] }[];
  sources: Sources;
}
export interface SuggestBooksBody {
  programme: string;
  unit: UnitCtx;
  topics: string[];
  /** What the lecturer has or the curriculum names already. */
  have: string[];
}

export interface MatchBody {
  name: string;
  category: string;
  /** The folders it came from. */
  folder?: string;
  /** The opening of the document, and what it says further in. */
  text: string;
  units: { label: string; topics: string[] }[];
}

export interface UpdateBody {
  title: string;
  unit: UnitCtx;
  markdown: string;
  /** New library documents, numbered on from the ones the notes already cite. */
  sources: SourceText[];
  /** What was found on the web, with its links. */
  findings?: string;
}

/** What the assistant may do, described to it, and what it may do it to. */
export interface CommandBody {
  text: string;
  history: Turn[];
  actions: string;
  workspace: string;
}
