import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, History, Redo2, TriangleAlert, Undo2, Upload } from 'lucide-react';
import type { CellValue, ClassGroup, SpecialMark, Student, Unit } from '../lib/model';
import { buildXlsx, fileName, readXlsxRows, saveBlob } from '../lib/exporters';
import { borderline, cellText, latestAttempt, parseCell, rank, scoresFor, SPECIAL_LABEL, stats, validateBands, validateComponents } from '../lib/grading';
import { approveResults, isLocked, publishResults, resultOf, resultText, schemeOf } from '../lib/results';
import { applyCells, cellKey, emptyHistory, invert, parseClipboard, planPaste, record, type CellChange, type PastePlan } from '../lib/marksheet';
import { parseCsv } from '../lib/roster';
import { sortUnits } from '../lib/curriculum';
import { fullName, unitLabel } from '../lib/workspace';
import { navigate, useRoute } from '../state/router';
import { remove, store, update, useWorkspace } from '../state/store';
import { formatDate, plural } from '../state/helpers';
import { bandCounts, ColumnChart, MeterList } from '../ui/Charts';
import { useContextMenu } from '../ui/ContextMenu';
import { studentMenu } from '../ui/menus';
import { MarkLog } from '../ui/MarkLog';
import { StudentLink } from '../ui/previews';
import { A, Badge, Button, Card, Empty, Field, FileButton, Input, LinkButton, Modal, Page, Select, Stat, cx, useAction, useUi } from '../ui/kit';
import { UnitOptions } from '../ui/ScopeFilter';
import { unitTerm } from '../lib/scope';
import { useAuditGate } from './AuditDialog';

export function unitsForClass(units: Unit[], cls: ClassGroup): Unit[] {
  return sortUnits(units.filter((u) => u.year === cls.year && (!cls.programmeId || !u.programmeId || u.programmeId === cls.programmeId)));
}

/** The marks of one unit for a class, edited like a spreadsheet. */
export default function MarksView({ classId }: { classId: string }) {
  const ws = useWorkspace();
  const route = useRoute();
  const { toast, confirm } = useUi();
  const { busy, run } = useAction();
  const cls = ws.classes.find((c) => c.id === classId);
  const units = cls ? unitsForClass(ws.units, cls) : [];
  const allUnits = sortUnits(ws.units);
  const unitId = route.query.get('unit') ?? units[0]?.id ?? '';
  const unit = ws.units.find((u) => u.id === unitId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [single, setSingle] = useState(() => window.matchMedia('(max-width: 639px)').matches);
  const [at, setAt] = useState(0);
  const [mapping, setMapping] = useState<{ head: string[]; body: string[][]; regCol: number; cols: number[] } | null>(null);
  const sheet = ws.results.find((r) => r.classId === classId && r.unitId === unitId);
  const scheme = sheet?.grading ?? schemeOf(ws.settings, unit);
  const { components, bands, passMark } = scheme;
  const [history, setHistory] = useState({ ...emptyHistory(), of: unitId });
  const grid = useRef<HTMLDivElement>(null);
  const stepRef = useRef<(from: 'undo' | 'redo') => void>(() => undefined);
  const openMenu = useContextMenu();
  const [log, setLog] = useState(false);
  const gate = useAuditGate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      const which = key === 'y' || (key === 'z' && e.shiftKey) ? 'redo' : key === 'z' ? 'undo' : null;
      const field = (e.target as HTMLElement).closest<HTMLElement>('input,textarea,select');
      // Text being typed keeps its own undo; so do fields outside the sheet and open dialogs.
      if (!which || (field && (!field.dataset.cell || field.dataset.editing === 'true')) || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      stepRef.current(which);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const students = useMemo(() => (cls ? ws.students.filter((s) => s.classId === cls.id).sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)) : []), [ws.students, cls]);
  if (!cls)
    return (
      <Page title="Class not found" back={{ to: '/students', label: 'Students' }}>
        <Empty title="This class was deleted." />
      </Page>
    );
  const results = unit ? students.map((s) => ({ s, r: resultOf(ws, s.id, unit) })) : [];
  const ranks = rank(results.map((x) => ({ id: x.s.id, value: x.r.weighted })));
  const st = stats(results.map((x) => x.r.weighted), passMark);
  const setupIssues = [...validateComponents(components), ...validateBands(bands, passMark)];

  // The first sitting, the resits there are, and one more.
  const sittings = Math.min(9, Math.max(1, ...students.map((s) => latestAttempt(ws.marks, s.id, unitId))) + 1);
  const sitting = Math.min(sittings, Math.max(1, Number(route.query.get('sitting')) || 1));
  const editing = `${unitId}#${sitting}`;
  const locked = (studentId: string) => isLocked(store.get(), studentId, unitId, sitting);
  const allLocked = students.length > 0 && students.every((s) => isLocked(ws, s.id, unitId, sitting));
  const write = (changes: CellChange[]) => update((w) => ({ ...w, marks: applyCells(w.marks, unitId, changes, undefined, { attempt: sitting, year: cls.academicYear || w.settings.academicYear }) }));
  const steps = history.of === editing ? history : { ...emptyHistory(), of: editing };
  const current = (studentId: string, componentId: string) => scoresFor(store.get().marks, studentId, unitId, sitting)[componentId] ?? null;
  const setErrorsFor = (cells: CellChange[], add: Record<string, string> = {}) =>
    setErrors((e) => {
      const next = { ...e, ...add };
      for (const c of cells) delete next[`${unitId}|${cellKey(c.studentId, c.componentId)}`];
      return next;
    });
  /** Save cell changes as one step that can be undone. */
  const commit = (changes: CellChange[]) => {
    if (!changes.length) return;
    write(changes);
    setHistory({ ...record(steps, changes), of: editing });
    setErrorsFor(changes);
  };
  const setScore = (studentId: string, componentId: string, input: string) => {
    const comp = components.find((c) => c.id === componentId)!;
    if (locked(studentId)) return;
    const parsed = parseCell(input, comp.maxScore);
    const cell = { studentId, componentId, before: current(studentId, componentId), after: parsed.ok ? parsed.value : null };
    if (!parsed.ok) setErrorsFor([], { [`${unitId}|${cellKey(studentId, componentId)}`]: parsed.error });
    else if (cell.before === cell.after) setErrorsFor([cell]);
    else commit([cell]);
  };
  const step = (from: 'undo' | 'redo') => {
    const last = steps[from][steps[from].length - 1];
    if (!last) return;
    const back = invert(last, current).filter((c) => !locked(c.studentId));
    write(back);
    setErrorsFor(back);
    const rest = steps[from].slice(0, -1);
    setHistory(from === 'undo' ? { of: editing, undo: rest, redo: [...steps.redo, back] } : { of: editing, undo: [...steps.undo, back], redo: rest });
    if (back.length < last.length) toast(`${plural(last.length - back.length, 'cell')} changed since then and kept its new mark`, 'info');
  };
  stepRef.current = step;

  const report = (plan: PastePlan, verb: string) => {
    commit(plan.changes);
    if (Object.keys(plan.errors).length) setErrorsFor([], Object.fromEntries(Object.entries(plan.errors).map(([k, v]) => [`${unitId}|${k}`, v])));
    const refused = Object.keys(plan.errors).length;
    const notes = [refused ? `${plural(refused, 'cell')} refused (shown in red)` : '', plan.outside ? `${plural(plan.outside, 'cell')} outside the sheet ignored` : ''].filter(Boolean);
    toast([`${plural(plan.changes.length, 'mark')} ${verb}`, ...notes].join(' · '), refused || plan.outside ? 'info' : 'good');
  };

  /** Focus a cell; false when it is beyond the sheet. */
  const focusCell = (row: number, col: number): boolean => {
    const el = grid.current?.querySelector<HTMLInputElement>(`[data-cell="${row}:${col}"]`);
    el?.focus();
    return !!el;
  };
  const cellKeys = (e: React.KeyboardEvent<HTMLInputElement>, row: number, col: number, editing: boolean) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const cols = components.length;
    // While a mark is being typed, left and right move the text cursor.
    const to = {
      ArrowUp: [row - 1, col],
      ArrowDown: [row + 1, col],
      ArrowLeft: editing ? null : [row, col - 1],
      ArrowRight: editing ? null : [row, col + 1],
      Enter: [row + (e.shiftKey ? -1 : 1), col],
      Tab: e.shiftKey ? (col ? [row, col - 1] : [row - 1, cols - 1]) : col < cols - 1 ? [row, col + 1] : [row + 1, 0],
    }[e.key];
    if (!to) return;
    const moved = focusCell(to[0], to[1]);
    // Tab leaves the sheet from its first and last cell, so the keyboard is never trapped.
    if (moved || e.key !== 'Tab') e.preventDefault();
    if (!moved && e.key === 'Enter') e.currentTarget.blur();
  };

  const exportSheet = () =>
    run('export', async () => {
      if (!unit) return;
      const blob = await buildXlsx([
        {
          name: unit.code || 'Marks',
          columns: [
            { header: 'Reg No', key: 'reg', width: 18 },
            { header: 'Name', key: 'name', width: 28 },
            ...components.map((c) => ({ header: `${c.name} (/${c.maxScore})`, key: c.id, width: 14 })),
            { header: 'Final %', key: 'final' },
            { header: 'Grade', key: 'grade' },
            { header: 'Remark', key: 'remark', width: 16 },
            { header: 'Position', key: 'pos' },
          ],
          rows: results.map(({ s, r }) => ({ reg: s.regNo, name: fullName(s), ...Object.fromEntries(components.map((c) => [c.id, typeof r.scores[c.id] === 'string' ? cellText(r.scores[c.id]) : (r.scores[c.id] ?? '')])), final: r.weighted ?? (r.state === 'none' ? '' : resultText(r)), grade: r.grade, remark: r.remark, pos: ranks[s.id] })),
          notes: [
            `${unitLabel(unit)} — ${cls.name}, ${cls.academicYear || ws.settings.academicYear}`,
            `Weights: ${components.map((c) => `${c.name} ${c.weight}%`).join(', ')}. Pass mark ${passMark}%.`,
            `Class mean ${st.mean ?? '—'}, median ${st.median ?? '—'}, pass rate ${st.passRate ?? '—'}%.`,
          ],
        },
      ]);
      const res = await saveBlob(blob, fileName(`${unit.code || unit.title} ${cls.name} marks`, 'xlsx'));
      if (res.saved) toast(`Saved ${res.name}`);
    });

  const importSheet = (file: File) =>
    run('import', async () => {
      if (!unit) return;
      const rows = /\.xlsx?$/i.test(file.name) ? await readXlsxRows(file) : parseCsv(await file.text());
      const [head, ...body] = rows;
      if (!head) throw new Error('The file is empty.');
      const regCol = head.findIndex((h) => /reg|adm|index/i.test(h));
      if (regCol < 0) throw new Error('The sheet needs a “Reg No” column to match students.');
      const cols = components.map((c) => head.findIndex((h, i) => i !== regCol && h.trim().toLowerCase().startsWith(c.name.toLowerCase())));
      // A component without a column of its own: the tutor says which one it is.
      if (cols.some((c) => c < 0)) setMapping({ head, body, regCol, cols });
      else importRows(body, regCol, cols);
    });
  const importRows = (body: string[][], regCol: number, colFor: number[]) => {
      const rowOf = new Map(body.map((r) => [(r[regCol] ?? '').trim().toLowerCase(), r]));
      rowOf.delete('');
      const listed = students.filter((s) => s.regNo.trim() && rowOf.has(s.regNo.trim().toLowerCase()));
      if (!listed.length) throw new Error('No registration number in the file matches a student of this class.');
      const block = listed.map((s) => colFor.map((col) => (col < 0 ? '' : (rowOf.get(s.regNo.trim().toLowerCase())![col] ?? ''))));
      report(planPaste(block, { row: 0, col: 0 }, listed.map((s) => s.id), components, current, locked), 'imported');
  };


  const approve = () =>
    unit &&
    gate.check({ students, units: [unit] }, async () => {
      const open = results.filter((x) => x.r.state === 'progress').length;
      if (!(await confirm(`Approve the results of ${plural(students.length, 'student')}?`, { ok: 'Approve', detail: `The marks become read-only.${open ? ` ${plural(open, 'student')} still without a final mark: unlock the results to add what is missing.` : ''}` }))) return;
      update((w) => approveResults(w, cls, unit, students));
    });

  return (
    <Page
      back={{ to: `/students/class/${cls.id}`, label: cls.name }}
      title="Marks sheet"
      subtitle={
        <>
          {cls.name} · {cls.academicYear || ws.settings.academicYear} · weights: {components.map((c) => `${c.name} ${c.weight}%`).join(', ')} · <A to="/settings" query={{ tab: 'grading' }}>change</A>
        </>
      }
      actions={
        unit && (
          <>
            <FileButton accept=".xlsx,.csv" icon={<Upload className="h-4 w-4" />} onFiles={(f) => void importSheet(f[0])} disabled={busy === 'import' || allLocked}>
              Import
            </FileButton>
            <Button icon={<Undo2 className="h-4 w-4" />} disabled={!steps.undo.length} title="Undo (Ctrl+Z)" onClick={() => step('undo')}>
              Undo
            </Button>
            <Button icon={<Redo2 className="h-4 w-4" />} disabled={!steps.redo.length} title="Redo (Ctrl+Y)" onClick={() => step('redo')}>
              Redo
            </Button>
            <Button icon={<Download className="h-4 w-4" />} busy={busy === 'export'} onClick={() => gate.check({ students, units: [unit] }, () => void exportSheet())}>
              Export Excel
            </Button>
            <Button icon={<History className="h-4 w-4" />} onClick={() => setLog(true)}>
              Changes
            </Button>
          </>
        )
      }
    >
      {gate.dialog}
      {log && unit && <MarkLog cls={cls} unit={unit} onClose={() => setLog(false)} />}
      {setupIssues.length > 0 && (
        <ul className="mb-4 space-y-1 rounded-lg bg-warn/10 p-3 text-xs text-warn">
          {setupIssues.map((i) => (
            <li key={i.message}>{i.message}</li>
          ))}
        </ul>
      )}
      {mapping && (
        <Modal
          open
          onClose={() => setMapping(null)}
          title="Which columns are the marks?"
          footer={
            <>
              <Button onClick={() => setMapping(null)}>Cancel</Button>
              <Button
                variant="primary"
                disabled={mapping.cols.every((c) => c < 0)}
                onClick={() => {
                  setMapping(null);
                  void run('import', async () => importRows(mapping.body, mapping.regCol, mapping.cols));
                }}
              >
                Import marks
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-sm text-muted">Some assessments have no column with the same name in this file. Choose their column, or leave them out.</p>
            {components.map((c, i) => (
              <Field key={c.id} label={`${c.name} (out of ${c.maxScore})`}>
                <Select value={mapping.cols[i]} onChange={(e) => setMapping({ ...mapping, cols: mapping.cols.map((x, j) => (j === i ? Number(e.target.value) : x)) })}>
                  <option value={-1}>Not in this file</option>
                  {mapping.head.map((h, j) => j !== mapping.regCol && <option key={j} value={j}>{h || `Column ${j + 1}`}</option>)}
                </Select>
              </Field>
            ))}
          </div>
        </Modal>
      )}
      <div className="mb-4 grid max-w-3xl gap-3 sm:grid-cols-[2fr_1fr]">
        <Field label="Course unit">
          <Select value={unitId} onChange={(e) => navigate(`/students/class/${cls.id}/marks`, { unit: e.target.value }, true)}>
            <UnitOptions units={units} />
            <optgroup label="Other units">
              {allUnits
                .filter((u) => !units.includes(u))
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {unitTerm(u)} · {unitLabel(u)}
                  </option>
                ))}
            </optgroup>
          </Select>
        </Field>
        <Field label="Sitting">
          <Select value={sitting} onChange={(e) => navigate(`/students/class/${cls.id}/marks`, { unit: unitId, ...(e.target.value === '1' ? {} : { sitting: e.target.value }) }, true)}>
            {Array.from({ length: sittings }, (_, i) => (
              <option key={i} value={i + 1}>
                {i ? `Resit ${i}` : 'First sitting'}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {unit && students.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel p-3 text-sm">
          {sheet ? (
            <>
              <Badge tone="good">{sheet.status === 'published' ? 'Published' : 'Approved'}</Badge>
              <span className="min-w-0 flex-1 text-muted">
                {formatDate(sheet.publishedAt ?? sheet.createdAt)}
                {sheet.approvedBy ? ` by ${sheet.approvedBy}` : ''}. These marks are read-only and keep the grading of that day.
              </span>
              {sheet.status === 'approved' && (
                <Button size="sm" onClick={() => update((w) => publishResults(w, sheet.id))} title="Note that students have been given these results. Nothing is sent.">
                  Mark as published
                </Button>
              )}
              {results.some((x) => !x.r.approved && x.r.state !== 'none') && (
                <Button size="sm" variant="primary" onClick={approve}>
                  Approve again
                </Button>
              )}
              <Button
                size="sm"
                onClick={async () => {
                  if (!(await confirm('Unlock these results?', { ok: 'Unlock', detail: `The marks can be changed again, and are graded with today’s grading settings until you approve them.${sheet.status === 'published' ? ' Students already have the published results.' : ''}` }))) return;
                  remove('results', sheet.id);
                }}
              >
                Unlock
              </Button>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 text-muted">Not approved yet. Approving locks the marks, and later grading changes leave them alone.</span>
              <Button size="sm" variant="primary" disabled={!results.some((x) => x.r.state !== 'none')} onClick={approve}>
                Approve results
              </Button>
            </>
          )}
          <Button size="sm" className="sm:hidden" onClick={() => setSingle(!single)}>
            {single ? 'Show the whole sheet' : 'One student at a time'}
          </Button>
        </div>
      )}
      {!unit ? (
        <Empty title="No course units">Add units for this year first.</Empty>
      ) : students.length === 0 ? (
        <Empty title="No students in this class" action={<LinkButton to={`/students/class/${cls.id}`} variant="primary">Add students</LinkButton>} />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            <Stat label="Marked" value={`${st.count}/${students.length}`} />
            <Stat label="Mean" value={st.mean ?? '—'} />
            <Stat label="Median" value={st.median ?? '—'} />
            <Stat label="Highest" value={st.max ?? '—'} />
            <Stat label="Lowest" value={st.min ?? '—'} />
            <Stat label="Pass rate" value={st.passRate === null ? '—' : `${st.passRate}%`} />
          </div>
          {st.count > 0 && (
            <div className="mb-4 grid gap-4 lg:grid-cols-3">
              <Card title="Distribution of final marks" className="lg:col-span-2">
                <ColumnChart
                  ariaLabel="Number of students in each 10-mark band"
                  data={bandCounts(results.map((x) => x.r.weighted).filter((v): v is number => v !== null))}
                  reference={{ atIndex: passMark / 10, label: `Pass ${passMark}%` }}
                />
              </Card>
              <Card title="Class average by component">
                <MeterList
                  ariaLabel="Class average for each assessment component, as a percentage of its maximum"
                  rows={components.map((c) => {
                    const vals = results.map((x) => x.r.scores[c.id]).filter((v): v is number => v !== null && v !== undefined);
                    if (!vals.length) return { id: c.id, label: `${c.name} (none marked)`, value: 0, valueText: 'No marks yet', detail: 'No marks entered for this component yet' };
                    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
                    return { id: c.id, label: `${c.name} (${vals.length} marked)`, value: (avg / c.maxScore) * 100, detail: `Average ${Math.round(avg * 10) / 10} of ${c.maxScore}` };
                  })}
                />
              </Card>
            </div>
          )}
          {single && (
            <OneStudent
              key={editing}
              students={students}
              at={Math.min(at, students.length - 1)}
              go={setAt}
              components={components}
              value={(s, c) => scoresFor(ws.marks, s, unitId, sitting)[c]}
              locked={(s) => isLocked(ws, s, unitId, sitting)}
              error={(s, c) => errors[`${unitId}|${cellKey(s, c)}`]}
              onCommit={setScore}
              result={(s) => resultText(resultOf(ws, s, unit))}
            />
          )}
          {!single && <div className="overflow-x-auto rounded-xl border border-line" ref={grid}>
            <table aria-label={`Marks for ${unitLabel(unit)}`} className="w-full min-w-[720px] text-sm">
              <thead className="bg-panel2 text-left text-xs text-muted">
                <tr>
                  <th className="sticky left-0 bg-panel2 p-2">Student</th>
                  {components.map((c) => (
                    <th key={c.id} className="p-2">
                      {c.name}
                      <div className="font-normal">
                        /{c.maxScore} · {c.weight}%
                      </div>
                    </th>
                  ))}
                  <th className="p-2">Final %</th>
                  <th className="p-2">Grade</th>
                  <th className="p-2">Pos.</th>
                  <th className="p-2">Check</th>
                </tr>
              </thead>
              <tbody>
                {results.map(({ s, r }, row) => {
                  const own = scoresFor(ws.marks, s.id, unitId, sitting);
                  const near = r.complete ? borderline(r.weighted, passMark) : null;
                  return (
                  <tr key={s.id} className="border-t border-line" onContextMenu={(e) => openMenu(e, studentMenu(s), fullName(s))}>
                    <td className="sticky left-0 bg-panel p-2">
                      <StudentLink student={s} />
                      <div className="font-mono text-[11px] text-muted">{s.regNo}</div>
                    </td>
                    {components.map((c, col) => (
                      <td key={c.id} className="p-1.5 align-top">
                        <ScoreInput
                          key={editing}
                          readOnly={isLocked(ws, s.id, unitId, sitting)}
                          cell={`${row}:${col}`}
                          value={own[c.id]}
                          label={`${c.name} for ${fullName(s)}`}
                          error={errors[`${unitId}|${cellKey(s.id, c.id)}`]}
                          missing={sitting === 1 && r.state === 'progress' && c.weight > 0}
                          onCommit={(v) => setScore(s.id, c.id, v)}
                          onReset={() => setErrorsFor([{ studentId: s.id, componentId: c.id, before: null, after: null }])}
                          onKey={(e, editing) => cellKeys(e, row, col, editing)}
                          onPasteBlock={(text) => report(planPaste(parseClipboard(text), { row, col }, students.map((x) => x.id), components, current, locked), 'pasted')}
                        />
                      </td>
                    ))}
                    <td className={cx('p-2 font-semibold', r.passed === false && 'text-bad')}>{r.weighted ?? <span className="text-xs font-normal text-muted">{resultText(r)}</span>}</td>
                    <td className="p-2">{r.grade ? <span title={r.remark}>{r.grade}</span> : '—'}</td>
                    <td className="p-2">{ranks[s.id] ?? '—'}</td>
                    <td className="p-2">
                      {near && (
                        <Badge tone="warn" title={near === 'below' ? `Within 2% below the pass mark of ${passMark}%` : `Passed by 2% or less (pass mark ${passMark}%)`}>
                          {near === 'below' ? 'Borderline fail' : 'Borderline pass'}
                        </Badge>
                      )}
                      {r.state === 'progress' && <Badge title="No final mark or grade until every component is marked">In progress</Badge>}
                      {r.state === 'withheld' && <Badge tone="warn">Withheld</Badge>}
                      {r.resit && <Badge title={r.capped ? `Held at the pass mark of ${passMark}% after a resit` : 'The latest sitting counts'}>{r.capped ? 'Resit, capped' : 'Resit'}</Badge>}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>}
          <p className="mt-2 text-xs text-muted">Marks save as you leave each cell. Move with the arrow keys, Tab and Enter; Esc takes back what you typed; paste rows straight from Excel with Ctrl+V. Type ABS for absent (counts as 0), EX for exempt or WH to withhold the result. Empty cells mean “not yet marked”: there is no final mark until every component has one, and empty pasted cells leave the mark as it was.</p>
        </>
      )}
    </Page>
  );
}


function ScoreInput({ cell, value, readOnly, onCommit, onReset, onKey, onPasteBlock, label, error, missing }: { cell: string; value: CellValue | undefined; readOnly: boolean; onCommit: (v: string) => void; onReset: () => void; onKey: (e: React.KeyboardEvent<HTMLInputElement>, editing: boolean) => void; onPasteBlock: (text: string) => void; label: string; error?: string; missing: boolean }) {
  const text = cellText(value);
  const [draft, setDraft] = useState(text);
  const [last, setLast] = useState(text);
  if (text !== last) {
    setLast(text);
    setDraft(text);
  }
  const editing = draft !== text;
  const input = useRef<HTMLInputElement>(null);
  // Leaving the page with a mark half typed still saves it.
  const pending = useRef<(() => void) | null>(null);
  pending.current = editing && !error ? () => onCommit(draft) : null;
  useEffect(() => () => pending.current?.(), []);
  const empty = missing && text === '' && !editing;
  return (
    <div>
      <div className="relative w-20">
        <input
          ref={input}
          data-cell={cell}
          data-editing={editing}
          aria-label={label}
          aria-invalid={!!error}
          readOnly={readOnly}
          title={readOnly ? 'Approved: unlock the results to change this' : undefined}
          inputMode="decimal"
          autoComplete="off"
          value={draft}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => editing && onCommit(draft)}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text/plain');
            if (!/[\t\n]/.test(pasted.replace(/\r?\n$/, ''))) return; // one value: an ordinary paste
            e.preventDefault();
            if (readOnly) return;
            setDraft(text);
            onPasteBlock(pasted);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setDraft(text);
              onReset();
              requestAnimationFrame(() => input.current?.select());
            } else if (e.key === 'Delete' && !editing && text && !readOnly) {
              e.preventDefault();
              onCommit('');
            } else onKey(e, editing);
          }}
          className={cx('w-full rounded-md border bg-panel2 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40', error ? 'border-bad pr-6' : empty ? 'border-dashed border-warn' : 'border-line', readOnly && 'opacity-70')}
        />
        {error && <TriangleAlert aria-hidden className="pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-bad" />}
      </div>
      {error && <div className="mt-0.5 max-w-28 text-[11px] text-bad">{error}</div>}
    </div>
  );
}

/** The sheet on a phone: every mark of one student under each other. */
function OneStudent({ students, at, go, components, value, locked, error, onCommit, result }: { students: Student[]; at: number; go: (i: number) => void; components: { id: string; name: string; maxScore: number }[]; value: (studentId: string, componentId: string) => CellValue | undefined; locked: (studentId: string) => boolean; error: (studentId: string, componentId: string) => string | undefined; onCommit: (studentId: string, componentId: string, v: string) => void; result: (studentId: string) => string }) {
  const s = students[at];
  const closed = locked(s.id);
  return (
    <Card title={`${at + 1} of ${students.length}`}>
      <Field label="Student">
        <Select value={at} onChange={(e) => go(Number(e.target.value))}>
          {students.map((x, i) => (
            <option key={x.id} value={i}>
              {fullName(x)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="mt-3 space-y-3">
        {components.map((c) => {
          const v = value(s.id, c.id);
          const special = typeof v === 'string' ? v : '';
          return (
            <div key={c.id} className="grid grid-cols-2 items-end gap-2">
              <Field label={`${c.name} (out of ${c.maxScore})`} error={error(s.id, c.id)}>
                <Input key={`${s.id}|${cellText(v)}`} aria-label={`${c.name} for ${fullName(s)}`} inputMode="decimal" disabled={closed || !!special} defaultValue={special ? '' : cellText(v)} onBlur={(e) => e.target.value !== (special ? '' : cellText(v)) && onCommit(s.id, c.id, e.target.value)} />
              </Field>
              <Select aria-label={`${c.name}: scored, absent, exempt or withheld`} disabled={closed} value={special} onChange={(e) => onCommit(s.id, c.id, e.target.value ? SPECIAL_LABEL[e.target.value as SpecialMark].short : '')}>
                <option value="">Score</option>
                {(Object.keys(SPECIAL_LABEL) as SpecialMark[]).map((k) => (
                  <option key={k} value={k}>
                    {SPECIAL_LABEL[k].label}
                  </option>
                ))}
              </Select>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-sm">
        Result: <strong>{result(s.id)}</strong>
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button disabled={!at} onClick={() => go(at - 1)}>
          Previous
        </Button>
        <Button variant="primary" disabled={at >= students.length - 1} onClick={() => go(at + 1)}>
          Next student
        </Button>
      </div>
    </Card>
  );
}
