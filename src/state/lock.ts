import { useSyncExternalStore } from 'react';
import { makeLock, noteTry, tryLock, waitFor } from '../lib/pin';
import { currentProfile, profiles, setLock } from '../lib/profiles';
import { newCode, showCode } from '../lib/share';
import { closeVault } from '../lib/vault';
import { dropSafetyCopy, keepSafetyCopy, readSafetyCopy } from './safety';
import { resave, store } from './store';

// Whether the open account waits for its PIN: when the app is opened, after a
// time without use, and when the tutor locks it.

const IDLE = 15 * 60_000;
const mine = () => profiles().find((p) => p.id === currentProfile())?.lock;

let locked = !!mine();
const listeners = new Set<() => void>();
const set = (v: boolean) => {
  if (v === locked) return;
  locked = v;
  listeners.forEach((l) => l());
};
export const isLocked = (): boolean => locked;
export const useLocked = (): boolean =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    isLocked,
    isLocked,
  );
export const hasPin = (): boolean => !!mine();
/** What the account is opened with, in words. */
export const lockWord = (): 'password' | 'PIN' => (mine()?.word ? 'password' : 'PIN');
export const lockNow = (): void => {
  if (mine()) set(true);
};

const waiting = (s: number) => `Too many wrong tries. Try again in ${s > 90 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`}.`;
/** Throws, in words, when it does not open. */
export async function check(typed: string): Promise<'pin' | 'recovery'> {
  const lock = mine();
  if (!lock) return 'pin';
  const id = currentProfile();
  const wait = waitFor(id);
  if (wait) throw new Error(waiting(wait));
  const how = await tryLock(lock, typed);
  noteTry(id, !!how);
  if (!how) throw new Error(waitFor(id) ? waiting(waitFor(id)) : `This is not the ${lock.word ? 'password' : 'PIN'} of this account.`);
  return how;
}
/** The recovery code takes the PIN away, so that a new one can be set. */
export async function unlock(typed: string): Promise<void> {
  const how = await check(typed);
  if (how === 'recovery') {
    if (store.isLoaded()) await takeOff();
    else dropAfterLoad = true;
  }
  set(false);
}
let dropAfterLoad = false;
/** After the workspace was read: a PIN that was opened with the recovery code goes. */
export async function afterLoad(): Promise<void> {
  if (dropAfterLoad) await takeOff();
  dropAfterLoad = false;
}
/** First everything is stored without encryption, then the key is let go: the other way round would lose it. */
async function takeOff(): Promise<void> {
  const kept = await readSafetyCopy().catch(() => null);
  closeVault();
  await resave();
  if (store.saveError()) throw new Error(store.saveError());
  await sealAgain(kept);
  setLock(currentProfile(), undefined);
}
async function sealAgain(kept: Awaited<ReturnType<typeof readSafetyCopy>>): Promise<void> {
  if (kept) await keepSafetyCopy(kept.workspace, kept.at);
  else await dropSafetyCopy();
}
/** Returns the recovery code, shown once. */
export async function setPin(pin: string): Promise<string> {
  const code = newCode();
  const kept = await readSafetyCopy().catch(() => null);
  setLock(currentProfile(), await makeLock(pin, code));
  await resave();
  await sealAgain(kept);
  return showCode(code);
}
export async function removePin(typed: string): Promise<void> {
  await check(typed);
  await takeOff();
}

let watching = false;
/** Lock after a quarter of an hour without a touch, key or movement. */
export function watchIdle(): void {
  if (watching) return;
  watching = true;
  let last = Date.now();
  const look = () => Date.now() - last > IDLE && lockNow();
  const used = () => {
    look(); // a computer that slept: the first touch must not count as use
    last = Date.now();
  };
  for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(e, used, { passive: true, capture: true });
  document.addEventListener('visibilitychange', look);
  setInterval(look, 30_000);
}
