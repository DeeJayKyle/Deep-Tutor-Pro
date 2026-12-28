/// <reference lib="webworker" />
import type { Database, SAHPoolUtil, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { CancelRequest, EngineMethod, EngineMethods, EngineProgress, EngineReply, EngineRequest, HostReply, OcrBy, OpenResult } from '../lib/engine/protocol';
import { deleteJob, kvDelete, kvGet, kvSet, listJobs, loadStored, prepareDatabase, putJob, saveDelta, searchChunks } from '../lib/engine/database';
import { migrateEntries } from '../lib/engine/migrate';
import { ownKey } from '../lib/profiles';
import { idbDelete, idbEntries, idbGet, idbSet, MIGRATED_KEY } from '../lib/idb';

// Everything slow happens here, off the main thread: the SQLite database, PDF
// reading, OCR, building Word/PowerPoint/Excel/PDF files, and checksums.

const scope = self as unknown as DedicatedWorkerGlobalScope;
const LOCK = 'dtp-engine';

type Report = (p: EngineProgress) => void;
type Handlers = { [M in EngineMethod]: (args: EngineMethods[M]['args'], report: Report, signal: AbortSignal) => Promise<EngineMethods[M]['result']> | EngineMethods[M]['result'] };

let db: Database | null = null;
let pool: SAHPoolUtil | null = null;
let releaseLock: (() => void) | null = null;

const database = (): Database => {
  if (!db) throw new Error('The storage engine is not open.');
  return db;
};
const text = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Only one tab may use the database file; wait briefly for a reload to let go of it. */
async function takeLock(waitMs: number): Promise<boolean> {
  if (!scope.navigator.locks || releaseLock) return true;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), waitMs);
  return new Promise<boolean>((resolve) => {
    scope.navigator.locks
      .request(LOCK, { signal: ctrl.signal }, () => {
        clearTimeout(timer);
        resolve(true);
        return new Promise<void>((release) => (releaseLock = release));
      })
      .catch(() => resolve(false));
  });
}

async function openSqlite(): Promise<Sqlite3Static> {
  const { default: init } = await import('@sqlite.org/sqlite-wasm');
  return init();
}

async function open(waitMs: number, profile: string, report: Report): Promise<OpenResult> {
  if (db) return { status: 'ready', storage: pool ? 'opfs' : 'memory', migrated: false, reason: '', sqlite: '' } as OpenResult;
  report({ phase: 'open', message: 'Opening your workspace…' });
  let sqlite3: Sqlite3Static;
  const alreadyMoved = async () => Boolean(await idbGet<string>(ownKey(MIGRATED_KEY, profile)).catch(() => undefined));
  try {
    sqlite3 = await openSqlite();
  } catch (err) {
    if (await alreadyMoved()) return { status: 'failed', reason: text(err) };
    throw err;
  }
  const sqlite = sqlite3.version.libVersion;
  let reason = '';
  if (!(await takeLock(waitMs))) return { status: 'busy' };
  try {
    pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'dtp', directory: '/.deep-tutor-pro', initialCapacity: 6 });
    // Room for this database and its journal, next to those of other accounts.
    await pool.reserveMinimumCapacity(pool.getFileCount() + 4);
    db = new pool.OpfsSAHPoolDb(fileOf(profile));
    db.exec('PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = FULL; PRAGMA cache_size = -32000; PRAGMA temp_store = MEMORY; PRAGMA secure_delete = ON;');
    prepareDatabase(db);
    const migrated = await migrate(database(), profile, report);
    return { status: 'ready', storage: 'opfs', migrated, sqlite };
  } catch (err) {
    reason = text(err);
    db?.close();
    db = null;
    pool = null;
    releaseLock?.();
    releaseLock = null;
    // The newest data is in SQLite: never show the older copy as if it were current.
    if (await alreadyMoved()) return { status: 'failed', reason };
  }
  db = new sqlite3.oo1.DB(':memory:');
  prepareDatabase(db);
  return { status: 'ready', storage: 'memory', reason, sqlite };
}

/** Each account of this device has a file of its own; the first has the name used before there were accounts. */
function fileOf(profile: string): string {
  if (profile && !/^[a-z0-9]{4,20}$/.test(profile)) throw new Error('Unknown account.');
  return profile ? `/workspace-${profile}.sqlite3` : '/workspace.sqlite3';
}

/** One-time move of everything saved in IndexedDB (by earlier versions, or without SQLite) into SQLite. */
async function migrate(target: Database, profile: string, report: Report): Promise<boolean> {
  const movedKey = ownKey(MIGRATED_KEY, profile);
  if (await idbGet<string>(movedKey)) return false;
  // The entries of other accounts are theirs.
  const prefix = ownKey('', profile);
  const entries = (await idbEntries()).filter(([k]) => (profile ? k.startsWith(prefix) : !k.startsWith('@'))).map(([k, v]): [string, unknown] => [k.slice(prefix.length), v]);
  if (entries.length) report({ phase: 'migrate', message: 'Moving your work to the new storage…' });
  const moved = migrateEntries(target, entries);
  await idbSet(movedKey, new Date().toISOString());
  // The workspace copy stays as a safety net; the sign-in token must not.
  await idbDelete('session');
  return moved;
}

// ------------------------------------------------------------------- tasks --

let hostCalls = 0;
const waiting = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();
/** Read an image with the device's own OCR or with AI, which only the page can reach. */
const hostOcr = (by: OcrBy) => (image: Blob, said?: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hostId = ++hostCalls;
    waiting.set(hostId, { resolve, reject });
    scope.postMessage({ hostId, ocr: image, by, said } satisfies EngineReply);
  });

const handlers: Handlers = {
  open: ({ waitMs, profile }, report) => open(waitMs, profile, report),
  dropProfile: ({ profile }) => {
    if (!profile) throw new Error('The first account cannot be deleted.');
    for (const file of [fileOf(profile), `${fileOf(profile)}-journal`]) if (pool?.getFileNames().includes(file)) pool.unlink(file);
    return null;
  },
  close: () => {
    db?.close();
    db = null;
    pool?.pauseVfs();
    pool = null;
    releaseLock?.();
    releaseLock = null;
    return null;
  },
  load: () => loadStored(database()) ?? null,
  compact: () => (database().exec('VACUUM'), null),
  save: ({ delta }) => (saveDelta(database(), delta), null),
  kvGet: ({ key }) => kvGet(database(), key),
  kvSet: ({ key, value }) => (kvSet(database(), key, value), null),
  kvDelete: ({ key }) => (kvDelete(database(), key), null),
  search: ({ query, refIds, limit }) => searchChunks(database(), query, refIds, limit),
  jobsList: () => listJobs(database()),
  jobPut: ({ job }) => (putJob(database(), job), null),
  jobDelete: ({ id }) => (deleteJob(database(), id), null),
  extract: async ({ file, baseUrl, nativeOcr, nativeFirst, expert }, report, signal) => {
    const { extractFile, setExtractEnvironment } = await import('../lib/extract');
    setExtractEnvironment({ baseUrl, nativeOcr: nativeOcr ? hostOcr('device') : undefined, nativeFirst, expert: expert && { read: hostOcr('ai'), pages: expert } });
    return extractFile(file, (message, fraction) => report({ phase: /recognis|Reading text/i.test(message) ? 'ocr' : 'read', message, fraction }), signal);
  },
  export: async ({ job }, report) => {
    report({ phase: 'export', message: `Building the ${job.format.toUpperCase()} file…` });
    const f = await import('../lib/exportFormats');
    if (job.format === 'xlsx') return f.exportXlsx(job.sheets, job.meta);
    return { docx: f.exportDocx, pptx: f.exportPptx, pdf: f.exportPdf }[job.format](job.markdown, job.meta);
  },
  backup: async ({ workspace, version }, report) => {
    report({ phase: 'checksum', message: 'Preparing the backup…' });
    return (await import('../lib/backup')).createBackup(workspace, version);
  },
  readBackup: async ({ file }, report) => {
    report({ phase: 'checksum', message: 'Checking the backup…' });
    return (await import('../lib/backup')).readBackup(file);
  },
};

const stops = new Map<number, AbortController>();

async function answer<M extends EngineMethod>({ id, method, args }: EngineRequest<M>): Promise<void> {
  const stop = new AbortController();
  stops.set(id, stop);
  try {
    const result = await handlers[method](args, (progress) => scope.postMessage({ id, progress } satisfies EngineReply), stop.signal);
    scope.postMessage({ id, ok: true, result } satisfies EngineReply);
  } catch (err) {
    scope.postMessage({ id, ok: false, error: text(err) } satisfies EngineReply);
  } finally {
    stops.delete(id);
  }
}

scope.onmessage = (e: MessageEvent<EngineRequest | HostReply | CancelRequest>) => {
  const msg = e.data;
  if ('cancel' in msg) return stops.get(msg.cancel)?.abort();
  if ('hostId' in msg) {
    const w = waiting.get(msg.hostId);
    waiting.delete(msg.hostId);
    if (msg.error !== undefined) w?.reject(new Error(msg.error));
    else w?.resolve(msg.text ?? '');
    return;
  }
  void answer(msg);
};
