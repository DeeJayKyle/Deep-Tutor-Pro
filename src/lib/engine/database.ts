import type { Database, SqlValue } from '@sqlite.org/sqlite-wasm';
import type { Collection, MarkEntry, Reference } from '../model';
import { COLLECTIONS } from '../model';
import { fromScaled, toScaled } from '../grading';
import { isSealed } from '../vault';
import { chunkText, ftsTerms } from './text';
import type { QueuedJob, QueuedJobStatus, SearchHit, WorkspaceDelta } from './protocol';

// The SQL behind the app's storage. Works on any open SQLite database, so the
// same code runs in the browser engine and in the tests.

export const DB_VERSION = 2;

const DDL = `
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE records (collection TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (collection, id)) WITHOUT ROWID;
CREATE TABLE item_order (collection TEXT PRIMARY KEY, ids TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE marks (
  id TEXT PRIMARY KEY, student_id TEXT NOT NULL, unit_id TEXT NOT NULL, component_id TEXT NOT NULL,
  score_x100 INTEGER CHECK (score_x100 IS NULL OR typeof(score_x100) = 'integer'),
  paper_id TEXT, remark TEXT NOT NULL, updated_at TEXT NOT NULL, edits TEXT, more TEXT
) WITHOUT ROWID;
CREATE INDEX marks_by_unit ON marks (unit_id, student_id);
CREATE TABLE ref_index (ref_id TEXT PRIMARY KEY, signature TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE chunks (id INTEGER PRIMARY KEY, ref_id TEXT NOT NULL, place TEXT NOT NULL, text TEXT NOT NULL);
CREATE INDEX chunks_by_ref ON chunks (ref_id);
CREATE VIRTUAL TABLE chunks_fts USING fts5(text, content='chunks', content_rowid='id', tokenize="porter unicode61 remove_diacritics 2");
CREATE TRIGGER chunks_added AFTER INSERT ON chunks BEGIN INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER chunks_removed AFTER DELETE ON chunks BEGIN INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
CREATE TABLE job_queue (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL, link TEXT, payload TEXT NOT NULL,
  pending TEXT NOT NULL, items TEXT NOT NULL, status TEXT NOT NULL, errors TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) WITHOUT ROWID;
`;

/** Create the tables on first use. Refuses a database written by a newer app. */
export function prepareDatabase(db: Database): void {
  const version = Number(db.selectValue('PRAGMA user_version') ?? 0);
  if (version > DB_VERSION) throw new Error('This data was saved by a newer version of Deep Tutor Pro. Update the app to open it.');
  if (version === DB_VERSION) return;
  db.transaction(() => {
    if (!version) db.exec(DDL);
    // 2: resits, absence, year and history of a mark.
    else if (version < 2) db.exec('ALTER TABLE marks ADD COLUMN more TEXT');
    db.exec(`PRAGMA user_version = ${DB_VERSION}`);
  });
}

type Row = Record<string, SqlValue>;
const all = (db: Database, sql: string, bind: SqlValue[] = []): Row[] => db.exec({ sql, bind: bind.length ? bind : undefined, rowMode: 'object', returnValue: 'resultRows' }) as Row[];
const run = (db: Database, sql: string, bind: SqlValue[]): void => void db.exec({ sql, bind });

/** Run one statement for many rows without re-preparing it. */
function each<T>(db: Database, sql: string, rows: T[], bind: (row: T) => SqlValue[]): void {
  if (!rows.length) return;
  const stmt = db.prepare(sql);
  try {
    for (const row of rows) stmt.bind(bind(row)).stepReset();
  } finally {
    stmt.finalize();
  }
}

// ---------------------------------------------------------------- key/value --

export function kvGet(db: Database, key: string): unknown {
  const v = db.selectValue('SELECT value FROM kv WHERE key = ?', key);
  return typeof v === 'string' ? JSON.parse(v) : undefined;
}
export function kvSet(db: Database, key: string, value: unknown): void {
  if (value === undefined) return kvDelete(db, key);
  run(db, 'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]);
}
export const kvDelete = (db: Database, key: string): void => run(db, 'DELETE FROM kv WHERE key = ?', [key]);

// ---------------------------------------------------------------- workspace --

/** Quick fingerprint of a document's text, to index it again only when it changed. */
function signature(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(h >>> 0).toString(36)}`;
}

function indexReference(db: Database, ref: Pick<Reference, 'id' | 'text'>): void {
  const sig = signature(ref.text);
  if (db.selectValue('SELECT signature FROM ref_index WHERE ref_id = ?', ref.id) === sig) return;
  run(db, 'DELETE FROM chunks WHERE ref_id = ?', [ref.id]);
  each(db, 'INSERT INTO chunks (ref_id, place, text) VALUES (?, ?, ?)', chunkText(ref.text), (c) => [ref.id, c.place, c.text]);
  run(db, 'INSERT INTO ref_index (ref_id, signature) VALUES (?, ?) ON CONFLICT (ref_id) DO UPDATE SET signature = excluded.signature', [ref.id, sig]);
}

function unindexReference(db: Database, id: string): void {
  run(db, 'DELETE FROM chunks WHERE ref_id = ?', [id]);
  run(db, 'DELETE FROM ref_index WHERE ref_id = ?', [id]);
}

/** The rarer fields of a mark. */
function more({ special, attempt, year, history, items, steps, levels }: MarkEntry): string | null {
  return special || attempt || year || history || items || steps || levels ? JSON.stringify({ special, attempt, year, history, items, steps, levels }) : null;
}

/** Save changes as one unit: either everything is stored or nothing is. */
export function saveDelta(db: Database, delta: WorkspaceDelta): void {
  db.savepoint(() => {
    if (delta.full) {
      db.exec('DELETE FROM records; DELETE FROM marks; DELETE FROM item_order;');
      const keep = new Set((delta.upserts.references ?? []).map((r) => r.id));
      for (const row of all(db, 'SELECT ref_id FROM ref_index')) if (!keep.has(String(row.ref_id))) unindexReference(db, String(row.ref_id));
    }
    for (const key of COLLECTIONS) {
      const gone = delta.removes[key] ?? [];
      const items = delta.upserts[key] ?? [];
      if (key === 'marks') {
        // Encrypted marks cannot be told apart in columns: they are kept as records.
        const [sealed, open] = [items.filter(isSealed), items.filter((m) => !isSealed(m))];
        const both = [...gone, ...items.map((m) => m.id)];
        each(db, 'DELETE FROM marks WHERE id = ?', both, (id) => [id]);
        each(db, 'DELETE FROM records WHERE collection = ? AND id = ?', both, (id) => [key, id]);
        each(db, 'INSERT OR REPLACE INTO records (collection, id, json) VALUES (?, ?, ?)', sealed, (x) => [key, x.id, JSON.stringify(x)]);
        each(
          db,
          `INSERT OR REPLACE INTO marks (id, student_id, unit_id, component_id, score_x100, paper_id, remark, updated_at, edits, more) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          open as MarkEntry[],
          (m) => [m.id, m.studentId, m.unitId, m.componentId, m.score === null ? null : toScaled(m.score), m.paperId ?? null, m.remark, m.updatedAt, m.edits ? JSON.stringify(m.edits) : null, more(m)],
        );
      } else {
        each(db, 'DELETE FROM records WHERE collection = ? AND id = ?', gone, (id) => [key, id]);
        each(db, 'INSERT OR REPLACE INTO records (collection, id, json) VALUES (?, ?, ?)', items, (x) => [key, x.id, JSON.stringify(x)]);
      }
      if (key === 'references') {
        gone.forEach((id) => unindexReference(db, id));
        (items as Reference[]).forEach((r) => indexReference(db, r));
      }
      const order = delta.order[key];
      if (order) run(db, 'INSERT OR REPLACE INTO item_order (collection, ids) VALUES (?, ?)', [key, JSON.stringify(order)]);
    }
    if (delta.settings) kvSet(db, 'ws:settings', delta.settings);
    if (delta.deleted) kvSet(db, 'ws:deleted', delta.deleted);
    kvSet(db, 'ws:meta', { schema: delta.schema, updatedAt: delta.updatedAt });
  });
}

/** When the stored workspace was last changed; undefined before the first save. */
export const savedAt = (db: Database): string | undefined => (kvGet(db, 'ws:meta') as { updatedAt?: string } | undefined)?.updatedAt;

/** The stored workspace, or undefined when nothing was ever saved. Pass it through normalizeWorkspace. */
export function loadStored(db: Database): Record<string, unknown> | undefined {
  const meta = kvGet(db, 'ws:meta') as { schema: number; updatedAt: string } | undefined;
  if (!meta) return undefined;
  const items = new Map<Collection, Map<string, unknown>>(COLLECTIONS.map((k) => [k, new Map()]));
  for (const r of all(db, 'SELECT collection, id, json FROM records')) items.get(r.collection as Collection)?.set(String(r.id), JSON.parse(String(r.json)));
  for (const m of all(db, 'SELECT * FROM marks')) {
    const entry: MarkEntry = {
      id: String(m.id),
      studentId: String(m.student_id),
      unitId: String(m.unit_id),
      componentId: String(m.component_id),
      score: m.score_x100 === null ? null : fromScaled(Number(m.score_x100)),
      ...(m.paper_id === null ? {} : { paperId: String(m.paper_id) }),
      remark: String(m.remark),
      updatedAt: String(m.updated_at),
      ...(typeof m.more === 'string' ? (JSON.parse(m.more) as Partial<MarkEntry>) : {}),
      ...(m.edits === null ? {} : { edits: JSON.parse(String(m.edits)) }),
    };
    items.get('marks')!.set(entry.id, entry);
  }
  const orders = new Map(all(db, 'SELECT collection, ids FROM item_order').map((o) => [String(o.collection), JSON.parse(String(o.ids)) as string[]]));
  const out: Record<string, unknown> = { schema: meta.schema, updatedAt: meta.updatedAt, settings: kvGet(db, 'ws:settings'), deleted: kvGet(db, 'ws:deleted') };
  for (const [key, byId] of items) {
    const list: unknown[] = [];
    for (const id of orders.get(key) ?? []) {
      if (!byId.has(id)) continue;
      list.push(byId.get(id));
      byId.delete(id);
    }
    out[key] = [...list, ...byId.values()]; // anything missing from the order is kept, at the end
  }
  return out;
}

// ------------------------------------------------------------------- search --

/** Words found in more passages than this say little about any one of them. */
const COMMON = 2000;

/** Full-text search over every library document, best matches first. */
export function searchChunks(db: Database, query: string, refIds?: string[], limit = 20): SearchHit[] {
  const terms = ftsTerms(query);
  if (!terms.length || (refIds && !refIds.length)) return [];
  const only = refIds ? ` AND rowid IN (SELECT id FROM chunks WHERE ref_id IN (${refIds.map(() => '?').join(',')}))` : '';
  const hits = new Map<number, SearchHit>();
  const look = (match: string) => {
    // Ranking inside the index first, so passages are only read for the best few.
    const rows = all(
      db,
      `SELECT c.id, c.ref_id, c.place, c.text, m.snippet, m.score
       FROM (SELECT rowid AS id, rank AS score, snippet(chunks_fts, 0, char(2), char(3), '…', 28) AS snippet
             FROM chunks_fts WHERE chunks_fts MATCH ?${only} ORDER BY rank LIMIT ?) m
       JOIN chunks c ON c.id = m.id ORDER BY m.score`,
      [match, ...(refIds ?? []), limit],
    );
    for (const r of rows) {
      if (hits.size >= limit) break;
      if (!hits.has(Number(r.id))) hits.set(Number(r.id), { refId: String(r.ref_id), place: String(r.place), text: String(r.text), snippet: String(r.snippet), score: -Number(r.score) });
    }
  };
  // Passages holding every word first; any of the words only when few do.
  look(terms.join(' AND '));
  if (terms.length > 1 && hits.size < Math.min(limit, 5)) {
    const rare = terms.filter((t) => Number(db.selectValue('SELECT count(*) FROM (SELECT 1 FROM chunks_fts WHERE chunks_fts MATCH ? LIMIT ?)', [t, COMMON])) < COMMON);
    look((rare.length ? rare : terms).join(' OR '));
  }
  return [...hits.values()];
}

// ---------------------------------------------------------------- job queue --

export function listJobs(db: Database): QueuedJob[] {
  return all(db, 'SELECT * FROM job_queue ORDER BY created_at').map((r) => ({
    id: String(r.id),
    kind: String(r.kind),
    label: String(r.label),
    ...(r.link === null ? {} : { link: String(r.link) }),
    payload: JSON.parse(String(r.payload)),
    pending: JSON.parse(String(r.pending)),
    items: JSON.parse(String(r.items)),
    status: String(r.status) as QueuedJobStatus,
    errors: JSON.parse(String(r.errors)),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
}
export function putJob(db: Database, j: QueuedJob): void {
  run(db, 'INSERT OR REPLACE INTO job_queue (id, kind, label, link, payload, pending, items, status, errors, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    j.id, j.kind, j.label, j.link ?? null, JSON.stringify(j.payload ?? null), JSON.stringify(j.pending), JSON.stringify(j.items), j.status, JSON.stringify(j.errors), j.createdAt, j.updatedAt,
  ]);
}
export const deleteJob = (db: Database, id: string): void => run(db, 'DELETE FROM job_queue WHERE id = ?', [id]);
