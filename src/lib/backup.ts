import type { Workspace } from './model';
import { keyFrom, openJson, random, sealJson, toBase64 } from './vault';

// Backup files: the workspace as text plus its SHA-256 checksum, so a damaged
// file is refused instead of being restored.

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A key made from the password; the password itself cannot be read back from it. */
export async function passwordKey(password: string): Promise<{ key: CryptoKey; salt: string }> {
  const salt = toBase64(random(16));
  return { key: await keyFrom(password, salt), salt };
}

export async function createBackup(workspace: Workspace, version: string, password: string | { key: CryptoKey; salt: string } = ''): Promise<Blob> {
  const payload = JSON.stringify({ app: 'deep-tutor-pro', version, exportedAt: new Date().toISOString(), workspace });
  if (password) {
    const { key, salt } = typeof password === 'string' ? await passwordKey(password) : password;
    return new Blob([JSON.stringify({ app: 'deep-tutor-pro', encrypted: 1, salt, data: await sealJson(key, payload) })], { type: 'application/json' });
  }
  return new Blob([JSON.stringify({ checksum: await sha256(payload), payload })], { type: 'application/json' });
}

export const NEEDS_PASSWORD = 'This backup has a password.';
const NOT_A_BACKUP = 'This file is not a Deep Tutor Pro backup.';

/** The workspace inside a backup file; pass it through normalizeWorkspace. */
export async function readBackup(file: Blob, password = ''): Promise<unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error(NOT_A_BACKUP);
  }
  const outer = (parsed ?? {}) as { checksum?: string; payload?: string };
  let inner = outer as { app?: string; workspace?: unknown };
  const sealed = outer as { encrypted?: number; salt?: string; data?: string };
  if (sealed.encrypted && sealed.salt && sealed.data) {
    if (!password) throw new Error(NEEDS_PASSWORD);
    let payload: unknown;
    try {
      payload = await openJson(await keyFrom(password, sealed.salt), sealed.data);
    } catch {
      throw new Error('This is not the password of the backup, or the file is damaged. Nothing was changed.');
    }
    inner = JSON.parse(String(payload));
  }
  if (outer.payload && outer.checksum) {
    if ((await sha256(outer.payload)) !== outer.checksum) throw new Error('The backup file is damaged (checksum does not match). Nothing was changed.');
    inner = JSON.parse(outer.payload);
  }
  if (inner.app !== 'deep-tutor-pro' || !inner.workspace) throw new Error(NOT_A_BACKUP);
  return inner.workspace;
}
