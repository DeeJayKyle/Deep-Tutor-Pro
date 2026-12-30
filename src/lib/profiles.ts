import { useSyncExternalStore } from 'react';
import { isLock, type Lock } from './pin';

// Several people can use the app on one device, each with a workspace of their
// own: a database, keys and unfinished tasks. The list of names is kept in
// localStorage. This keeps work apart; an account can also have a PIN (lib/pin.ts).

export interface Profile {
  id: string;
  name: string;
  createdAt: string;
  /** Set when it opens with a PIN only (lib/pin.ts). */
  lock?: Lock;
  /** Made-up work to try the app with (lib/practice.ts); deleted when the tutor leaves it. */
  practice?: boolean;
}

/** The workspace that was there before there were accounts. */
export const FIRST = '';
const LIST = 'dtp-profiles';
const CURRENT = 'dtp-profile';
const VALID = /^[a-z0-9]{4,20}$/;

const read = (key: string): string => {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};

function load(): Profile[] {
  let saved: unknown;
  try {
    saved = JSON.parse(read(LIST) || '[]');
  } catch {
    saved = [];
  }
  const list = (Array.isArray(saved) ? saved : []).filter((p): p is Profile => !!p && typeof p.id === 'string' && typeof p.name === 'string' && (p.id === FIRST || VALID.test(p.id))).map((p) => ({ ...p, lock: isLock(p.lock) ? p.lock : undefined }));
  return list.some((p) => p.id === FIRST) ? list : [{ id: FIRST, name: '', createdAt: '' }, ...list];
}

let list = load();
const listeners = new Set<() => void>();
function save(next: Profile[]): void {
  // Not caught: an account that cannot be remembered must not be made.
  localStorage.setItem(LIST, JSON.stringify(next));
  list = next;
  listeners.forEach((l) => l());
}

export const profiles = (): Profile[] => list;
export const useProfiles = (): Profile[] =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    profiles,
    profiles,
  );

// Read once: the workspace that is open does not change until the app is loaded again.
const chosen = read(CURRENT);
const opened = list.some((p) => p.id === chosen) ? chosen : FIRST;
export const currentProfile = (): string => opened;
export const inPractice = (): boolean => !!list.find((p) => p.id === opened)?.practice;
export const isFirst = (): boolean => opened === FIRST;

/** A storage key of the open account; those of the first one are what they always were. */
export const ownKey = (key: string, id = opened): string => (id === FIRST ? key : `@${id}/${key}`);

export function addProfile(name: string, practice = false): Profile {
  const clean = name.trim().slice(0, 60);
  if (!clean) throw new Error('Give the account a name.');
  if (list.some((p) => p.name.toLowerCase() === clean.toLowerCase())) throw new Error(`There is already an account “${clean}”.`);
  const profile = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: clean, createdAt: new Date().toISOString(), ...(practice ? { practice } : {}) };
  save([...list, profile]);
  return profile;
}
export function renameProfile(id: string, name: string): void {
  const clean = name.trim().slice(0, 60);
  if (clean) save(list.map((p) => (p.id === id ? { ...p, name: clean } : p)));
}
export const setLock = (id: string, lock: Lock | undefined): void => save(list.map((p) => (p.id === id ? { ...p, lock } : p)));
/** Takes it off the list; its data is deleted by db.ts. */
export const forgetProfile = (id: string): void => save(list.filter((p) => p.id !== id || id === FIRST));

/** Which workspace opens at the next start. */
export const chooseProfile = (id: string): void => localStorage.setItem(CURRENT, id);
