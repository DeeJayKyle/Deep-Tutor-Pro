import { createBackup, passwordKey } from '../lib/backup';
import { idbDelete, idbGet, idbSet } from '../lib/idb';
import { currentProfile, FIRST, ownKey } from '../lib/profiles';
import { APP_VERSION } from '../lib/version';
import { now } from '../lib/workspace';
import { backupSaved } from './backups';
import { hasPin } from './lock';
import { store } from './store';

// On Windows a backup is saved by itself, once a day, into a folder the tutor
// chose (packaging/windows/backup.cjs). Of its password only a key is kept,
// which the browser does not let anything read back.

export interface AutoBackup {
  at: string;
  /** The workspace that was saved last, by the time of its last change. */
  of: string;
  lock?: { key: CryptoKey; salt: string };
  problem?: string;
}
type Bridge = (action: 'folder' | 'choose' | 'save', name?: string, text?: string) => Promise<string>;
const bridge = (): Bridge | undefined => (globalThis as { dtpDesktop?: { backup?: Bridge } }).dtpDesktop?.backup;
export const canAutoBackup = (): boolean => !!bridge();
const KEY = () => ownKey('auto-backup');

export const autoBackup = (): Promise<AutoBackup | undefined> => idbGet<AutoBackup>(KEY());
export const backupFolder = (): Promise<string> => bridge()?.('folder') ?? Promise.resolve('');

/** Switch it on: choose a folder, then save the first one. */
export async function startAutoBackup(password: string): Promise<string> {
  if (password && password.length < 8) throw new Error('Use a password of at least 8 characters.');
  if (!password && hasPin()) throw new Error('This account has a PIN, so its backups need a password: without one, anybody who finds the file can read them.');
  const folder = await bridge()!('choose');
  if (!folder) return '';
  await idbSet(KEY(), { at: '', of: '', ...(password ? { lock: await passwordKey(password) } : {}) } satisfies AutoBackup);
  await backupNow(true);
  return folder;
}
export const stopAutoBackup = (): Promise<void> => idbDelete(KEY());

/** Save one if a day has passed and something changed. */
export async function backupNow(always = false): Promise<void> {
  const save = bridge();
  const mine = save && (await autoBackup());
  if (!save || !mine) return;
  const ws = store.get();
  if (!always && (mine.of === ws.updatedAt || mine.at.slice(0, 10) === now().slice(0, 10))) return;
  if (hasPin() && !mine.lock) return void (await idbSet(KEY(), { ...mine, problem: 'A PIN was set since. Switch automatic backups on again, with a password.' }));
  try {
    const blob = await createBackup(ws, APP_VERSION, mine.lock);
    const account = currentProfile() === FIRST ? 'first' : currentProfile().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    await save('save', `deep-tutor-pro-auto-${account}-${now().slice(0, 10)}.json`, await blob.text());
    await idbSet(KEY(), { at: now(), of: ws.updatedAt, lock: mine.lock } satisfies AutoBackup);
    await backupSaved();
  } catch (err) {
    const problem = `The last automatic backup failed: ${(err as Error).message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')}`;
    await idbSet(KEY(), { ...mine, problem });
    if (always) throw new Error(problem);
  }
}

let started = false;
export function startAutoBackups(): void {
  if (started || !canAutoBackup()) return;
  started = true;
  const go = () => void backupNow().catch(() => undefined);
  setTimeout(go, 60_000);
  setInterval(go, 60 * 60_000);
}
