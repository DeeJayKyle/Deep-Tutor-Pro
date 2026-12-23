import type { Database } from '@sqlite.org/sqlite-wasm';
import { mergeWorkspaces } from '../merge';
import { MIGRATED_KEY } from '../idb';
import { normalizeWorkspace } from '../workspace';
import { kvGet, kvSet, loadStored, saveDelta } from './database';
import { diffWorkspace } from './diff';

/**
 * Copy everything from the old key-value store into SQLite, in one step that
 * either completes or changes nothing. Running it again is harmless: a
 * workspace already in SQLite is combined with the old copy, never replaced.
 */
export function migrateEntries(db: Database, entries: [string, unknown][]): boolean {
  let moved = false;
  db.transaction(() => {
    for (const [key, value] of entries) {
      if (key === MIGRATED_KEY || value === undefined || value === null) continue;
      if (key === 'workspace') {
        const old = normalizeWorkspace(value);
        const stored = loadStored(db);
        const next = stored ? mergeWorkspaces(normalizeWorkspace(stored), old) : old;
        saveDelta(db, diffWorkspace(null, next));
        const check = loadStored(db);
        for (const k of ['units', 'notes', 'references', 'papers', 'students', 'marks', 'bank', 'classes', 'programmes', 'chats'] as const)
          if ((check?.[k] as unknown[] | undefined)?.length !== next[k].length) throw new Error(`Moving ${k} to the new storage did not complete.`);
        moved = true;
      } else if (kvGet(db, key) === undefined) kvSet(db, key, value);
    }
  });
  return moved;
}
