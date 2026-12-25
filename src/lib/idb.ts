// The IndexedDB store used up to version 2.2, and still used where the browser
// cannot open SQLite files. Works in the page and in the engine worker.

const DB_NAME = 'deep-tutor-pro';
const STORE = 'kv';
/** Set once everything here has been moved into SQLite. */
export const MIGRATED_KEY = 'moved-to-sqlite';

let dbPromise: Promise<IDBDatabase> | null = null;

export function openIdb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Storage is blocked by another open copy of the app.'));
  });
  return dbPromise;
}

async function request<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openIdb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? req.error);
    tx.onabort = () => reject(tx.error ?? new Error('Saving was aborted (the device may be out of space).'));
  });
}

export const idbGet = <T>(key: string): Promise<T | undefined> => request('readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const idbSet = async (key: string, value: unknown): Promise<void> => void (await request('readwrite', (s) => s.put(value, key)));
export const idbDelete = (key: string): Promise<void> => request('readwrite', (s) => s.delete(key));

export const idbKeys = async (): Promise<string[]> => (await request('readonly', (s) => s.getAllKeys())).map(String);

export async function idbEntries(): Promise<[string, unknown][]> {
  return Promise.all((await idbKeys()).map(async (k): Promise<[string, unknown]> => [k, await idbGet(k)]));
}
