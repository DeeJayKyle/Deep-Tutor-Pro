import { useSyncExternalStore } from 'react';
import { isNativeApp } from '../lib/exportFormats';
import { requestsInFlight } from '../lib/net';
import { getPrefs } from '../lib/prefs';
import { checkForRelease, type Release } from '../lib/updates';
import { anyRunning } from './jobs';
import { flush, store } from './store';

// New versions, without the tutor having to do anything: they are fetched in the
// background and used the next time the app opens, or when the tutor comes back
// after a while. Never while something is typed or running. Windows does the
// same in its shell (packaging/windows/main.cjs).

export interface UpdateState {
  phase: 'none' | 'offered' | 'fetching' | 'ready' | 'apk';
  version: string;
  release: Release | null;
  percent: number;
  problem: string;
}
let state: UpdateState = { phase: 'none', version: '', release: null, percent: 0, problem: '' };
const listeners = new Set<() => void>();
const set = (c: Partial<UpdateState>) => {
  state = { ...state, ...c };
  listeners.forEach((l) => l());
};
export const updateState = (): UpdateState => state;
export const useUpdateState = (): UpdateState =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    updateState,
    updateState,
  );

export interface DesktopUpdates {
  (action: 'check' | 'on' | 'off'): Promise<string>;
}
export const desktopUpdates = (): DesktopUpdates | undefined => (globalThis as { dtpDesktop?: { updates?: DesktopUpdates } }).dtpDesktop?.updates;

/** Mobile data costs money: a new version is fetched by itself over Wi-Fi only. */
export const onMobileData = (c = (navigator as { connection?: { type?: string; saveData?: boolean } }).connection): boolean => c?.type === 'cellular' || c?.saveData === true;

const android = () => import('./androidUpdate');
let working: Promise<void> | null = null;
/** Fetch the new pages of the Android app. */
export function getUpdate(): Promise<void> {
  const { release } = state;
  if (!release) return Promise.resolve();
  working ??= (async () => {
    set({ phase: 'fetching', percent: 0, problem: '' });
    try {
      const got = await (await android()).fetchUpdate(release, (percent) => set({ percent }));
      set({ phase: got });
    } catch (err) {
      set({ phase: 'offered', problem: (err as Error).message });
    } finally {
      working = null;
    }
  })();
  return working;
}

/** Look for a new version. In words what was found, for the button in Settings. */
export async function lookForUpdate(asked = false): Promise<string> {
  const desktop = desktopUpdates();
  if (desktop) return desktop('check');
  if (!isNativeApp()) {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) return 'This copy is always the newest: reload the page to get it.';
    await reg.update();
    return reg.installing || reg.waiting || state.phase === 'ready' ? 'A new version is being fetched.' : 'You have the newest version.';
  }
  if (state.phase === 'fetching' || state.phase === 'ready') return state.phase === 'ready' ? 'The new version is ready.' : 'The new version is being fetched.';
  const release = await checkForRelease();
  if (!release) return navigator.onLine === false ? 'There is no connection.' : 'You have the newest version.';
  const a = await android();
  if (release.version === a.failedVersion() && !asked) return '';
  const inside = a.shellVersion() > 0 && !!release.web;
  set({ release, version: release.version, phase: inside ? (a.readyUpdate()?.version === release.version ? 'ready' : 'offered') : 'apk', problem: '' });
  if (inside && state.phase === 'offered' && getPrefs().autoUpdate && !onMobileData()) void getUpdate();
  return `Version ${release.version} is available.`;
}

/** Nothing would be lost by loading the page again. */
export const isQuiet = (): boolean => !anyRunning() && !requestsInFlight() && !store.saveError() && !document.querySelector('[role="dialog"]') && !document.activeElement?.matches('input, textarea, select, [contenteditable="true"]');

/** Use the new version now. */
export async function useNewVersion(): Promise<void> {
  await flush();
  if (store.saveError()) throw new Error(store.saveError());
  if (isNativeApp()) await (await android()).useUpdate();
  else location.reload();
}

// From the start: a build can arrive before the workspace is open, or while it is locked.
if (typeof window !== 'undefined') window.addEventListener('dtp-web-update', () => !isNativeApp() && set({ phase: 'ready' }));

const AWAY = 20 * 60_000;
let started = false;
/** Call once, when the workspace is open. */
export function startUpdates(): void {
  if (started) return;
  started = true;
  if (isNativeApp()) void android().then((a) => a.confirmUpdate()).catch(() => undefined);
  void desktopUpdates()?.(getPrefs().autoUpdate ? 'on' : 'off').catch(() => undefined);
  let left = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      left = Date.now();
      return;
    }
    const away = left ? Date.now() - left : 0;
    if (state.phase === 'ready' && getPrefs().autoUpdate && away >= AWAY && isQuiet()) void useNewVersion().catch(() => undefined);
  });
  if (!isNativeApp()) return;
  const look = () => void lookForUpdate().catch(() => undefined);
  look();
  setInterval(look, 6 * 60 * 60_000);
  window.addEventListener('online', look);
}
