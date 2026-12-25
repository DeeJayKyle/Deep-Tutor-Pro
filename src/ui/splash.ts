// The animated splash screen of index.html covers the app while the workspace
// is opened. It lets taps through, so it never keeps anyone from working.

const SHOWN = 'dtp-splash';
/** Long enough for the logo to be drawn. */
const LEAST = 1700;

/** Fade it out: when the app is ready, or has something to say. */
export function endSplash(now = false): void {
  const splash = document.getElementById('splash');
  if (!splash || splash.dataset.ending) return;
  splash.dataset.ending = '1';
  let again = now;
  try {
    // In full once a start; a reload (an update, another account) does not wait for it.
    again ||= !!sessionStorage.getItem(SHOWN);
    sessionStorage.setItem(SHOWN, '1');
  } catch {
    // Storage refused: it is shown in full.
  }
  setTimeout(
    () => {
      splash.classList.add('leaving');
      setTimeout(() => splash.remove(), 450);
    },
    again ? 0 : Math.max(0, LEAST - performance.now()),
  );
}
