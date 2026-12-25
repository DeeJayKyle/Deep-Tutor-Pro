import { useEffect, useState, useSyncExternalStore } from 'react';
import { Maximize, Minimize, Minus, X } from 'lucide-react';
import { isNativeApp } from '../lib/exportFormats';

interface WindowShell {
  window?: (action: 'state' | 'minimise' | 'full-screen' | 'close') => Promise<boolean>;
  onFullScreen?: (listener: (full: boolean) => void) => () => void;
}
const shell = (): WindowShell => (globalThis as { dtpDesktop?: WindowShell }).dtpDesktop ?? {};

const watch = (l: () => void) => {
  document.addEventListener('fullscreenchange', l);
  return () => document.removeEventListener('fullscreenchange', l);
};

const button = 'rounded-md p-1.5 text-muted hover:bg-panel2 hover:text-ink';

/**
 * The app fills the whole screen when it opens (packaging/windows/main.cjs),
 * so the window's own buttons are here. In a browser, a page may only go full
 * screen after a click; an installed web app opens that way by itself.
 */
export function WindowButtons() {
  const { window: act, onFullScreen } = shell();
  const inPage = useSyncExternalStore(watch, () => !!document.fullscreenElement, () => false);
  const [inShell, setInShell] = useState(false);
  useEffect(() => {
    if (!act) return;
    void act('state').then(setInShell, () => undefined);
    return onFullScreen?.(setInShell);
  }, [act, onFullScreen]);
  if (isNativeApp()) return null;
  const full = act ? inShell : inPage;
  if (!act && !document.fullscreenEnabled) return null;
  const toggle = () => {
    if (act) void act('full-screen').catch(() => undefined);
    else void (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined);
  };
  const label = full ? 'Leave full screen' : 'Full screen';
  return (
    <span className="hidden items-center md:flex">
      {act && full && (
        <button type="button" className={button} aria-label="Minimise" title="Minimise" onClick={() => void act('minimise')}>
          <Minus className="h-5 w-5" />
        </button>
      )}
      <button type="button" className={button} aria-label={label} title={`${label}${act ? ' (F11)' : ''}`} onClick={toggle}>
        {full ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
      </button>
      {act && full && (
        <button type="button" className={`${button} hover:bg-bad/15 hover:text-bad`} aria-label="Close the app" title="Close the app" onClick={() => void act('close')}>
          <X className="h-5 w-5" />
        </button>
      )}
    </span>
  );
}
