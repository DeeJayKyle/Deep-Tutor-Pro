import { dbDelete, dbGet, dbSet } from './db';
import { ApiError, send, type Reply } from './net';
import { setClockSkew } from './workspace';

// The optional cloud copy, kept in the owner's Supabase project
// (supabase/migrations). This file only talks to it: signing in, and reading
// and writing rows. What may leave the device is decided in cloudRules.ts, and
// combining copies is done in state/cloudSync.ts. The address and the
// publishable key are built in; both are public, and give access to nothing
// without a person's own sign-in.

const URL_ = ((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '').trim().replace(/\/+$/, '');
const KEY = ((import.meta.env.VITE_SUPABASE_KEY as string | undefined) ?? '').trim();

/** A secret key opens everybody's work: it must never be in an app. */
export function isSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  try {
    return (JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { role?: string }).role === 'service_role';
  } catch {
    return false;
  }
}
/** Whether this build was made with a Supabase project. */
export const cloudAvailable = (): boolean => /^https?:\/\//.test(URL_) && !!KEY && !isSecretKey(KEY);

export interface Session {
  userId: string;
  email: string;
  access: string;
  refresh: string;
  /** Seconds since 1970. */
  expires: number;
  /** The cloud's clock minus this device's, in milliseconds, when the sign-in was renewed. */
  skew?: number;
}

const STORED = 'cloud-session';
let session: Session | null = null;
const listeners = new Set<() => void>();
export const cloudSession = (): Session | null => session;
export const onCloudSession = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
async function setSession(next: Session | null): Promise<void> {
  session = next;
  setClockSkew(next?.skew ?? 0);
  await (next ? dbSet(STORED, next) : dbDelete(STORED));
  listeners.forEach((l) => l());
}
export async function loadCloudSession(): Promise<void> {
  session = cloudAvailable() ? ((await dbGet<Session>(STORED)) ?? null) : null;
  // Measured at most an hour ago: the clock may have been put right since.
  setClockSkew(session && session.expires > Date.now() / 1000 ? (session.skew ?? 0) : 0);
  listeners.forEach((l) => l());
}

// ----------------------------------------------------------------- signing in --

const WORDS: Record<string, string> = {
  invalid_credentials: 'The e-mail address or the password is not right.',
  invalid_grant: 'The e-mail address or the password is not right.',
  email_not_confirmed: 'Open the link in the e-mail that was sent to you first, then sign in.',
  user_already_exists: 'There is a cloud account with this e-mail address already. Choose “Sign in”.',
  email_exists: 'There is a cloud account with this e-mail address already. Choose “Sign in”.',
  weak_password: 'Choose a longer password, with letters and numbers.',
  same_password: 'Choose a password that is different from the old one.',
  otp_expired: 'This code is wrong or too old. Ask for a new one.',
  signup_disabled: 'New cloud accounts are closed at the moment. Ask the owner of the app.',
  email_address_not_authorized: 'The cloud cannot send e-mails to this address yet. Ask the owner of the app.',
  over_email_send_rate_limit: 'Too many e-mails were asked for. Try again in an hour.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes, then try again.',
};
for (const code of ['42501', '42P01', '23514', 'PGRST202', 'PGRST205']) WORDS[code] = 'The cloud project is not set up completely. Its owner has to run the newest database files.';
function refused(res: Reply): ApiError {
  const body = (res.json ?? {}) as Record<string, unknown>;
  const code = String(body.error_code ?? body.code ?? body.error ?? '');
  const said = String(body.msg ?? body.message ?? body.error_description ?? '').slice(0, 200);
  return new ApiError(WORDS[code] ?? (res.status >= 500 ? `The cloud copy cannot be reached at the moment (${res.status}).` : `The cloud copy answered with an error (${res.status})${said ? `: ${said}` : ''}.`), res.status, code);
}

const headers = (access?: string): Record<string, string> => ({ apikey: KEY, 'Content-Type': 'application/json', ...(access ? { Authorization: `Bearer ${access}` } : {}) });

async function auth(path: string, body: object, access?: string, method = 'POST'): Promise<Record<string, unknown>> {
  const res = await send(`${URL_}/auth/v1/${path}`, { method, headers: { ...headers(access), 'X-Supabase-Api-Version': '2024-01-01' }, body: JSON.stringify(body), timeout: 30_000 });
  if (!res.ok) throw refused(res);
  return (res.json ?? {}) as Record<string, unknown>;
}
/** The cloud's time from a token it made just now. */
function skewOf(token: string): number {
  try {
    const made = (JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { iat?: number }).iat;
    return made ? made * 1000 - Date.now() : 0;
  } catch {
    return 0;
  }
}
function toSession(r: Record<string, unknown>): Session | null {
  const user = r.user as { id?: string; email?: string } | undefined;
  if (typeof r.access_token !== 'string' || typeof r.refresh_token !== 'string' || !user?.id) return null;
  return { userId: user.id, email: user.email ?? '', access: r.access_token, refresh: r.refresh_token, expires: Math.floor(Date.now() / 1000) + (Number(r.expires_in) || 3600), skew: skewOf(r.access_token) };
}
const need = (s: Session | null): Session => {
  if (!s) throw new ApiError('The cloud copy gave an answer that could not be used. Try again.', 502);
  return s;
};

export async function signIn(email: string, password: string): Promise<void> {
  await setSession(need(toSession(await auth('token?grant_type=password', { email: email.trim(), password }))));
}
/** False when the address has to be confirmed first, with the link in an e-mail. */
export async function signUp(email: string, password: string): Promise<boolean> {
  const s = toSession(await auth('signup', { email: email.trim(), password }));
  if (s) await setSession(s);
  return !!s;
}
/** Sends a code to the address. */
export const askNewPassword = (email: string): Promise<unknown> => auth('recover', { email: email.trim() });
export async function setNewPassword(email: string, code: string, password: string): Promise<void> {
  const s = need(toSession(await auth('verify', { type: 'recovery', email: email.trim(), token: code.trim() })));
  await auth('user', { password }, s.access, 'PUT');
  await setSession(s);
}
export async function signOut(): Promise<void> {
  const s = session;
  await setSession(null);
  // Without a connection the sign-in simply runs out.
  if (s) await send(`${URL_}/auth/v1/logout?scope=local`, { method: 'POST', headers: headers(s.access), body: '{}', timeout: 10_000 }).catch(() => undefined);
}

let renewing: Promise<Session> | null = null;
/** One at a time: each refresh token works once. */
function renew(): Promise<Session> {
  renewing ??= (async () => {
    const old = session;
    if (!old) throw new ApiError('Sign in to the cloud copy again.', 401);
    try {
      const next = need(toSession(await auth('token?grant_type=refresh_token', { refresh_token: old.refresh })));
      if (session !== old) throw new ApiError('Cancelled.', 0, undefined, 'cancelled');
      await setSession(next);
      return next;
    } catch (err) {
      if (err instanceof ApiError && [400, 401, 403].includes(err.status)) {
        if (session === old) await setSession(null);
        throw new ApiError('The sign-in to the cloud copy has ended. Sign in again; your work is safe on this device.', 401);
      }
      throw err;
    }
  })().finally(() => (renewing = null));
  return renewing;
}

// ----------------------------------------------------------------------- rows --

async function rest(path: string, opts: { method?: string; body?: object; prefer?: string } = {}): Promise<unknown> {
  for (let again = false; ; again = true) {
    let s = session;
    if (!s) throw new ApiError('Sign in to the cloud copy again.', 401);
    if (again || s.expires - 60 < Date.now() / 1000) s = await renew();
    const res = await send(`${URL_}/rest/v1/${path}`, { method: opts.method, headers: { ...headers(s.access), ...(opts.prefer ? { Prefer: opts.prefer } : {}) }, body: opts.body && JSON.stringify(opts.body), timeout: 120_000 });
    if (res.status === 401 && !again) continue;
    if (!res.ok) throw refused(res);
    return res.json;
  }
}

/** For the optional function that passes AI requests on (supabase/functions/gemini). */
export async function cloudFunction(path: string): Promise<{ url: string; headers: Record<string, string> }> {
  if (!session) throw new ApiError('Sign in to the cloud copy again.', 401);
  const s = session.expires - 60 < Date.now() / 1000 ? await renew() : session;
  return { url: `${URL_}/functions/v1/${path}`, headers: headers(s.access) };
}

export interface RowInfo {
  kind: string;
  id: string;
  rev: number;
  size: number;
}
export interface Row {
  kind: string;
  id: string;
  rev: number;
  data: string | null;
  deleted_at: string | null;
}
export interface Change {
  kind: string;
  id: string;
  /** The revision this was made from; 0 for something new. */
  base: number;
  data: string | null;
  deleted_at: string | null;
}

export async function cloudEpoch(): Promise<string | null> {
  return ((await rest('workspaces?select=epoch')) as { epoch: string }[])[0]?.epoch ?? null;
}
export async function startCloudCopy(): Promise<string> {
  try {
    return ((await rest('workspaces?select=epoch', { method: 'POST', body: {}, prefer: 'return=representation' })) as { epoch: string }[])[0].epoch;
  } catch (err) {
    // Another device was quicker.
    const epoch = err instanceof ApiError && err.status === 409 ? await cloudEpoch() : null;
    if (epoch) return epoch;
    throw err;
  }
}
/** What changed after a revision, without the contents; empty at the end. */
export const listChanged = (after: number): Promise<RowInfo[]> => rest(`workspace_items?select=kind,id,rev,size&rev=gt.${after}&order=rev.asc&limit=1000`) as Promise<RowInfo[]>;
export const readRows = (revs: number[]): Promise<Row[]> => rest(`workspace_items?select=kind,id,rev,data,deleted_at&rev=in.(${revs.join(',')})`) as Promise<Row[]>;
export const pushChanges = (copy: string, changes: Change[]): Promise<{ saved: RowInfo[]; conflicts: { kind: string; id: string }[] }> =>
  rest('rpc/sync_push', { body: { copy, changes } }) as Promise<{ saved: RowInfo[]; conflicts: { kind: string; id: string }[] }>;
export const deleteCloudCopy = (): Promise<unknown> => rest(`workspaces?user_id=eq.${session?.userId ?? ''}`, { method: 'DELETE' });

// ---------------------------------------------------------- shared courses --

export interface SharedInfo {
  code: string;
  title: string;
  rev: number;
  updated_at: string;
}
/** This tutor's own. */
export const listShared = (): Promise<SharedInfo[]> => rest(`shared_courses?select=code,title,rev,updated_at&user_id=eq.${session?.userId ?? ''}&order=updated_at.desc`) as Promise<SharedInfo[]>;
export const putShared = (s: { code: string; title: string; data: string }): Promise<unknown> => rest('rpc/put_shared', { body: { share_code: s.code, share_title: s.title.slice(0, 200), share_data: s.data } });
export const deleteShared = (code: string): Promise<unknown> => rest(`shared_courses?code=eq.${code}`, { method: 'DELETE' });
export const deleteAllShared = (): Promise<unknown> => rest(`shared_courses?user_id=eq.${session?.userId ?? ''}`, { method: 'DELETE' });
/** The course behind a code; undefined when there is none, without data when `known` is the newest. */
export const openShared = async (code: string, known: number): Promise<{ rev: number; data: string | null } | undefined> => ((await rest('rpc/open_shared', { body: { share_code: code, known } })) as { rev: number; data: string | null }[])[0];
