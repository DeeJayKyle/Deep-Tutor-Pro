import type { Workspace } from './model';
import { dbDelete, dbGet } from './db';
import { ApiError, send } from './net';
import { normalizeWorkspace } from './workspace';

// Up to version 2.3 tutors could sign in to a DeepTutor server that kept a copy
// of their workspace. Accounts are gone; this fetches that copy one last time,
// so nothing that only exists there is lost. It never changes the server's copy.

export const OLD_SERVER = 'https://tutor-companion.djrileykyle.workers.dev';

export interface OldAccount {
  server: string;
  token: string;
  username: string;
}

let account: OldAccount | null = null;
const listeners = new Set<() => void>();
/** The account this device was signed in to before the update, until its copy is brought over. */
export const oldAccount = () => account;
export const onOldAccount = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export async function loadOldAccount(): Promise<void> {
  account = (await dbGet<OldAccount | null>('session')) ?? null;
  listeners.forEach((l) => l());
}
export async function forgetOldAccount(): Promise<void> {
  account = null;
  await dbDelete('session');
  listeners.forEach((l) => l());
}

/** The server's copy, or null when it holds none. Without a password the old sign-in is tried. */
export async function fetchOldCopy(server: string, username: string, password: string): Promise<Workspace | null> {
  const base = `${server.trim().replace(/\/+$/, '') || OLD_SERVER}/api/tutorpro`;
  let token = account?.token ?? '';
  if (password) {
    const res = await send(`${base}/auth/login`, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: username.trim(), password }), timeout: 90_000 });
    if (res.status === 401) throw new ApiError('Incorrect username or password.', 401);
    if (!res.ok) throw new ApiError(`The server answered with an error (${res.status}). It may still be waking up; try again in a minute.`, res.status);
    token = (res.json as { token?: string } | null)?.token ?? '';
  }
  const res = await send(`${base}/sync`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, timeout: 180_000 });
  if (res.status === 401) throw new ApiError('The old sign-in has expired. Enter your password.', 401);
  const data = (res.json as { data?: string | null } | null)?.data;
  if (!res.ok || data === undefined) throw new ApiError(`The server answered with an error (${res.status}). It may still be waking up; try again in a minute.`, res.status);
  return data ? normalizeWorkspace(JSON.parse(data)) : null;
}
