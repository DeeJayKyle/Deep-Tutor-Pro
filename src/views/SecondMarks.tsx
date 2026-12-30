import { useMemo, useState } from 'react';
import { AlertTriangle, Download, Trash2, Upload, Users } from 'lucide-react';
import { fileName, saveBlob } from '../lib/exporters';
import type { Paper, SecondMarking } from '../lib/model';
import { fmt, numbered, paperMarks } from '../lib/papers';
import { isLocked } from '../lib/results';
import { compareMarks, decide, newSecondMarking, pickScripts, requestFile } from '../lib/secondMarks';
import { fullName, now } from '../lib/workspace';
import { formatDate, plural } from '../state/helpers';
import { takeReview } from '../state/reviews';
import { navigate } from '../state/router';
import { patch, remove, undoable, upsert, useWorkspace } from '../state/store';
import { useBinned } from '../ui/binned';
import { useMarkingPlace } from '../ui/MarkingPlace';
import { MarkQuestion } from '../ui/MarkQuestion';
import { Badge, Button, Card, Checkbox, Empty, Field, FileButton, Input, Modal, Page, Select, cx, useAction, useUi } from '../ui/kit';

const COUNTS = [5, 10, 15, 20, 30];

/** Some scripts are marked by a colleague as well; where the two are far apart, the tutor decides. */
export function SecondMarks({ id }: { id: string }) {
  const ws = useWorkspace();
  const paper = ws.papers.find((p) => p.id === id);
  const { unit, students, at, pickers } = useMarkingPlace(paper);
  const [count, setCount] = useState(5);
  const [tolerance, setTolerance] = useState(10);
  const [by, setBy] = useState('');
  const { toast } = useUi();
  const picked = useMemo(() => (paper && unit ? pickScripts(ws, paper, at, students.filter((s) => !isLocked(ws, s.id, unit.id)).map((s) => s.id), count) : []), [ws, paper, unit, at, students, count]);
  if (!paper || !unit)
    return (
      <Page title="Second marker" back={{ to: '/assessments', label: 'Assessments' }}>
        <Empty title={paper ? 'This paper has no course unit, so marks cannot be kept for it.' : 'This paper was deleted.'} />
      </Page>
    );
  const list = ws.second.filter((m) => m.paperId === paper.id);
  return (
    <Page back={{ to: `/assessments/${id}`, label: paper.title }} title="Second marker" subtitle="A colleague marks some of the scripts as well, without seeing your marks. You decide what counts where the two differ.">
      {list.map((m) => (
        <Marking key={m.id} m={m} paper={paper} />
      ))}
      <Card title={list.length ? 'Another round' : 'Choose the scripts'}>
        {pickers}
        <div className="grid max-w-3xl gap-3 sm:grid-cols-3">
          <Field label="How many scripts" hint="Spread from the best to the weakest">
            <Select value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {COUNTS.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </Select>
          </Field>
          <Field label="Marks may differ by" hint={`${fmt(Math.round(paperMarks(paper) * tolerance) / 100)} of ${fmt(paperMarks(paper))} marks`}>
            <Select value={tolerance} onChange={(e) => setTolerance(Number(e.target.value))}>
              {[5, 10, 15, 20].map((n) => (
                <option key={n} value={n}>
                  {n}%
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Second marker">
            <Input value={by} maxLength={100} placeholder="Name of your colleague" onChange={(e) => setBy(e.target.value)} />
          </Field>
        </div>
        <Button
          className="mt-4"
          variant="primary"
          icon={<Users className="h-4 w-4" />}
          disabled={!picked.length}
          onClick={() => {
            upsert('second', newSecondMarking(at, picked, by, tolerance));
            toast(`${plural(picked.length, 'script')} chosen`);
          }}
        >
          Choose {picked.length ? plural(picked.length, 'script') : 'scripts'}
        </Button>
        {!picked.length && <p className="mt-2 text-sm text-muted">Mark some scripts by question first (“Marks and analysis by question”, or “Mark by guide”). Only fully marked scripts can be chosen.</p>}
      </Card>
    </Page>
  );
}

function Marking({ m, paper }: { m: SecondMarking; paper: Paper }) {
  const ws = useWorkspace();
  const { run, busy } = useAction();
  const { toast, confirm } = useUi();
  const binned = useBinned();
  const [here, setHere] = useState(false);
  const [names, setNames] = useState(true);
  const rows = compareMarks(ws, paper, m);
  const back = rows.filter((r) => r.second !== null);
  const far = back.filter((r) => r.far && !r.decided).length;
  const who = new Map(ws.students.map((s) => [s.id, s]));
  const choose = (no: number, how: 'first' | 'second' | 'middle') => {
    const undo = undoable((w) => decide(w, m.id, no, how));
    toast(`Script ${no}: ${how === 'first' ? 'your mark counts' : how === 'second' ? 'the second mark counts' : 'the middle of both counts'}`, 'good', { label: 'Undo', run: undo });
  };
  return (
    <Card
      className="mb-5"
      title={`${plural(m.scripts.length, 'script')} for ${m.by || 'a colleague'}`}
      actions={
        <Button
          size="sm"
          variant="ghost"
          aria-label="Delete this second marking"
          icon={<Trash2 className="h-3.5 w-3.5" />}
          onClick={async () => {
            if (!(await confirm('Delete this second marking?', { danger: true, ok: 'Delete', detail: 'The marks that count now stay as they are.' }))) return;
            remove('second', m.id);
            binned('The second marking');
          }}
        />
      }
    >
      <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm">
        <li>Write the script number on each script below, and cover the name.</li>
        <li>Give the scripts and the file to your colleague. The file has the paper and the numbers, but no names and none of your marks.</li>
        <li>Open the file they send back.</li>
      </ol>
      <div className="mb-4 flex flex-wrap gap-2">
        <Button
          icon={<Download className="h-4 w-4" />}
          busy={busy === 'file'}
          onClick={() =>
            void run('file', async () => {
              const res = await saveBlob(await requestFile(ws, paper, ws.units.find((u) => u.id === m.unitId), m), fileName(`${paper.title} second marker`, 'json'));
              if (res.saved) toast(`Saved as ${res.name}. Your colleague opens it under Share. The answers are in it.`);
            })
          }
        >
          File for the second marker
        </Button>
        <FileButton
          accept=".json,application/json"
          icon={<Upload className="h-4 w-4" />}
          onFiles={(f) =>
            void run('take', async () => {
              const got = await takeReview(f[0]);
              toast(got.message);
              navigate(got.path);
            })
          }
        >
          Open their marks
        </FileButton>
        <Button onClick={() => setHere(true)}>They mark on this device</Button>
      </div>
      <Checkbox checked={names} onChange={setNames} label="Show names" />
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="p-2">Script</th>
              <th className="p-2">Student</th>
              <th className="p-2 text-right">First</th>
              <th className="p-2 text-right">Second</th>
              <th className="p-2 text-right">Differ by</th>
              <th className="p-2">What counts</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const s = who.get(r.studentId);
              const locked = isLocked(ws, r.studentId, m.unitId);
              return (
                <tr key={r.no} className={cx('border-t border-line', r.far && !r.decided && 'bg-warn/10')}>
                  <td className="p-2 font-semibold">{r.no}</td>
                  <td className="p-2">{names ? (s ? fullName(s) : 'Deleted student') : '•••'}</td>
                  <td className="p-2 text-right tabular-nums">{fmt(r.first)}</td>
                  <td className="p-2 text-right tabular-nums">{r.second === null ? '–' : fmt(r.second)}</td>
                  <td className="p-2 text-right tabular-nums">
                    {r.second !== null && (r.far ? <Badge tone="warn">{fmt(Math.abs(r.gap))}</Badge> : fmt(Math.abs(r.gap)))}
                  </td>
                  <td className="p-2">
                    {r.second === null ? (
                      <span className="text-xs text-muted">Waiting</span>
                    ) : locked ? (
                      <span className="text-xs text-muted">Results approved</span>
                    ) : (
                      <span className="flex flex-wrap gap-1" role="group" aria-label={`Script ${r.no}: what counts`}>
                        {([['first', 'Mine'], ['second', 'Theirs'], ['middle', 'Middle']] as const).map(([how, label]) => (
                          <Button key={how} size="sm" variant={r.decided === how ? 'primary' : 'secondary'} aria-pressed={r.decided === how} onClick={() => choose(r.no, how)}>
                            {label}
                          </Button>
                        ))}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {back.length > 0 && (
        <p className={cx('mt-3 flex items-center gap-1.5 text-sm', far ? 'text-warn' : 'text-muted')}>
          {far > 0 && <AlertTriangle className="h-4 w-4 shrink-0" />}
          {far ? `${plural(far, 'script')} more than ${m.tolerance}% apart: look at ${far === 1 ? 'it' : 'them'} again and decide.` : `No open script is more than ${m.tolerance}% apart.`} Your marks count until you choose otherwise.
        </p>
      )}
      <p className="mt-1 text-xs text-muted">
        After a change, put the totals into the marks sheet again under “Marks and analysis by question”. Last change: {formatDate(m.updatedAt)}.
      </p>
      {here && (
        <Modal open wide onClose={() => setHere(false)} title="Second marks" footer={<Button variant="primary" onClick={() => setHere(false)}>Done</Button>}>
          <ScriptMarker
            paper={paper}
            scripts={m.scripts.map((s) => ({ no: s.no, items: s.items, done: !!s.decided }))}
            onMark={(no, items) => patch('second', m.id, { scripts: m.scripts.map((s) => (s.no === no && !s.decided ? { ...s, items } : s)), updatedAt: now() })}
          />
        </Modal>
      )}
    </Card>
  );
}

/** Marks for scripts known by their number only. */
export function ScriptMarker({ paper, scripts, onMark }: { paper: Paper; scripts: { no: number; items: Record<string, number>; done?: boolean }[]; onMark: (no: number, items: Record<string, number>) => void }) {
  const [no, setNo] = useState(scripts[0]?.no ?? 0);
  const [picks, setPicks] = useState<Record<string, number[]>>({});
  const script = scripts.find((s) => s.no === no) ?? scripts[0];
  if (!script) return null;
  return (
    <div>
      <Field label="Script" className="mb-4 max-w-xs">
        <Select value={script.no} onChange={(e) => setNo(Number(e.target.value))}>
          {scripts.map((s) => (
            <option key={s.no} value={s.no}>
              Script {s.no}
              {Object.keys(s.items).length ? ' ✓' : ''}
            </option>
          ))}
        </Select>
      </Field>
      {script.done && <p className="mb-3 text-sm text-muted">It was decided what counts for this script, so its second marks stay as they are.</p>}
      <div className="space-y-4">
        {numbered(paper).map(({ question: q, number }) => (
          <MarkQuestion
            key={`${script.no}|${q.id}`}
            q={q}
            number={number}
            locked={script.done}
            mark={script.items[q.id]}
            picks={picks[`${script.no}|${q.id}`]}
            onMark={(mark, chosen) => {
              if (chosen) setPicks((p) => ({ ...p, [`${script.no}|${q.id}`]: chosen }));
              const { [q.id]: _gone, ...rest } = script.items;
              onMark(script.no, mark === null ? rest : { ...rest, [q.id]: mark });
            }}
          />
        ))}
      </div>
    </div>
  );
}
