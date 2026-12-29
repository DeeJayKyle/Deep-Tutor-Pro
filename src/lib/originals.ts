import { ownKey } from './profiles';

// The files that library documents were made from, when the tutor chose to keep
// them: on this device only, never in a backup or the cloud. They are large, so
// they have a database of their own and the workspace never loads them.

const DB = 'deep-tutor-originals';
const STORE = 'files';
let opened: Promise<IDBDatabase> | null = null;
const db = (): Promise<IDBDatabase> =>
  (opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opened = null;
      reject(req.error);
    };
  }));

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await db()).transaction(STORE, mode);
  const req = fn(tx.objectStore(STORE));
  return new Promise<T>((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('The file could not be kept: the device may be out of space.'));
  });
}

export const keepOriginal = async (refId: string, file: Blob): Promise<void> => void (await run('readwrite', (s) => s.put(file, ownKey(refId))));
export const originalOf = (refId: string): Promise<Blob | undefined> => run('readonly', (s) => s.get(ownKey(refId)) as IDBRequest<Blob | undefined>);

const keysOf = async (profile?: string): Promise<string[]> => {
  const prefix = ownKey('', profile);
  return (await run('readonly', (s) => s.getAllKeys())).map(String).filter((k) => (prefix ? k.startsWith(prefix) : !k.startsWith('@')));
};
/** The documents of this account whose files are kept. */
export const originalIds = async (): Promise<string[]> => (await keysOf()).map((k) => k.slice(ownKey('').length));
/** Bytes used by the files of this account. */
export async function originalsSize(): Promise<number> {
  let total = 0;
  for (const k of await keysOf()) total += (await run('readonly', (s) => s.get(k) as IDBRequest<Blob | undefined>))?.size ?? 0;
  return total;
}
/** Delete the files of documents that are gone, or all of an account. */
export async function dropOriginals(keep: Set<string> = new Set(), profile?: string): Promise<void> {
  const wanted = new Set([...keep].map((id) => ownKey(id, profile)));
  for (const k of await keysOf(profile)) if (!wanted.has(k)) await run('readwrite', (s) => s.delete(k));
}
