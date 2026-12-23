import { dbDelete, dbGet, dbSet } from '../db';

// The Gemini key. Release builds carry a built-in one (repository secret
// GEMINI_API_KEY, see .github/workflows/release.yml), so AI works from the
// first start. A tutor may use their own instead: it is kept on this device
// only, never in the workspace or in backups.

const BUILT_IN = ((import.meta.env.VITE_GEMINI_API_KEY as string | undefined) ?? '').trim();
const STORED = 'gemini-key';

let own = '';
const listeners = new Set<() => void>();

export const aiKey = () => own || BUILT_IN;
export type KeySource = 'own' | 'built-in' | 'none';
export const keySource = (): KeySource => (own ? 'own' : BUILT_IN ? 'built-in' : 'none');
export const onKey = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export async function loadKey(): Promise<void> {
  own = (await dbGet<string>(STORED)) ?? '';
  listeners.forEach((l) => l());
}

/** Use this key from now on; an empty one goes back to the built-in key. */
export async function setOwnKey(key: string): Promise<void> {
  own = key.trim();
  await (own ? dbSet(STORED, own) : dbDelete(STORED));
  listeners.forEach((l) => l());
}
