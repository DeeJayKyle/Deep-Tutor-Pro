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
}
export interface QuestionsBody {
  unit: UnitCtx;
  topic: TopicCtx;
  count: number;
  types: string[];
  difficulty: string;
  sources: Sources;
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

export interface MatchBody {
  name: string;
  category: string;
  /** The opening of the document, and what it says further in. */
  text: string;
  units: { label: string; topics: string[] }[];
}
