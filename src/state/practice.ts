import { practiceWorkspace } from '../lib/practice';
import { addProfile, chooseProfile, currentProfile, FIRST, inPractice, profiles } from '../lib/profiles';
import { deleteAccount, switchTo } from './accounts';
import { replaceWorkspace, store } from './store';

// Practice mode is an account of its own, filled with a made-up class. Leaving
// it opens the account the tutor came from, and that one deletes it.

const CAME_FROM = 'dtp-practice-from';

export async function startPractice(): Promise<void> {
  if (inPractice()) return;
  const there = profiles().find((p) => p.practice);
  localStorage.setItem(CAME_FROM, currentProfile());
  let name = 'Practice mode';
  for (let n = 2; !there && profiles().some((p) => p.name.toLowerCase() === name.toLowerCase()); n += 1) name = `Practice mode ${n}`;
  await switchTo((there ?? addProfile(name, true)).id);
}

/** The first time it is opened there is nothing in it yet. */
export async function fillPractice(): Promise<void> {
  if (inPractice() && !store.get().units.length) await replaceWorkspace(practiceWorkspace());
}

export function leavePractice(): void {
  if (!inPractice()) return;
  const from = localStorage.getItem(CAME_FROM) ?? FIRST;
  // Nothing of it is needed any more, so there is nothing to save first.
  chooseProfile(profiles().some((p) => p.id === from && !p.practice) ? from : FIRST);
  window.location.hash = '#/';
  window.location.reload();
}

/** Called in a real account: what was left behind from practising goes. */
export async function clearPractice(): Promise<void> {
  if (inPractice()) return;
  for (const p of profiles().filter((x) => x.practice)) await deleteAccount(p.id);
}
