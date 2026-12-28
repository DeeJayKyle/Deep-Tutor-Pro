import { cloudAvailable, cloudSession, onCloudSession } from '../cloud';
import { dbDelete, dbGet, dbSet } from '../db';

// The Gemini key. Release builds carry a built-in one (repository secret
// GEMINI_API_KEY, see .github/workflows/release.yml), so AI works from the
// first start. A tutor may use their own instead: it is kept on this device
// only, never in the workspace or in backups.

const BUILT_IN = ((import.meta.env.VITE_GEMINI_API_KEY as string | undefined) ?? '').trim();
// Instead of building the key in, the owner can keep it in the cloud project
// (supabase/functions/gemini): then AI works for people who are signed in.
export const AI_BY_CLOUD = !BUILT_IN && import.meta.env.VITE_AI_BY_CLOUD === '1' && cloudAvailable();
const STORED = 'gemini-key';
// Reading shared Google Drive folders needs a key with the Drive API enabled:
// the optional repository secret GOOGLE_DRIVE_API_KEY, or the tutor's own.
const DRIVE_BUILT_IN = ((import.meta.env.VITE_GOOGLE_DRIVE_API_KEY as string | undefined) ?? '').trim();
const DRIVE_STORED = 'drive-key';

let own = '';
let ownDrive = '';
const listeners = new Set<() => void>();

/** Whether requests go through the cloud project now. */
export const viaCloud = () => AI_BY_CLOUD && !own && !!cloudSession();
/** The key requests are made with; 'cloud' when the cloud project adds it. */
export const aiKey = () => own || BUILT_IN || (viaCloud() ? 'cloud' : '');
/** The Gemini key is the last resort: it works when its Google project also has the Drive API enabled. */
export const driveKey = () => ownDrive || DRIVE_BUILT_IN || own || BUILT_IN;
export type KeySource = 'own' | 'built-in' | 'none';
export const keySource = (): KeySource => (own ? 'own' : aiKey() ? 'built-in' : 'none');
export const onKey = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

if (AI_BY_CLOUD) onCloudSession(() => listeners.forEach((l) => l()));

export async function loadKey(): Promise<void> {
  own = (await dbGet<string>(STORED)) ?? '';
  ownDrive = (await dbGet<string>(DRIVE_STORED)) ?? '';
  listeners.forEach((l) => l());
}

/** Use this key from now on; an empty one goes back to the built-in key. */
export async function setOwnKey(key: string): Promise<void> {
  own = key.trim();
  await (own ? dbSet(STORED, own) : dbDelete(STORED));
  listeners.forEach((l) => l());
}

export async function setDriveKey(key: string): Promise<void> {
  ownDrive = key.trim();
  await (ownDrive ? dbSet(DRIVE_STORED, ownDrive) : dbDelete(DRIVE_STORED));
}
