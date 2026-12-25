import { deleteProfileData } from '../lib/db';
import { chooseProfile, currentProfile, FIRST, forgetProfile, ownKey, profiles, type Profile } from '../lib/profiles';
import { flush, store } from './store';

/** What an account is called; the first one after the tutor in the settings, until it is renamed. */
export const profileName = (p: Profile): string => p.name || (p.id === currentProfile() && store.get().settings.tutorName.trim()) || (p.id === FIRST ? 'First account' : 'Account');

/** Save, and open the app again with the work of another account. */
export async function switchTo(id: string): Promise<void> {
  if (id === currentProfile() || !profiles().some((p) => p.id === id)) return;
  await flush();
  if (store.saveError()) throw new Error(store.saveError());
  chooseProfile(id);
  window.location.hash = '#/';
  window.location.reload();
}

/** Delete an account that is not open, with all of its work. */
export async function deleteAccount(id: string): Promise<void> {
  if (profiles().find((p) => p.id === id)?.lock) throw new Error('This account has a PIN. Open it and remove the PIN first.');
  await deleteProfileData(id);
  forgetProfile(id);
  try {
    localStorage.removeItem(ownKey('dtp-unsaved-edits', id));
  } catch {
    // Storage refused: nothing was kept there either.
  }
}
