import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AArrowDown, AArrowUp, ChevronLeft, ChevronRight, ListChecks, Pause, Play, X } from 'lucide-react';
import { plainText } from '../lib/markdown';
import { schemeOf } from '../lib/scheme';
import { stepAt, teachParts } from '../lib/teach';
import { today } from '../lib/timetable';
import { setPrefs, usePrefs } from '../lib/prefs';
import { useRoute } from '../state/router';
import { useWorkspace } from '../state/store';
import { hasBegun, RecordDialog } from '../ui/Record';
import { Button, Empty, LinkButton, cx } from '../ui/kit';
import { Markdown } from '../ui/Markdown';

const SIZES = [0.9, 1.1, 1.35, 1.6, 1.9, 2.3];
const time = (seconds: number) => `${seconds < 0 ? '−' : ''}${Math.floor(Math.abs(seconds) / 60)}:${String(Math.floor(Math.abs(seconds) % 60)).padStart(2, '0')}`;

/** Notes for the class: full screen, large, one section at a time; the plan and a clock for the tutor. */
export default function TeachView() {
  const ws = useWorkspace();
  const { query } = useRoute();
  const { teachSize } = usePrefs();
  const unit = ws.units.find((u) => u.id === query.get('unit'));
  const lesson = useMemo(() => (unit && query.get('lesson') ? schemeOf(ws, unit, query.get('run') ?? undefined).lessons.find((l) => l.number === Number(query.get('lesson'))) : undefined), [ws, unit, query]);
  const notes = useMemo(() => {
    const id = query.get('note');
    if (id) return ws.notes.filter((n) => n.id === id);
    // One note for each topic, the approved one if there is one.
    return (lesson?.parts ?? []).flatMap((p) => {
      const own = ws.notes.filter((n) => n.unitId === unit!.id && n.topicId === p.topic.id && n.markdown.trim());
      return own.length ? [own.find((n) => n.status === 'final') ?? own[0]] : [];
    });
  }, [ws.notes, lesson, unit, query]);
  const parts = useMemo(() => notes.flatMap((n) => teachParts(n.markdown)), [notes]);
  const stages = lesson?.plan?.stages ?? [];
  const [at, setAt] = useState(0);
  const [panel, setPanel] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [running, setRunning] = useState(false);
  const [recording, setRecording] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const part = parts[Math.min(at, parts.length - 1)];
  const size = Math.min(SIZES.length - 1, Math.max(0, teachSize));

  const go = useCallback((n: number) => setAt((i) => Math.max(0, Math.min(parts.length - 1, i + n))), [parts.length]);
  useEffect(() => {
    if (page.current) page.current.scrollTop = 0;
  }, [at]);
  const close = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
  const session = lesson?.session;
  const finish = () => (session && !session.record && session.date <= today() && hasBegun(session) ? setRecording(true) : close());

  useEffect(() => {
    if (recording) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input,textarea,select')) return;
      const el = page.current;
      // Page keys, which presenter remotes send, show the rest of a long section first.
      const more = el && el.scrollTop + el.clientHeight < el.scrollHeight - 4;
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'PageDown' || (e.key === ' ' && !(e.target as HTMLElement).closest?.('button,a'))) more ? el.scrollBy({ top: el.clientHeight * 0.85 }) : go(1);
      else if (e.key === 'PageUp') el && el.scrollTop > 4 ? el.scrollBy({ top: -el.clientHeight * 0.85 }) : go(-1);
      else if (e.key === 'Escape') close();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, recording]);
  // The clock counts real time, also while the window is in the background.
  useEffect(() => {
    if (!running) return;
    const start = Date.now() - seconds * 1000;
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let off = false;
    const keep = () => {
      if (document.visibilityState === 'visible') void navigator.wakeLock?.request('screen').then((l) => (off ? void l.release() : (lock = l)), () => undefined);
    };
    keep();
    document.addEventListener('visibilitychange', keep);
    return () => {
      off = true;
      document.removeEventListener('visibilitychange', keep);
      void lock?.release();
    };
  }, []);

  if (!part)
    return (
      <div className="p-6">
        <Empty title="There are no notes to show yet" action={unit && <LinkButton to={`/units/${unit.id}`} query={{ tab: 'notes' }} variant="primary">Write notes</LinkButton>}>
          Teach mode shows the notes on the topics of a lesson.
        </Empty>
      </div>
    );
  const now = stepAt(stages, seconds);
  const tool = 'h-11 min-w-11 justify-center';
  return (
    <div role="dialog" aria-modal="true" aria-label="Teach" className="fixed inset-0 z-40 flex flex-col bg-panel text-ink">
      <div className="flex min-h-0 flex-1">
        <div ref={page} tabIndex={-1} className="min-w-0 flex-1 overflow-y-auto outline-none" data-teach>
          <div className="mx-auto max-w-6xl px-5 py-6 sm:px-10" style={{ zoom: SIZES[size] }}>
            <Markdown source={part.markdown} />
          </div>
        </div>
        {panel && stages.length > 0 && (
          <aside aria-label="My steps" className="absolute inset-x-0 bottom-16 z-10 max-h-[45vh] overflow-y-auto border-t border-line bg-panel2 p-4 text-sm sm:static sm:max-h-none sm:w-80 sm:border-l sm:border-t-0">
            <ol className="space-y-3">
              {stages.map((s, i) => (
                <li key={i} aria-current={i === now.index ? 'step' : undefined} className={cx('rounded-lg border p-3', i === now.index ? 'border-accent bg-panel' : 'border-line')}>
                  <p className="flex justify-between gap-2 font-medium">
                    <span>{s.title}</span>
                    <span className="shrink-0 tabular-nums">{i === now.index ? time(now.left) : `${s.minutes} min`}</span>
                  </p>
                  {s.tutor && <p className="mt-1 whitespace-pre-wrap">{s.tutor}</p>}
                  {s.learners && <p className="mt-1 whitespace-pre-wrap text-muted">Learners: {s.learners}</p>}
                </li>
              ))}
            </ol>
          </aside>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-1 border-t sm:gap-2 border-line bg-panel px-3 py-2">
        <Button className={tool} aria-label="Section before" icon={<ChevronLeft className="h-5 w-5" />} disabled={at === 0} onClick={() => go(-1)} />
        <Button className={tool} aria-label="Next section" icon={<ChevronRight className="h-5 w-5" />} disabled={at >= parts.length - 1} onClick={() => go(1)} />
        <span className="order-last w-full truncate text-sm text-muted sm:order-none sm:w-auto sm:flex-1" aria-live="polite">
          {at + 1} of {parts.length}
          {part.title && ` · ${plainText(part.title)}`}
        </span>
        <Button className={tool} aria-label="Smaller text" icon={<AArrowDown className="h-5 w-5" />} disabled={size === 0} onClick={() => setPrefs({ teachSize: size - 1 })} />
        <Button className={tool} aria-label="Larger text" icon={<AArrowUp className="h-5 w-5" />} disabled={size === SIZES.length - 1} onClick={() => setPrefs({ teachSize: size + 1 })} />
        <Button className={cx(tool, 'tabular-nums')} aria-label={running ? 'Stop the clock' : 'Start the clock'} icon={running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} onClick={() => setRunning(!running)}>
          {time(seconds)}
        </Button>
        {stages.length > 0 && (
          <Button className={tool} aria-label="My steps" aria-pressed={panel} title="The steps of your lesson plan. The class sees them too when the screen is shared." icon={<ListChecks className="h-5 w-5" />} onClick={() => setPanel(!panel)} />
        )}
        <Button className={cx(tool, 'ml-auto sm:ml-0')} aria-label="Finish" icon={<X className="h-4 w-4" />} onClick={finish}>
          <span className="hidden sm:inline">Finish</span>
        </Button>
      </footer>
      {recording && session && (
        <RecordDialog
          session={session}
          onClose={() => {
            setRecording(false);
            close();
          }}
        />
      )}
    </div>
  );
}
