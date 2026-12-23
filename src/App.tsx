import React, { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  BookOpen,
  BrainCircuit,
  ClipboardList,
  Database,
  FileText,
  GraduationCap,
  Home,
  Library,
  ListChecks,
  Menu,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useRoute, href } from './state/router';
import { loadWorkspace, onSessionChanged, runSync, store, useSaveError, useWorkspace } from './state/store';
import { onStorageState, storageState, takeOver } from './lib/db';
import { adoptCookieSession, loadSession, onSession } from './lib/api';
import { Button, Spinner, UiProvider, cx } from './ui/kit';
import { ConflictDialog } from './views/ConflictDialog';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { UpdateBanner } from './ui/UpdateBanner';
import { CommandPalette } from './ui/CommandPalette';
import { CameraButton } from './ui/CameraButton';
import { ContextMenuProvider } from './ui/ContextMenu';
import { Inspector } from './ui/Inspector';
import { CloudPill, PathBar, StoragePill, useHistoryKeys } from './ui/StatusBar';
import { UnitTree } from './ui/UnitTree';
import { useTheme } from './ui/theme';
import { getPrefs, setPrefs, usePrefs } from './lib/prefs';
import './state/curriculumJobs';
import { cancelJob, dismissJob, restoreJobs, resumeJob, resumeJobs, useJobs } from './state/jobs';

const HomeView = lazy(() => import('./views/Home'));
const CurriculumView = lazy(() => import('./views/Curriculum'));
const UnitsView = lazy(() => import('./views/Units'));
const LibraryView = lazy(() => import('./views/Library'));
const NotesView = lazy(() => import('./views/Notes'));
const AssessmentsView = lazy(() => import('./views/Assessments'));
const BankView = lazy(() => import('./views/Bank'));
const SolveView = lazy(() => import('./views/Solve'));
const ResearchView = lazy(() => import('./views/Research'));
const KnowledgeView = lazy(() => import('./views/Knowledge'));
const StudentsView = lazy(() => import('./views/Students'));
const SettingsView = lazy(() => import('./views/Settings'));

import { APP_VERSION } from './lib/version';

const NAV: { to: string; label: string; short?: string; icon: typeof Home; group: string }[] = [
  { to: '/', label: 'Home', icon: Home, group: '' },
  { to: '/curriculum', label: 'Curriculum', icon: GraduationCap, group: 'Plan' },
  { to: '/units', label: 'Classes & units', short: 'Units', icon: BookOpen, group: 'Plan' },
  { to: '/library', label: 'Reference library', icon: Library, group: 'Plan' },
  { to: '/notes', label: 'Lecture notes', short: 'Notes', icon: FileText, group: 'Teach' },
  { to: '/assessments', label: 'Exams & coursework', icon: ClipboardList, group: 'Assess' },
  { to: '/bank', label: 'Question bank', icon: ListChecks, group: 'Assess' },
  { to: '/students', label: 'Students & marks', short: 'Marks', icon: Users, group: 'Assess' },
  { to: '/solve', label: 'Deep Solve', short: 'Solve', icon: BrainCircuit, group: 'AI' },
  { to: '/research', label: 'Tutor chat & research', icon: Search, group: 'AI' },
  { to: '/knowledge', label: 'Knowledge bases', icon: Database, group: 'AI' },
  { to: '/settings', label: 'Settings', icon: SettingsIcon, group: 'App' },
];

const MOBILE_NAV = ['/', '/units', '/notes', '/solve', '/students'];

function routeView(first: string | undefined): React.ReactNode {
  switch (first) {
    case undefined:
      return <HomeView />;
    case 'curriculum':
    case 'programmes':
      return <CurriculumView />;
    case 'units':
    case 'classes':
      return <UnitsView />;
    case 'library':
      return <LibraryView />;
    case 'notes':
      return <NotesView />;
    case 'assessments':
      return <AssessmentsView />;
    case 'bank':
      return <BankView />;
    case 'solve':
      return <SolveView />;
    case 'research':
      return <ResearchView />;
    case 'knowledge':
      return <KnowledgeView />;
    case 'students':
      return <StudentsView />;
    case 'settings':
      return <SettingsView />;
    default:
      return (
        <div className="p-8 text-center text-muted">
          This page does not exist. <a className="text-accent underline underline-offset-2" href="#/">Go home</a>
        </div>
      );
  }
}

function JobsTray() {
  const jobs = useJobs();
  const [open, setOpen] = useState(false);
  if (!jobs.length) return null;
  const running = jobs.filter((j) => j.status === 'running');
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className={cx('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs', running.length ? 'bg-accent/15 text-accent' : 'bg-panel2 text-muted')}>
        {running.length ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
        {running.length ? `${running.length} AI task${running.length > 1 ? 's' : ''} running` : jobs.some((j) => j.status === 'paused') ? 'AI tasks paused' : 'AI tasks finished'}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-80 rounded-xl border border-line bg-panel p-3 shadow-2xl">
          {jobs.map((j) => (
            <div key={j.id} className="mb-3 last:mb-0">
              <div className="flex items-center justify-between gap-2 text-sm">
                <a href={j.link ? href(j.link) : undefined} className="truncate font-medium hover:text-accent">
                  {j.label}
                </a>
                {j.status === 'running' || j.status === 'paused' ? (
                  <span className="flex shrink-0 gap-2">
                    {j.status === 'paused' && (
                      <button className="text-xs text-accent hover:underline" onClick={() => resumeJob(j.id)}>
                        Try now
                      </button>
                    )}
                    <button className="text-xs text-muted hover:text-bad" onClick={() => cancelJob(j.id)}>
                      Stop
                    </button>
                  </span>
                ) : (
                  <button className="text-xs text-muted hover:text-ink" onClick={() => dismissJob(j.id)}>
                    Dismiss
                  </button>
                )}
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-panel2">
                <div className="h-full bg-accent" style={{ width: `${j.total ? (j.done / j.total) * 100 : 100}%` }} />
              </div>
              <div className="mt-0.5 truncate text-[11px] text-muted">
                {j.done}/{j.total} · {j.message}
                {j.errors.length > 0 && <span className="text-bad"> · {j.errors.length} problem(s)</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const onResize = (l: () => void) => {
  window.addEventListener('resize', l);
  return () => window.removeEventListener('resize', l);
};
const useWidth = () => useSyncExternalStore(onResize, () => window.innerWidth, () => 1280);

function Shell() {
  const route = useRoute();
  const ws = useWorkspace();
  const saveError = useSaveError();
  const [menu, setMenu] = useState(false);
  const active = '/' + (route.parts[0] ?? '');
  const isActive = (to: string) => (to === '/' ? active === '/' : active === to || (to === '/units' && active === '/classes') || (to === '/curriculum' && active === '/programmes'));

  useEffect(() => {
    setMenu(false);
  }, [route.path]);

  useTheme(ws.settings.theme);
  useHistoryKeys();
  const prefs = usePrefs();
  const width = useWidth();
  const wide = width >= 1024;
  const treeOpen = wide && (prefs.treeOpen ?? (width >= 1280 && ws.units.length > 0));
  const inspectorOpen = prefs.inspectorOpen ?? width >= 1536;
  const sideBySide = width >= 1280;
  // Over the page (tablets), the inspector closes when the tutor moves on.
  const overlayPath = useRef(route.path);
  useEffect(() => {
    if (overlayPath.current !== route.path && !sideBySide && getPrefs().inspectorOpen) setPrefs({ inspectorOpen: null });
    overlayPath.current = route.path;
  }, [route.path, sideBySide]);
  const iconBtn = 'rounded-md p-1.5 hover:bg-panel2';

  /** With the unit tree open the menu shrinks to icons. */
  const navList = (slim: boolean) => (
    <nav aria-label="Main" className={cx('flex flex-col gap-0.5', slim ? 'p-2' : 'p-3')}>
      {NAV.map((item, i) => {
        const Icon = item.icon;
        const showGroup = item.group && item.group !== NAV[i - 1]?.group;
        return (
          <React.Fragment key={item.to}>
            {showGroup && slim && <hr className="mx-1 my-1" />}
            {showGroup && !slim && <div className="mt-3 px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{item.group}</div>}
            <a
              href={href(item.to)}
              aria-current={isActive(item.to) ? 'page' : undefined}
              title={slim ? item.label : undefined}
              className={cx('flex items-center gap-2.5 rounded-lg py-2 text-sm transition', slim ? 'justify-center px-2' : 'px-3', isActive(item.to) ? 'bg-accent/15 font-medium text-accent' : 'text-ink/85 hover:bg-panel2')}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className={slim ? 'sr-only' : undefined}>{item.label}</span>
            </a>
          </React.Fragment>
        );
      })}
    </nav>
  );

  return (
    <div className="flex h-full">
      <aside className={cx('no-print hidden shrink-0 flex-col border-r border-line bg-panel lg:flex', treeOpen ? 'w-14' : 'w-60')}>
        <a href="#/" className={cx('flex items-center gap-2 border-b border-line py-4 no-underline', treeOpen ? 'justify-center' : 'px-5')}>
          <Sparkles className="h-5 w-5 shrink-0 text-accent" />
          <div className={treeOpen ? 'sr-only' : undefined}>
            <div className="font-bold leading-tight">Deep Tutor Pro</div>
            <div className="text-[10px] text-muted">Version {APP_VERSION}</div>
          </div>
        </a>
        <div className="flex-1 overflow-y-auto">{navList(treeOpen)}</div>
      </aside>
      {treeOpen && (
        <aside aria-label="Curriculum tree" id="unit-tree" className="no-print w-64 shrink-0 overflow-y-auto border-r border-line bg-panel">
          <UnitTree />
        </aside>
      )}

      {menu && (
        <div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setMenu(false)}>
          <aside className="h-full w-72 overflow-y-auto border-r border-line bg-panel" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <span className="font-bold">Deep Tutor Pro</span>
              <button aria-label="Close menu" onClick={() => setMenu(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>
            {navList(false)}
            <div className="border-t border-line">
              <UnitTree />
            </div>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print flex items-center gap-2 border-b border-line bg-panel/80 px-3 py-2 backdrop-blur sm:px-5">
          <button aria-label="Open menu" className="rounded-md p-1.5 hover:bg-panel2 lg:hidden" onClick={() => setMenu(true)}>
            <Menu className="h-5 w-5" />
          </button>
          <button type="button" aria-label="Curriculum tree" aria-expanded={treeOpen} aria-controls="unit-tree" title="Programmes, units and topics" onClick={() => setPrefs({ treeOpen: !treeOpen })} className={cx(iconBtn, 'hidden lg:block', treeOpen && 'text-accent')}>
            <PanelLeft className="h-5 w-5" />
          </button>
          <span className="truncate text-sm font-semibold sm:block lg:hidden">Deep Tutor Pro</span>
          <button
            onClick={() => window.dispatchEvent(new Event('dtp-open-palette'))}
            className="hidden min-w-0 max-w-[16rem] flex-1 items-center gap-2 rounded-lg border border-line bg-panel2 px-3 py-1.5 text-left text-sm text-muted hover:text-ink md:flex"
            aria-label="Search everything (Ctrl+K)"
          >
            <Search className="h-4 w-4" />
            <span className="flex-1">Search…</span>
            <kbd className="rounded border border-line px-1.5 text-[11px]">Ctrl K</kbd>
          </button>
          <button onClick={() => window.dispatchEvent(new Event('dtp-open-palette'))} className="rounded-md p-1.5 hover:bg-panel2 md:hidden" aria-label="Search everything">
            <Search className="h-5 w-5" />
          </button>
          <div className="ml-auto flex items-center gap-2">
            <JobsTray />
            <StoragePill />
            <CloudPill />
            <button type="button" aria-label="Sources and AI copilot" aria-expanded={inspectorOpen} aria-controls="inspector" title="Sources and AI copilot" onClick={() => setPrefs({ inspectorOpen: !inspectorOpen })} className={cx(iconBtn, 'hidden md:block', inspectorOpen && 'text-accent')}>
              <PanelRight className="h-5 w-5" />
            </button>
          </div>
        </header>
        <PathBar />
        {saveError && <div className="no-print border-b border-bad/40 bg-bad/10 px-4 py-2 text-sm text-bad">{saveError}</div>}
        <UpdateBanner />
        <main className="flex-1 overflow-y-auto pb-20 lg:pb-0" id="main">
          <ErrorBoundary resetKey={route.path}>
            <Suspense fallback={<div className="p-8"><Spinner label="Loading…" /></div>}>{routeView(route.parts[0])}</Suspense>
          </ErrorBoundary>
        </main>
        {!wide && active !== '/solve' && <CameraButton />}
        <nav aria-label="Quick" className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-panel lg:hidden">
          {NAV.filter((n) => MOBILE_NAV.includes(n.to)).map((item) => {
            const Icon = item.icon;
            return (
              <a key={item.to} href={href(item.to)} className={cx('flex flex-col items-center gap-0.5 py-2 text-[10px]', isActive(item.to) ? 'text-accent' : 'text-muted')}>
                <Icon className="h-5 w-5" />
                {item.short ?? item.label}
              </a>
            );
          })}
        </nav>
      </div>
      {inspectorOpen && width >= 768 && (
        <aside id="inspector" aria-label="Sources and AI copilot" className={cx('no-print w-80 border-l border-line bg-panel', sideBySide ? 'shrink-0' : 'fixed inset-y-0 right-0 z-40 shadow-2xl')}>
          <Inspector onClose={() => setPrefs({ inspectorOpen: false })} />
        </aside>
      )}
      <ConflictDialog />
      <CommandPalette />
    </div>
  );
}

export function App() {
  const [ready, setReady] = useState(store.isLoaded());
  const [error, setError] = useState('');
  const storage = useSyncExternalStore(onStorageState, storageState, storageState);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!(await loadWorkspace())) return; // StorageGate explains and offers a way on
        await loadSession();
        if (cancelled) return;
        setReady(true);
        void restoreJobs();
        await adoptCookieSession();
        onSessionChanged();
      } catch (err) {
        setError((err as Error).message || String(err));
      }
    })();
    const off = onSession((s) => {
      onSessionChanged();
      if (s) resumeJobs();
    });
    const online = () => store.isLoaded() && void runSync();
    window.addEventListener('online', online);
    const timer = setInterval(() => {
      if (store.isLoaded() && document.visibilityState === 'visible' && store.get().settings.autoSync) void runSync();
    }, 5 * 60_000);
    return () => {
      cancelled = true;
      off();
      window.removeEventListener('online', online);
      clearInterval(timer);
    };
  }, []);

  if (storage.status === 'busy')
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="font-semibold">Deep Tutor Pro is open in another tab or window.</p>
        <p className="max-w-md text-sm text-muted">Your workspace can be used in one place at a time, so that no edit is overwritten. The other tab saves its work before this one takes over.</p>
        <Button variant="primary" onClick={takeOver}>Use it here</Button>
      </div>
    );
  if (storage.status === 'failed')
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="font-semibold">Deep Tutor Pro could not open its storage.</p>
        <p className="max-w-md text-sm text-muted">Your work is still on this device, but its database did not open ({storage.reason}). Close other copies of the app, make sure the device has free space, then try again.</p>
        <Button onClick={() => location.reload()}>Try again</Button>
      </div>
    );
  if (error)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="font-semibold">Deep Tutor Pro could not open its storage.</p>
        <p className="max-w-md text-sm text-muted">{error}</p>
        <Button onClick={() => location.reload()}>Try again</Button>
      </div>
    );
  if (!ready)
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label="Opening your workspace…" />
      </div>
    );
  return (
    <UiProvider>
      <ContextMenuProvider>
        <Shell />
      </ContextMenuProvider>
    </UiProvider>
  );
}
