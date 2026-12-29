// The PIN of an account: it keeps others who use the same device from opening
// it. Only slow hashes are kept, and the key that seals students and marks,
// wrapped with the PIN and with the recovery code (lib/vault.ts).
import { newVault, openVault, type Wrapped } from './vault';

export interface Lock {
  salt: string;
  pin: string;
  /** Of the recovery code, which opens the account when the PIN is forgotten. */
  recovery: string;
  /** A password with letters, not a PIN: another keyboard. */
  word?: true;
  /** Missing for a PIN that was set before there was encryption. */
  vault?: Wrapped;
}

const ROUNDS = 310_000;
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Browsers offer the needed functions only on https and in the apps. */
export const canLock = (): boolean => !!globalThis.crypto?.subtle;
export const isLock = (v: unknown): v is Lock => typeof v === 'object' && v !== null && ['salt', 'pin', 'recovery'].every((k) => /^[0-9a-f]{32,}$/.test(String((v as Record<string, unknown>)[k])));

async function slow(secret: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: ROUNDS }, key, 256));
}
/** A PIN of digits, or a password. Only a password withstands somebody who copies the files and tries every one. */
export const isWord = (secret: string): boolean => /\D/.test(secret.trim());
export const pinProblem = (pin: string): string => (isWord(pin) ? (pin.trim().length < 8 || pin.length > 64 ? 'A password has 8 to 64 characters.' : new Set(pin.trim().toLowerCase()).size < 4 ? 'Choose a password that is harder to guess.' : '') : !/^\d{4,12}$/.test(pin) ? 'A PIN has 4 to 12 digits.' : /^(\d)\1+$/.test(pin) || '01234567890123'.includes(pin) ? 'Choose a PIN that is harder to guess.' : '');

const plain = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
export async function makeLock(typed: string, recovery: string): Promise<Lock> {
  const pin = typed.trim();
  const problem = pinProblem(pin);
  if (problem) throw new Error(problem);
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, ...(isWord(pin) ? { word: true as const } : {}), pin: await slow(pin, salt), recovery: await slow(plain(recovery), salt), vault: await newVault(pin, plain(recovery), salt) };
}
/** What was typed opens it as the PIN, as the recovery code, or not. */
export async function tryLock(lock: Lock, typed: string): Promise<'pin' | 'recovery' | null> {
  if (typed.trim().length >= 4 && typed.trim().length <= 64 && (await slow(typed.trim(), lock.salt)) === lock.pin) {
    if (lock.vault) await openVault(lock.vault.pin, typed.trim(), lock.salt);
    return 'pin';
  }
  const code = plain(typed);
  if (code.length !== 12 || (await slow(code, lock.salt)) !== lock.recovery) return null;
  if (lock.vault) await openVault(lock.vault.recovery, code, lock.salt);
  return 'recovery';
}

// Wrong tries: after five, each one takes longer. Kept over a restart.
const TRIES = 'dtp-pin-tries';
type Tries = Record<string, { n: number; until: number }>;
const readTries = (): Tries => {
  try {
    return (JSON.parse(localStorage.getItem(TRIES) ?? '{}') as Tries) ?? {};
  } catch {
    return {};
  }
};
const writeTries = (t: Tries) => {
  try {
    localStorage.setItem(TRIES, JSON.stringify(t));
  } catch {
    // Storage refused: no waiting then.
  }
};
/** Seconds to wait before the next try. */
export const waitFor = (id: string, now = Date.now()): number => Math.max(0, Math.ceil(((readTries()[id]?.until ?? 0) - now) / 1000));
export function noteTry(id: string, ok: boolean, now = Date.now()): void {
  const all = readTries();
  const n = ok ? 0 : (all[id]?.n ?? 0) + 1;
  writeTries({ ...all, [id]: { n, until: n >= 5 ? now + Math.min(900, 30 * 2 ** (n - 5)) * 1000 : 0 } });
}
