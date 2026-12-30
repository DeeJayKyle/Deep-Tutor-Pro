import { useSyncExternalStore } from 'react';

// Choices that belong to this device, not to the tutor's workspace: they are
// kept in localStorage and never synced or put in backups.

export interface DevicePrefs {
  density: 'comfortable' | 'compact';
  treeOpen: boolean | null; // null = decide by screen width
  inspectorOpen: boolean | null;
  /** What AI does for programmes without being asked (state/steward.ts). */
  autoAi: 'full' | 'all' | 'outlines' | 'off';
  /** The tutor has said what AI may do by itself; until then it only completes outlines. */
  autoAsked: boolean;
  /** Semesters (keys of termsOf) that notes, questions and papers are drafted for by themselves; empty = all. */
  autoTerms: string[];
  /** With an own key: pieces AI writes by itself in a day; 0 = no limit. */
  ownDaily: number;
  /** Keep the files that library documents were made from (lib/originals.ts). */
  keepFiles: boolean;
  /** The first steps on Home were finished or put away. */
  guideClosed: boolean;
  /** Library documents that suit a task but are not linked to its unit: used by themselves, or after asking. */
  matchLibrary: 'auto' | 'ask';
  /** Where notes are kept up to date from (state/freshness.ts). */
  freshNotes: 'web' | 'library' | 'off';
  /** Days after which a backup is asked for; 0 = never. */
  backupDays: 0 | 7 | 30;
  /** Size of the text in teach mode, from small to large. */
  teachSize: number;
  /** Minutes before a lesson to be reminded of it; 0 = never (state/reminders.ts). */
  remindBefore: number;
  /** Percent of the normal size of all text. */
  textSize: 100 | 112 | 125 | 140;
  /** New versions are fetched and used without being asked for (state/updates.ts). */
  autoUpdate: boolean;
}
export type TextSize = DevicePrefs['textSize'];
export const TEXT_SIZES = { 100: 'Normal', 112: 'Large', 125: 'Larger', 140: 'Largest' } as const;

/** Notes and questions are written without being asked. */
export const writesAlone = (mode: DevicePrefs['autoAi']): boolean => mode === 'all' || mode === 'full';

const DEFAULTS: DevicePrefs = { density: 'comfortable', treeOpen: null, inspectorOpen: null, autoAi: 'outlines', autoAsked: false, autoTerms: [], ownDaily: 100, keepFiles: false, guideClosed: false, matchLibrary: 'auto', freshNotes: 'web', backupDays: 7, teachSize: 2, remindBefore: 0, textSize: 100, autoUpdate: true };
const KEY = 'dtp-device-prefs';
const ID_KEY = 'dtp-device-id';

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows may refuse: the choice lasts until the app is closed.
  }
};

function load(): DevicePrefs {
  try {
    const raw = JSON.parse(read(KEY) ?? '{}') as Partial<DevicePrefs>;
    return {
      density: raw.density === 'compact' ? 'compact' : 'comfortable',
      treeOpen: typeof raw.treeOpen === 'boolean' ? raw.treeOpen : null,
      inspectorOpen: typeof raw.inspectorOpen === 'boolean' ? raw.inspectorOpen : null,
      // Chosen before there was a question about it: that choice stays.
      autoAi: raw.autoAi === 'off' || raw.autoAi === 'all' || raw.autoAi === 'full' ? raw.autoAi : 'outlines',
      autoAsked: typeof raw.autoAsked === 'boolean' ? raw.autoAsked : raw.autoAi !== undefined,
      autoTerms: Array.isArray(raw.autoTerms) ? raw.autoTerms.filter((t) => typeof t === 'string') : [],
      ownDaily: typeof raw.ownDaily === 'number' && raw.ownDaily >= 0 ? Math.round(raw.ownDaily) : 100,
      keepFiles: raw.keepFiles === true,
      guideClosed: raw.guideClosed === true,
      matchLibrary: raw.matchLibrary === 'ask' ? 'ask' : 'auto',
      freshNotes: raw.freshNotes === 'off' || raw.freshNotes === 'library' ? raw.freshNotes : 'web',
      backupDays: raw.backupDays === 0 || raw.backupDays === 30 ? raw.backupDays : 7,
      teachSize: typeof raw.teachSize === 'number' && raw.teachSize >= 0 && raw.teachSize < 6 ? Math.round(raw.teachSize) : 2,
      remindBefore: [10, 15, 30, 60].includes(raw.remindBefore as number) ? raw.remindBefore! : 0,
      textSize: raw.textSize && raw.textSize in TEXT_SIZES ? raw.textSize : 100,
      autoUpdate: raw.autoUpdate !== false,
    };
  } catch {
    return DEFAULTS;
  }
}

let prefs = load();
const listeners = new Set<() => void>();

export const getPrefs = () => prefs;
export function setPrefs(changes: Partial<DevicePrefs>): void {
  prefs = { ...prefs, ...changes };
  write(KEY, JSON.stringify(prefs));
  listeners.forEach((l) => l());
}
export const onPrefs = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const usePrefs = () => useSyncExternalStore(onPrefs, getPrefs, getPrefs);

let id = '';
/** A random name for this device, used only to tell simultaneous edits apart. */
export function deviceId(): string {
  if (!id) {
    id = read(ID_KEY) || Math.random().toString(36).slice(2, 10);
    write(ID_KEY, id);
  }
  return id;
}
