import type { Collection, Settings, Workspace } from '../model';
import type { DocMeta, SheetDef } from '../exportFormats';
import type { Extracted } from '../extract';

// Messages between the app and src/workers/engine.worker.ts.

/** What changed since the last save. `full` replaces everything stored. */
export interface WorkspaceDelta {
  full: boolean;
  upserts: Partial<Record<Collection, { id: string }[]>>;
  removes: Partial<Record<Collection, string[]>>;
  /** Item order of every collection whose membership or order changed. */
  order: Partial<Record<Collection, string[]>>;
  settings?: Settings;
  deleted?: Workspace['deleted'];
  schema: number;
  updatedAt: string;
}

export interface SearchHit {
  refId: string;
  /** Page, slide or sheet the passage is on ("Page 12"), when known. */
  place: string;
  text: string;
  /** The passage around the match, with matches between U+0002 and U+0003. */
  snippet: string;
  score: number;
}

/** 'held': paused by the tutor, so only the tutor continues it. */
export type QueuedJobStatus = 'queued' | 'running' | 'paused' | 'held';

/** A long AI job as stored on the device, so it can continue after a restart. */
export interface QueuedJob {
  id: string;
  kind: string;
  label: string;
  link?: string;
  payload: unknown;
  /** Item ids still to do, and all of them. */
  pending: string[];
  items: string[];
  status: QueuedJobStatus;
  errors: string[];
  createdAt: string;
  updatedAt: string;
}

export type ProgressPhase = 'open' | 'migrate' | 'read' | 'ocr' | 'export' | 'checksum';
export interface EngineProgress {
  phase: ProgressPhase;
  message: string;
  fraction?: number;
}

export type OpenResult =
  | { status: 'ready'; storage: 'opfs'; migrated: boolean; sqlite: string }
  /** OPFS cannot be used here: SQLite runs in memory for search only. */
  | { status: 'ready'; storage: 'memory'; reason: string; sqlite: string }
  /** Another tab holds the database. */
  | { status: 'busy' }
  /** The data is in SQLite but SQLite cannot be opened: nothing older is shown instead. */
  | { status: 'failed'; reason: string };

export type ExportJob =
  | { format: 'docx' | 'pptx' | 'pdf'; markdown: string; meta: DocMeta }
  | { format: 'xlsx'; sheets: SheetDef[]; meta: DocMeta };

/** Every request the engine answers: arguments → result. */
export interface EngineMethods {
  open: { args: { waitMs: number; profile: string }; result: OpenResult };
/** Delete the database of an account that is not open. */
  dropProfile: { args: { profile: string }; result: null };
  close: { args: null; result: null };
  load: { args: null; result: unknown };
  /** Rewrite the file, so that nothing deleted can be read from it. */
  compact: { args: null; result: null };
  save: { args: { delta: WorkspaceDelta }; result: null };
  kvGet: { args: { key: string }; result: unknown };
  kvSet: { args: { key: string; value: unknown }; result: null };
  kvDelete: { args: { key: string }; result: null };
  search: { args: { query: string; refIds?: string[]; limit?: number }; result: SearchHit[] };
  jobsList: { args: null; result: QueuedJob[] };
  jobPut: { args: { job: QueuedJob }; result: null };
  jobDelete: { args: { id: string }; result: null };
  extract: { args: { file: File; baseUrl: string; nativeOcr: boolean; nativeFirst: boolean; expert?: 'hard' | 'all' }; result: Extracted };
  export: { args: { job: ExportJob }; result: Blob };
  backup: { args: { workspace: Workspace; version: string }; result: Blob };
  readBackup: { args: { file: Blob }; result: unknown };
}
export type EngineMethod = keyof EngineMethods;

export interface EngineRequest<M extends EngineMethod = EngineMethod> {
  id: number;
  method: M;
  args: EngineMethods[M]['args'];
}
/** The app no longer wants the answer to request `cancel`. */
export interface CancelRequest {
  cancel: number;
}
export type OcrBy = 'device' | 'ai';
/** The app's answer to an `ocr` question from the engine. */
export interface HostReply {
  hostId: number;
  text?: string;
  error?: string;
}
export type EngineReply =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }
  | { id: number; progress: EngineProgress }
  /** The engine asks the app to read an image: with the device's own OCR, or with AI. */
  | { hostId: number; ocr: Blob; by: OcrBy; /** What the device could read of it. */ said?: string };
