import { inPractice } from '../lib/profiles';
import { overdue } from '../lib/handins';
import { useSyncExternalStore } from 'react';
import { ArrowRight, CalendarPlus, CheckCircle2, ClipboardList, FilePenLine, FileText, GraduationCap, KeyRound, LockKeyhole, MessageSquare, Save, ScanText, Users, Inbox } from 'lucide-react';
import type { Workspace } from '../lib/model';
import { classesOf, termsOf } from '../lib/scope';
import { useWorkspace } from '../state/store';
import { keySource, onKey } from '../lib/ai/key';
import { needsOutline, sortUnits } from '../lib/curriculum';
import { unitLabel } from '../lib/workspace';
import { href } from '../state/router';
import { A, Card, Page, Progress } from '../ui/kit';
import { NextLessons } from '../ui/NextLessons';
import { useCloudSession } from '../ui/Cloud';
import { backupDue, useLastBackup } from '../state/backups';
import { SHARED_DAILY } from '../state/steward';
import { canLock } from '../lib/pin';
import { hasPin } from '../state/lock';
import { today } from '../lib/timetable';
import { SupportPointer } from '../ui/SupportPointer';
import { RecordPrompt } from '../ui/Record';
import { AskBar } from '../ui/AskBar';
import { Guide } from '../ui/Guide';
import { completionOf } from '../state/completion';
import { useAutopilot } from '../state/autopilot';
import { AutopilotCard } from '../ui/Autopilot';
import { StewardCard } from '../ui/StewardCard';
import { usePrefs, writesAlone, type DevicePrefs } from '../lib/prefs';
import { CompletionCard, overallLabel } from '../ui/Completion';
import { formatDate, plural } from '../state/helpers';

interface Step {
  icon: typeof FilePenLine;
  title: string;
  detail: string;
  to: string;
  action: string;
}

/** What to do next, worked out from the workspace (most useful first). */
export function nextSteps(ws: Workspace, { hasKey, sharedKey = false, backup = '', autoAi = 'off', open = false }: { hasKey: boolean; /** Only the built-in key. */ sharedKey?: boolean; backup?: '' | 'never' | 'old'; autoAi?: DevicePrefs['autoAi']; /** Students, and nothing that protects them. */ open?: boolean }): Step[] {
  const steps: Step[] = [];
  const covered = coveredTopics(ws);
  if (!ws.programmes.length && !ws.units.length)
    steps.push({ icon: GraduationCap, title: 'Import your curriculum', detail: 'Upload the curriculum or teacher’s guide; classes, units, outlines and contact hours are built from it.', to: '/curriculum?import=1', action: 'Import' });
  if (!hasKey) steps.push({ icon: KeyRound, title: 'Add a free Google key', detail: 'This copy of the app has no built-in key. The assistant needs one; everything else works without it.', to: '/settings?tab=ai', action: 'Add' });
  if (backup) steps.push({ icon: Save, title: 'Save a backup', detail: `${backup === 'never' ? 'There is no backup yet.' : 'Something changed since the last one.'} ${ws.students.length ? 'Students and marks are only on this device and would be lost with it.' : 'It keeps your work safe if this device is lost.'}`, to: '/settings?tab=data', action: 'Save' });
  if (open) steps.push({ icon: LockKeyhole, title: 'Protect your students’ records', detail: 'Anyone who uses this device can open them. A PIN or password locks this account and encrypts students and marks.', to: '/settings?tab=accounts', action: 'Set a PIN' });
  const lastDay = ws.lessons.reduce((d, l) => (l.until > d ? l.until : d), '');
  if (lastDay && lastDay < today()) steps.push({ icon: CalendarPlus, title: 'Start the new semester', detail: 'All lessons in your timetable are over. Use them again with new dates.', to: '/timetable?semester=new', action: 'Start it' });
  const [late] = overdue(ws);
  if (late) steps.push({ icon: Inbox, title: `${plural(late.missing.length, 'student')} did not hand in “${late.paper.title}”`, detail: `It was due on ${late.paper.due}. Tick what came in since, or give more time.`, to: `/assessments/${late.paper.id}/handin`, action: 'Open hand-ins' });
  const pending = ws.units.filter(needsOutline);
  const byItself = hasKey && autoAi !== 'off'; // then it needs no reminder
  if (pending.length && !byItself) {
    const p = ws.programmes.find((x) => x.id === pending[0].programmeId);
    steps.push({ icon: ScanText, title: `Finish reading ${plural(pending.length, 'unit outline')}`, detail: 'Topics, contact hours and learning objectives have not been extracted yet.', to: p ? `/programmes/${p.id}` : '/units', action: 'Open' });
  }
  const suggested = ws.units.filter((u) => u.outlineSuggested);
  if (suggested.length) steps.push({ icon: CheckCircle2, title: `Check ${plural(suggested.length, 'suggested outline')}`, detail: 'The curriculum lists no topics for these units, so the app suggested them.', to: `/units/${suggested[0].id}`, action: 'Check' });
  const gaps = sortUnits(ws.units)
    .map((u) => ({ u, missing: u.topics.filter((t) => !covered.has(t.id)).length }))
    .filter((x) => x.missing > 0);
  if (gaps.length && !(byItself && writesAlone(autoAi))) {
    const g = gaps[0];
    steps.push({ icon: FileText, title: `Write notes for ${g.u.code || g.u.title}`, detail: `${plural(g.missing, 'topic')} in this unit ${g.missing === 1 ? 'has' : 'have'} no lecture notes${gaps.length > 1 ? `; ${plural(gaps.length - 1, 'other unit')} too` : ''}.`, to: `/units/${g.u.id}?tab=notes`, action: 'Write' });
  }
  const updates = ws.notes.filter((n) => n.proposal);
  if (updates.length) steps.push({ icon: FilePenLine, title: `Look at ${plural(updates.length, 'proposed update')}`, detail: 'New references or advances online add to notes you approved or edited.', to: `/notes/${updates[0].id}`, action: 'Review' });
  const draftPapers = ws.papers.filter((p) => p.status === 'draft');
  if (draftPapers.length) steps.push({ icon: ClipboardList, title: `Review ${plural(draftPapers.length, 'draft paper')}`, detail: 'Check the questions and marking scheme, then approve as final.', to: `/assessments/${draftPapers[0].id}`, action: 'Review' });
  const draftNotes = ws.notes.filter((n) => n.status === 'draft');
  if (draftNotes.length) steps.push({ icon: CheckCircle2, title: `Approve ${plural(draftNotes.length, 'draft note')}`, detail: 'They stay marked as drafts on exports until you approve them.', to: `/notes/${draftNotes[0].id}`, action: 'Review' });
  if (ws.classes.length && !ws.students.length) steps.push({ icon: Users, title: 'Add your students', detail: 'Import a class list from Excel or CSV, or add students one by one.', to: `/students/class/${ws.classes[0].id}`, action: 'Add' });
  const toWrite = gaps.reduce((n, g) => n + g.missing, 0);
  if (sharedKey && toWrite > SHARED_DAILY) steps.push({ icon: KeyRound, title: 'Go faster with your own key', detail: `${toWrite} topics have no notes yet. The built-in key is shared by everybody; your own is free and takes two minutes.`, to: '/settings?tab=ai&key=1', action: 'Show me how' });
  return steps.slice(0, 4);
}

/** Ids of the topics that have at least one lecture note. */
const coveredTopics = (ws: Workspace) => new Set(ws.notes.map((n) => n.topicId));

export default function Home() {
  const ws = useWorkspace();
  const source = useSyncExternalStore(onKey, keySource, keySource);
  const { autoAi, backupDays } = usePrefs();
  const last = useLastBackup();
  const backup = backupDue(ws, last, backupDays, !!useCloudSession());
  const steps = nextSteps(ws, { hasKey: source !== 'none', sharedKey: source === 'built-in', backup: inPractice() ? '' : backup, autoAi, open: !inPractice() && ws.students.length > 0 && canLock() && !hasPin() });
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const greeting = ws.settings.tutorName ? `Welcome back, ${ws.settings.tutorName}` : 'Welcome to Deep Tutor Pro';
  const unitsById = new Map(ws.units.map((u) => [u.id, u]));
  const recent = [
    ...ws.notes.map((n) => ({ id: n.id, kind: 'note' as const, title: n.title, sub: unitsById.get(n.unitId) ? unitLabel(unitsById.get(n.unitId)!) : 'Lecture notes', at: n.updatedAt, to: `/notes/${n.id}` })),
    ...ws.papers.map((p) => ({ id: p.id, kind: 'paper' as const, title: p.title, sub: p.status === 'final' ? 'Approved paper' : 'Draft paper', at: p.updatedAt, to: `/assessments/${p.id}` })),
    ...ws.chats.map((c) => ({ id: c.id, kind: 'chat' as const, title: c.title, sub: c.kind === 'solve' ? 'Worked solution' : 'Chat', at: c.updatedAt, to: c.kind === 'solve' ? `/solve/${c.id}` : `/research/${c.kind === 'research' ? 'research' : 'chat'}?chat=${c.id}` })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6);
  const empty = !ws.units.length;
  const adding = useAutopilot().items.length > 0;
  const terms = termsOf(ws, ws.units);
  const complete = completionOf(ws);
  const kindIcon = { note: FileText, paper: ClipboardList, chat: MessageSquare };

  return (
    <Page title={greeting} subtitle={`${today}${ws.settings.institution ? ` · ${ws.settings.institution}` : ''}`}>
      <AskBar ws={ws} />
      {/* Until there is something to teach, the first steps are what matters. */}
      {empty && <Guide ws={ws} needsKey={source === 'none'} />}
      {(empty || adding) && <AutopilotCard />}
      <NextLessons />
      <RecordPrompt />
      <section className="mb-6" aria-labelledby="next-steps">
        <h2 id="next-steps" className="mb-2 text-sm font-semibold text-muted">
          What needs you
        </h2>
        {steps.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-good/40 bg-good/10 p-4 text-sm">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-good" />
            All caught up: every topic has notes and every draft is approved.
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {steps.map((s) => {
              const Icon = s.icon;
              return (
                <li key={s.title}>
                  <a href={`#${s.to}`} className="group flex h-full gap-3 rounded-xl border border-line bg-panel p-4 transition hover:border-accent">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{s.title}</span>
                      <span className="mt-0.5 block text-sm text-muted">{s.detail}</span>
                      <span className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-accent">
                        {s.action} <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
                      </span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <SupportPointer />
      {!empty && <Guide ws={ws} needsKey={source === 'none'} />}
      {!empty && !adding && <AutopilotCard />}
      {terms.length > 0 && (
        <section className="mb-6" aria-labelledby="terms">
          <h2 id="terms" className="mb-2 text-sm font-semibold text-muted">
            Your semesters
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {terms.map((t) => {
              const [programme, year, semester] = t.key.split('|');
              const classes = classesOf(ws, Number(year), programme || undefined).filter((c) => !c.semester || semester === '0' || c.semester === Number(semester));
              const students = ws.students.filter((s) => classes.some((c) => c.id === s.classId)).length;
              return (
                <li key={t.key} className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
                  <a href={href('/units', { year, ...(semester === '0' ? {} : { semester }), ...(programme ? { programme } : {}) })} className="hover:text-accent">
                    <span className="block font-semibold">{t.title}</span>
                    <span className="block text-sm text-muted">{plural(t.units.length, 'unit')}</span>
                  </a>
                  <Progress value={complete(t.units).overall} label={overallLabel(complete(t.units))} />
                  {classes.length > 0 && (
                    <A to={classes.length === 1 ? `/students/class/${classes[0].id}` : '/students'} className="mt-auto text-sm">
                      {students ? plural(students, 'student') : 'Add students'}
                    </A>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <StewardCard />
      <CompletionCard units={ws.units} />
      <Card title="Recent work">
        {recent.length === 0 ? (
          <p className="text-sm text-muted">Notes, papers and conversations appear here.</p>
        ) : (
          <ul className="space-y-1">
            {recent.map((r) => {
              const Icon = kindIcon[r.kind];
              return (
                <li key={`${r.kind}-${r.id}`}>
                  <a href={`#${r.to}`} className="flex items-start gap-2.5 rounded-lg p-2 hover:bg-panel2">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm">{r.title}</span>
                      <span className="block truncate text-xs text-muted">
                        {r.sub} · {formatDate(r.at)}
                      </span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </Page>
  );
}
