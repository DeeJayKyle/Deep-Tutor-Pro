import type { Collection, Workspace } from './model';
import type { WorkspaceDelta } from './engine/protocol';

// Encryption of what names a student, for accounts with a PIN. A random key
// (AES-256) seals each item before it is stored; that key is kept only wrapped
// with keys made from the PIN and from the recovery code (lib/pin.ts). Without
// one of them the items cannot be read, by the app or by anybody else.

/** The workspace parts that are sealed. */
export const SEALED: Collection[] = ['students', 'marks', 'results', 'attendance', 'handins', 'second', 'placements', 'chats', 'taught', 'trash'];
const ROUNDS = 310_000;

export interface Wrapped {
  pin: string;
  recovery: string;
}
export interface SealedItem {
  id: string;
  sealed: string;
}
export const isSealed = (x: unknown): x is SealedItem => typeof x === 'object' && x !== null && typeof (x as SealedItem).sealed === 'string';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromBase64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const random = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));

/** A key from something a person types. `salt` is not secret. */
export async function keyFrom(secret: string, salt: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function sealBytes(key: CryptoKey, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const iv = random(12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(12 + body.length);
  out.set(iv);
  out.set(body, 12);
  return toBase64(out);
}
export async function openBytes(key: CryptoKey, sealed: string): Promise<Uint8Array<ArrayBuffer>> {
  const all = fromBase64(sealed);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12)));
}
export const sealJson = (key: CryptoKey, value: unknown): Promise<string> => sealBytes(key, encoder.encode(JSON.stringify(value)));
export const openJson = async (key: CryptoKey, sealed: string): Promise<unknown> => JSON.parse(decoder.decode(await openBytes(key, sealed)));

// ------------------------------------------------------ the key of the account --

const VAULT_SALT = ':vault';
const asKey = (raw: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

let current: CryptoKey | null = null;
export const vaultOpen = (): boolean => !!current;
export const vaultKey = (): CryptoKey | null => current;
export const closeVault = (): void => void (current = null);

export async function newVault(pin: string, recovery: string, salt: string): Promise<Wrapped> {
  const raw = random(32);
  const wrapped = { pin: await sealBytes(await keyFrom(pin, salt + VAULT_SALT), raw), recovery: await sealBytes(await keyFrom(recovery, salt + VAULT_SALT), raw) };
  current = await asKey(raw);
  return wrapped;
}
export async function openVault(wrapped: string, secret: string, salt: string): Promise<void> {
  current = await asKey(await openBytes(await keyFrom(secret, salt + VAULT_SALT), wrapped));
}

// ------------------------------------------------------------- what is stored --

const sealItems = async (items: { id: string }[]): Promise<{ id: string }[]> => (current ? Promise.all(items.map(async (x) => (isSealed(x) ? x : { id: x.id, sealed: await sealJson(current!, x) }))) : items);

export async function sealDelta(delta: WorkspaceDelta): Promise<WorkspaceDelta> {
  if (!current) return delta;
  const upserts = { ...delta.upserts };
  for (const k of SEALED) if (upserts[k]?.length) upserts[k] = await sealItems(upserts[k]!);
  return { ...delta, upserts };
}
export async function sealWorkspace(ws: Workspace): Promise<Workspace> {
  if (!current) return ws;
  const out = { ...ws } as unknown as Record<string, unknown>;
  for (const k of SEALED) out[k] = await sealItems(ws[k] as { id: string }[]);
  return out as unknown as Workspace;
}

/** Sealed items were found, and there is no key to open them with. */
export class VaultClosed extends Error {
  constructor() {
    super('The students and marks of this account are encrypted, and its PIN is needed to open them.');
  }
}
/** Read what was stored. Something that does not open stops here: showing the rest would lose it at the next save. */
export async function unsealStored(saved: unknown): Promise<unknown> {
  if (typeof saved !== 'object' || saved === null) return saved;
  const out = { ...(saved as Record<string, unknown>) };
  for (const k of SEALED) {
    const items = out[k];
    if (!Array.isArray(items) || !items.some(isSealed)) continue;
    if (!current) throw new VaultClosed();
    const key = current;
    out[k] = await Promise.all(items.map((x) => (isSealed(x) ? openJson(key, x.sealed) : x)));
  }
  return out;
}

// ---------------------------------------------------- the last edits on closing --
// The app may have no time left to encrypt when it is closed. A random strip,
// sealed beforehand and used once, lets it hide the last edits at once.

const PAD = 96 * 1024;
let pad: { bytes: Uint8Array; sealed: string } | null = null;
export async function preparePad(): Promise<void> {
  if (!current) return void (pad = null);
  const bytes = new Uint8Array(PAD);
  for (let i = 0; i < PAD; i += 32_768) bytes.set(random(Math.min(32_768, PAD - i)), i);
  pad = { bytes, sealed: await sealBytes(current, bytes) };
}
/** null when there is no pad, or the text is longer than it. */
export function hideNow(text: string): string | null {
  const bytes = encoder.encode(text);
  if (!pad || bytes.length > pad.bytes.length) return null;
  const used = pad;
  pad = null;
  void preparePad();
  return JSON.stringify({ pad: used.sealed, data: toBase64(bytes.map((b, i) => b ^ used.bytes[i])) });
}
export async function showHidden(text: string): Promise<string | null> {
  try {
    const { pad: sealed, data } = JSON.parse(text) as { pad?: string; data?: string };
    if (!sealed || !data) return text;
    if (!current) return null;
    const key = await openBytes(current, sealed);
    return decoder.decode(fromBase64(data).map((b, i) => b ^ key[i]));
  } catch {
    return null;
  }
}
