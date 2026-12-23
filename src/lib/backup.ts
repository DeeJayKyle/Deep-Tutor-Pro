import type { Workspace } from './model';

// Backup files: the workspace as text plus its SHA-256 checksum, so a damaged
// file is refused instead of being restored.

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createBackup(workspace: Workspace, version: string): Promise<Blob> {
  const payload = JSON.stringify({ app: 'deep-tutor-pro', version, exportedAt: new Date().toISOString(), workspace });
  return new Blob([JSON.stringify({ checksum: await sha256(payload), payload })], { type: 'application/json' });
}

const NOT_A_BACKUP = 'This file is not a Deep Tutor Pro backup.';

/** The workspace inside a backup file; pass it through normalizeWorkspace. */
export async function readBackup(file: Blob): Promise<unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error(NOT_A_BACKUP);
  }
  const outer = (parsed ?? {}) as { checksum?: string; payload?: string };
  let inner = outer as { app?: string; workspace?: unknown };
  if (outer.payload && outer.checksum) {
    if ((await sha256(outer.payload)) !== outer.checksum) throw new Error('The backup file is damaged (checksum does not match). Nothing was changed.');
    inner = JSON.parse(outer.payload);
  }
  if (inner.app !== 'deep-tutor-pro' || !inner.workspace) throw new Error(NOT_A_BACKUP);
  return inner.workspace;
}
