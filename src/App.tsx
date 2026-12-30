import { isNativeApp } from './lib/exportFormats';
import React, { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BookOpen, CalendarDays, ChartColumn, ClipboardList, FileText, GraduationCap, Home, Library, ListChecks, Menu, MessageCircle, PanelLeft, PanelRight, Search, Settings as SettingsIcon, Share2, Table2, Trash2, Users, X } from 'lucide-react';
import { useRoute, href } from './state/router';
import { loadBackups } from './state/backups';
import { afterLoad, useLocked, watchIdle } from './state/lock';
import { loadSharing } from './state/sharing';
import { LockScreen } from './ui/Lock';
import { startCloud } from './state/cloudSync';
import { endSplash } from './ui/splash';
import { loadWorkspace, store, useSaveError, useWorkspace } from './state/store';
import { onStorageState, storageState, takeOver } from './lib/db';
import { loadKey, onKey } from './lib/ai/key';
import { Button, Spinner, UiProvider, cx } from './ui/kit';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { UpdateBanner } from './ui/UpdateBanner';
import { CommandPalette } from './ui/CommandPalette';
import { CameraButton } from './ui/CameraButton';
import { ContextMenuProvider } from './ui/ContextMenu';
import { Inspector } from './ui/Inspector';
import { AiPill, PathBar, StoragePill, useHistoryKeys } from './ui/StatusBar';
import { UnitTree } from './ui/UnitTree';
import { useTheme } from './ui/theme';
import { dropOriginals } from './lib/originals';
import { getPrefs, setPrefs, usePrefs } from './lib/prefs';
import './state/curriculumJobs';
import './state/autopilot';
import './state/assistant';
import './state/books';
import './state/create';
import './state/freshness';
import './state/followUp';
import { loadReviews } from './state/reviews';
import { startSteward } from './state/steward';
import { DropAnywhere } from './ui/Autopilot';
import { restoreJobs, resumeJobs } from './state/jobs';
import { startAutoBackups } from './state/autoBackup';
import { startReminders } from './state/reminders';
import { clearPractice, fillPractice } from './state/practice';
import { startUpdates } from './state/updates';
import { inPractice } from './lib/profiles';
import { PracticeBar } from './ui/PracticeBar';
import { startTidying } from './state/tidy';
import { AccountMenu } from './ui/Accounts';
import { Activity } from './ui/Activity';
import { WindowButtons } from './ui/WindowButtons';

const HomeView = lazy(() => import('./views/Home'));
const CurriculumView = lazy(() => import('./views/Curriculum'));
const UnitsView = lazy(() => import('./views/Units'));
const LibraryView = lazy(() => import('./views/Library'));
const NotesView = lazy(() => import('./views/Notes'));
const AssessmentsView = lazy(() => import('./views/Assessments'));
const BankView = lazy(() => import('./views/Bank'));
const SolveView = lazy(() => import('./views/Solve'));
const ResearchView = lazy(() => import('./views/Research'));
const StudentsView = lazy(() => import('./views/Students'));
const TimetableView = lazy(() => import('./views/Timetable'));
const SchemeView = lazy(() => import('./views/Scheme'));
const TeachView = lazy(() => import('./views/Teach'));
const DepartmentView = lazy(() => import('./views/Department'));
const ShareView = lazy(() => import('./views/Share'));
const BinView = lazy(() => import('./views/Bin'));
const SettingsView = lazy(() => import('./views/Settings'));

import { APP_VERSION } from './lib/version';

const NAV: { to: string; label: string; short?: string; icon: typeof Home; group: string }[] = [
  { to: '/', label: 'Home', icon: Home, group: '' },
  { to: '/research', label: 'Assistant', icon: MessageCircle, group: '' },
  { to: '/timetable', label: 'Timetable', icon: CalendarDays, group: 'Courses' },
  { to: '/curriculum', label: 'Curriculum', icon: GraduationCap, group: 'Courses' },
  { to: '/units', label: 'Classes & units', short: 'Units', icon: BookOpen, group: 'Courses' },
  { to: '/scheme', label: 'Schemes & lesson plans', short: 'Schemes', icon: Table2, group: 'Courses' },
  { to: '/library', label: 'Reference library', short: 'Library', icon: Library, group: 'Courses' },
  { to: '/notes', label: 'Lecture notes', short: 'Notes', icon: FileText, group: 'Create' },
  { to: '/bank', label: 'Question bank', icon: ListChecks, group: 'Create' },
  { to: '/assessments', label: 'Exams & coursework', short: 'Exams', icon: ClipboardList, group: 'Create' },
  { to: '/students', label: 'Students & marks', short: 'Students', icon: Users, group: 'Students' },
  { to: '/department', label: 'Department overview', short: 'Overview', icon: ChartColumn, group: 'Students' },
  { to: '/share', label: 'Share', icon: Share2, group: 'App' },
  { to: '/bin', label: 'Recycle bin', short: 'Bin', icon: Trash2, group: 'App' },
  { to: '/settings', label: 'Settings', icon: SettingsIcon, group: 'App' },
];

const MOBILE_NAV = ['/', '/research', '/units', '/library', '/notes'];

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
    case 'students':
      return <StudentsView />;
    case 'timetable':
      return <TimetableView />;
    case 'scheme':
      return <SchemeView />;
    case 'teach':
      return <TeachView />;
    case 'department':
      return <DepartmentView />;
    case 'share':
      return <ShareView />;
    case 'bin':
      return <BinView />;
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
  const isActive = (to: string) => (to === '/' ? active === '/' : active === to || (to === '/research' && active === '/solve') || (to === '/units' && active === '/classes') || (to === '/curriculum' && active === '/programmes'));

  useEffect(() => {
    setMenu(false);
  }, [route.path]);

  useTheme(ws.settings.theme);
  useHistoryKeys();
  const prefs = usePrefs();
  const width = useWidth();
  const wide = width >= 1024;
  // Larger text leaves less room, as if the window were smaller.
  const scaled = (width * 100) / prefs.textSize;
  const treeOpen = wide && (prefs.treeOpen ?? (scaled >= 1280 && ws.units.length > 0));
  const inspectorOpen = prefs.inspectorOpen ?? scaled >= 1536;
  const sideBySide = scaled >= 1280;
  // Over the page (tablets), the inspector closes when the tutor moves on.
  const overlayPath = useRef(route.path);
  useEffect(() => {
    if (overlayPath.current !== route.path && !sideBySide && getPrefs().inspectorOpen) setPrefs({ inspectorOpen: null });
    overlayPath.current = route.path;
  }, [route.path, sideBySide]);
  const iconBtn = 'rounded-md p-1.5 hover:bg-panel2';

  /** With the unit tree open the menu is narrower, with shorter names. */
  const navList = (slim: boolean) => (
    <nav aria-label="Main" className={cx('flex flex-col gap-0.5', slim ? 'p-2' : 'p-3')}>
      {NAV.map((item, i) => {
        const Icon = item.icon;
        const showGroup = item.group && item.group !== NAV[i - 1]?.group;
        return (
          <React.Fragment key={item.to}>
            {showGroup && slim && <hr className="mx-1 my-1" />}
            {showGroup && !slim && <div className="mt-3 px-3 pb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-muted">{item.group}</div>}
            <a
              href={href(item.to)}
              aria-current={isActive(item.to) ? 'page' : undefined}
              title={slim ? item.label : undefined}
              aria-label={slim ? item.label : undefined}
              className={cx('flex items-center gap-2.5 rounded-lg py-2 text-sm transition', slim ? 'px-2' : 'px-3', isActive(item.to) ? 'bg-accent/15 font-medium text-accent' : 'text-ink/85 hover:bg-panel2')}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className={slim ? 'truncate' : undefined}>{(slim && item.short) || item.label}</span>
            </a>
          </React.Fragment>
        );
      })}
    </nav>
  );

  return (
    <div className="flex h-full">
      <aside className={cx('no-print hidden shrink-0 flex-col border-r border-line bg-panel lg:flex', treeOpen ? 'w-40' : 'w-60')}>
        <a href="#/" className={cx('flex items-center gap-2 border-b border-line py-4 no-underline', treeOpen ? 'px-4' : 'px-5')}>
          <GraduationCap className="h-5 w-5 shrink-0 text-accent" />
          <div>
            <div className={cx('font-bold leading-tight', treeOpen && 'text-sm')}>Deep Tutor Pro</div>
            <div className="text-[0.6875rem] text-muted">Version {APP_VERSION}</div>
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
              <span className="font-serif text-lg font-semibold">Deep Tutor Pro</span>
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
            <kbd className="rounded border border-line px-1.5 text-[0.6875rem]">Ctrl K</kbd>
          </button>
          <button onClick={() => window.dispatchEvent(new Event('dtp-open-palette'))} className="rounded-md p-1.5 hover:bg-panel2 md:hidden" aria-label="Search everything">
            <Search className="h-5 w-5" />
          </button>
          {!wide && active !== '/solve' && <CameraButton />}
          <div className="ml-auto flex items-center gap-2">
            <Activity />
            <StoragePill room={!wide || scaled - (treeOpen ? 416 : 240) >= 700} />
            <AiPill room={scaled >= 350} />
            <AccountMenu />
            <button type="button" aria-label="Sources and questions" aria-expanded={inspectorOpen} aria-controls="inspector" title="Sources and questions" onClick={() => setPrefs({ inspectorOpen: !inspectorOpen })} className={cx(iconBtn, 'hidden md:block', inspectorOpen && 'text-accent')}>
              <PanelRight className="h-5 w-5" />
            </button>
            <WindowButtons />
          </div>
        </header>
        <PathBar />
        {saveError && <div className="no-print border-b border-bad/40 bg-bad/10 px-4 py-2 text-sm text-bad">{saveError}</div>}
        <PracticeBar />
        <UpdateBanner />
        <main className="flex-1 overflow-y-auto pb-20 lg:pb-0" id="main">
          <ErrorBoundary resetKey={route.path}>
            <Suspense fallback={<div className="p-8"><Spinner label="Loading…" /></div>}>{routeView(route.parts[0])}</Suspense>
          </ErrorBoundary>
        </main>
        <nav aria-label="Quick" className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-panel lg:hidden">
          {NAV.filter((n) => MOBILE_NAV.includes(n.to)).map((item) => {
            const Icon = item.icon;
            return (
              <a key={item.to} href={href(item.to)} className={cx('flex flex-col items-center gap-0.5 py-2 text-[0.6875rem]', isActive(item.to) ? 'text-accent' : 'text-muted')}>
                <Icon className="h-5 w-5" />
                {item.short ?? item.label}
              </a>
            );
          })}
        </nav>
      </div>
      {inspectorOpen && width >= 768 && (
        <aside id="inspector" aria-label="Sources and questions" className={cx('no-print w-80 border-l border-line bg-panel', sideBySide ? 'shrink-0' : 'fixed inset-y-0 right-0 z-40 shadow-2xl')}>
          <Inspector onClose={() => setPrefs({ inspectorOpen: false })} />
        </aside>
      )}
      <CommandPalette />
      <DropAnywhere />
    </div>
  );
}

export function App() {
  const [ready, setReady] = useState(store.isLoaded());
  const [error, setError] = useState('');
  const storage = useSyncExternalStore(onStorageState, storageState, storageState);
  const locked = useLocked();
  // Nothing of a locked account is read before its PIN was given.
  const [opened, setOpened] = useState(!locked);
  useEffect(() => {
    if (!locked) setOpened(true);
  }, [locked]);
  useEffect(() => {
    // A new version of the Android app that gets as far as the lock screen works.
    if (!opened) return void (isNativeApp() && import('./state/androidUpdate').then((a) => a.confirmUpdate()).catch(() => undefined));
    let cancelled = false;
    (async () => {
      try {
        if (!(await loadWorkspace())) return; // StorageGate explains and offers a way on
        await afterLoad();
        await fillPractice();
        await Promise.all([loadKey(), loadBackups(), loadSharing(), loadReviews()]);
        if (cancelled) return;
        setReady(true);
        startTidying();
        // Files of documents that are gone for good, also from the recycle bin.
        const { references, trash } = store.get();
        void dropOriginals(new Set([...references, ...trash.flatMap((x) => x.items.references ?? [])].map((r) => r.id))).catch(() => undefined);
        watchIdle();
        startUpdates();
        // Practising touches nothing outside: no cloud, no backups, nothing written by itself.
        if (inPractice()) return void restoreJobs();
        void clearPractice().catch(() => undefined);
        startAutoBackups();
        startReminders();
        // AI works by itself only after the first look at the cloud copy, so that
        // it does not write what another device has written already.
        const compared = Promise.race([startCloud().catch(() => undefined), new Promise((r) => setTimeout(r, 20_000))]);
        void Promise.all([restoreJobs(), compared]).then(startSteward);
      } catch (err) {
        setError((err as Error).message || String(err));
      }
    })();
    const off = onKey(resumeJobs);
    return () => {
      cancelled = true;
      off();
    };
  }, [opened]);

  const problem = storage.status === 'busy' || storage.status === 'failed' || !!error;
  useEffect(() => {
    if (ready || problem || locked) endSplash(problem || locked);
  }, [ready, problem, locked]);

  if (!opened) return <LockScreen />;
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
      {locked && <LockScreen />}
      {/* Kept while locked, so that running work and open forms are not lost. */}
      <div className="h-full" hidden={locked} inert={locked}>
        <ContextMenuProvider>
          <Shell />
        </ContextMenuProvider>
      </div>
    </UiProvider>
  );
}
