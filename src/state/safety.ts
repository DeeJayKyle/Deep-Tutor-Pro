import { dbDelete, dbGet, dbSet } from '../lib/db';
import type { Workspace } from '../lib/model';
import { sealWorkspace, unsealStored } from '../lib/vault';
import { normalizeWorkspace, now } from '../lib/workspace';

// The workspace as it was before a backup was restored, so that the restore
// can be taken back. One copy, on this device; encrypted like the workspace.

const KEY = 'before-restore';
export interface SafetyCopy {
  at: string;
  workspace: Workspace;
}

export const keepSafetyCopy = async (workspace: Workspace, at = now()): Promise<void> => dbSet(KEY, { at, workspace: await sealWorkspace(workspace) } satisfies SafetyCopy);
export const safetyCopyDate = async (): Promise<string> => (await dbGet<SafetyCopy>(KEY).catch(() => undefined))?.at ?? '';
export async function readSafetyCopy(): Promise<SafetyCopy | null> {
  const kept = await dbGet<SafetyCopy>(KEY);
  return kept ? { at: kept.at, workspace: normalizeWorkspace(await unsealStored(kept.workspace)) } : null;
}
export const dropSafetyCopy = (): Promise<void> => dbDelete(KEY);
