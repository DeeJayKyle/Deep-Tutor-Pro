import { useEffect, useSyncExternalStore, useState } from 'react';
import { ArrowLeft, ArrowRight, Cloud, CloudOff, Database, RefreshCw, TriangleAlert } from 'lucide-react';
import { getSession } from '../lib/api';
import { onStorageState, storageState } from '../lib/db';
import { href } from '../state/router';
import { runSync, useSyncStatus } from '../state/store';
import { usePlace } from '../state/place';
import { ApprovalBadge } from './previews';
import { cx } from './kit';

export function useOnline() {
  return useSyncExternalStore(
    (l) => {
      window.addEventListener('online', l);
      window.addEventListener('offline', l);
      return () => {
        window.removeEventListener('online', l);
        window.removeEventListener('offline', l);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

const pill = 'flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs';

/** Where the work is stored on this device. */
export function StoragePill() {
  const s = useSyncExternalStore(onStorageState, storageState, storageState);
  if (s.status !== 'ready') return null;
  if (s.kind === 'memory')
    return (
      <span role="status" className={cx(pill, 'bg-bad/15 text-bad')} title={s.reason}>
        <TriangleAlert className="h-3.5 w-3.5" /> Not being saved
      </span>
    );
  return (
    <span className={cx(pill, 'hidden bg-good/10 text-good md:flex')} title={s.kind === 'sqlite' ? 'All work is saved in a SQLite database on this device and opens without a connection.' : `Saved on this device in IndexedDB; SQLite could not be used here${s.reason ? ` (${s.reason})` : ''}.`}>
      <Database className="h-3.5 w-3.5" /> Offline Ready • {s.kind === 'sqlite' ? 'SQLite' : 'IndexedDB'}
    </span>
  );
}

/** Connection to the DeepTutor server: AI and the cloud copy. */
export function CloudPill() {
  const s = useSyncStatus();
  const online = useOnline();
  if (!online)
    return (
      <span className={cx(pill, 'bg-warn/15 text-warn')} title="Everything keeps working; AI and sync resume when you reconnect.">
        <CloudOff className="h-3.5 w-3.5" /> Offline
      </span>
    );
  if (!getSession())
    return (
      <a href={href('/settings')} className={cx(pill, 'bg-panel2 text-muted hover:text-ink')}>
        <CloudOff className="h-3.5 w-3.5" /> Sign in for AI & sync
      </a>
    );
  const bad = s.state === 'error' || s.state === 'conflict';
  return (
    <button
      type="button"
      onClick={() => void runSync()}
      title={[s.message, s.lastSynced && `Last synced ${new Date(s.lastSynced).toLocaleString()}`].filter(Boolean).join(' · ') || 'Sync now'}
      className={cx(pill, s.state === 'error' ? 'bg-bad/15 text-bad' : s.state === 'conflict' ? 'bg-warn/15 text-warn' : 'bg-good/10 text-good')}
    >
      {s.state === 'syncing' ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
      <span className="max-w-[12rem] truncate">{s.state === 'syncing' ? 'Syncing' : bad ? s.message || 'Sync needs attention' : 'Cloud Connected'}</span>
    </button>
  );
}

const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);

/** Alt+Left and Alt+Right move through the screens visited, also in the desktop app. */
export function useHistoryKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      const el = e.target as HTMLElement;
      // Option+arrow moves by word on a Mac, and an open dialog keeps the keyboard.
      if ((isMac && el.closest('input,textarea,[contenteditable]')) || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      if (e.key === 'ArrowLeft') history.back();
      else history.forward();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** The line under the top bar: back, forward, the way to this screen, and who has approved what is open. */
export function PathBar({ extra }: { extra?: React.ReactNode }) {
  const { crumbs, note, paper } = usePlace();
  const [mod] = useState(isMac ? '⌥' : 'Alt');
  const doc = note ?? paper;
  if (!crumbs.length) return null;
  const arrow = 'rounded-md p-1 text-muted hover:bg-panel2 hover:text-ink';
  return (
    <div className="no-print flex items-center gap-2 border-b border-line bg-panel px-3 py-1 text-xs sm:px-5">
      <button type="button" aria-label="Back" title={`Back (${mod}+←)`} onClick={() => history.back()} className={arrow}>
        <ArrowLeft className="h-3.5 w-3.5" />
      </button>
      <button type="button" aria-label="Forward" title={`Forward (${mod}+→)`} onClick={() => history.forward()} className={arrow}>
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex items-center gap-1.5 overflow-hidden text-muted">
          {crumbs.map((c, i) => (
            <li key={i} className={cx('flex min-w-0 items-center gap-1.5', i === 0 && 'shrink-0', i < crumbs.length - 2 && 'hidden sm:flex')}>
              {i > 0 && <span aria-hidden className={i === crumbs.length - 2 ? 'hidden sm:inline' : ''}>›</span>}
              {c.to ? (
                <a href={`#${c.to}`} title={c.label} className="truncate hover:text-accent">
                  {c.label}
                </a>
              ) : (
                <span aria-current="page" title={c.label} className="truncate text-ink">
                  {c.label}
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>
      {doc && <ApprovalBadge item={doc} />}
      {extra}
    </div>
  );
}
