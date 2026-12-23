import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Redo2, TriangleAlert, Undo2, Upload } from 'lucide-react';
import type { ClassGroup, Unit } from '../lib/model';
import { buildXlsx, fileName, readXlsxRows, saveBlob } from '../lib/exporters';
import { borderline, parseScore, rank, scoresFor, stats, unitResult, validateBands, validateComponents } from '../lib/grading';
import { applyCells, cellKey, emptyHistory, invert, parseClipboard, planPaste, record, type CellChange, type PastePlan } from '../lib/marksheet';
import { parseCsv } from '../lib/roster';
import { sortUnits } from '../lib/curriculum';
import { fullName, unitLabel } from '../lib/workspace';
import { navigate, useRoute } from '../state/router';
import { store, update, useWorkspace } from '../state/store';
import { plural } from '../state/helpers';
import { bandCounts, ColumnChart, MeterList } from '../ui/Charts';
import { useContextMenu } from '../ui/ContextMenu';
import { studentMenu } from '../ui/menus';
import { StudentLink } from '../ui/previews';
import { A, Badge, Button, Card, Empty, Field, FileButton, LinkButton, Page, Select, Stat, cx, useAction, useUi } from '../ui/kit';
import { useAuditGate } from './AuditDialog';

export function unitsForClass(units: Unit[], cls: ClassGroup): Unit[] {
  return sortUnits(units.filter((u) => u.year === cls.year && (!cls.programmeId || !u.programmeId || u.programmeId === cls.programmeId)));
}

/** The marks of one unit for a class, edited like a spreadsheet. */
export default function MarksView({ classId }: { classId: string }) {
  const ws = useWorkspace();
  const route = useRoute();
  const { toast } = useUi();
  const { busy, run } = useAction();
  const cls = ws.classes.find((c) => c.id === classId);
  const units = cls ? unitsForClass(ws.units, cls) : [];
  const allUnits = sortUnits(ws.units);
  const unitId = route.query.get('unit') ?? units[0]?.id ?? '';
  const unit = ws.units.find((u) => u.id === unitId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { components, bands, passMark } = ws.settings;
  const [history, setHistory] = useState({ ...emptyHistory(), of: unitId });
  const grid = useRef<HTMLDivElement>(null);
  const stepRef = useRef<(from: 'undo' | 'redo') => void>(() => undefined);
  const openMenu = useContextMenu();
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
  const unitMarks = ws.marks.filter((m) => m.unitId === unitId);
  const results = unit ? students.map((s) => ({ s, r: unitResult(unitMarks, s.id, unit.id, components, bands, passMark) })) : [];
  const ranks = rank(results.map((x) => ({ id: x.s.id, value: x.r.weighted })));
  const st = stats(results.map((x) => x.r.weighted), passMark);
  const setupIssues = [...validateComponents(components), ...validateBands(bands, passMark)];

  const steps = history.of === unitId ? history : { ...emptyHistory(), of: unitId };
  const current = (studentId: string, componentId: string) => scoresFor(store.get().marks, studentId, unitId)[componentId] ?? null;
  const setErrorsFor = (cells: CellChange[], add: Record<string, string> = {}) =>
    setErrors((e) => {
      const next = { ...e, ...add };
      for (const c of cells) delete next[`${unitId}|${cellKey(c.studentId, c.componentId)}`];
      return next;
    });
  /** Save cell changes as one step that can be undone. */
  const commit = (changes: CellChange[]) => {
    if (!changes.length) return;
    update((w) => ({ ...w, marks: applyCells(w.marks, unitId, changes) }));
    setHistory({ ...record(steps, changes), of: unitId });
    setErrorsFor(changes);
  };
  const setScore = (studentId: string, componentId: string, input: string) => {
    const comp = components.find((c) => c.id === componentId)!;
    const parsed = parseScore(input, comp.maxScore);
    const cell = { studentId, componentId, before: current(studentId, componentId), after: parsed.ok ? parsed.value : null };
    if (!parsed.ok) setErrorsFor([], { [`${unitId}|${cellKey(studentId, componentId)}`]: parsed.error });
    else if (cell.before === cell.after) setErrorsFor([cell]);
    else commit([cell]);
  };
  const step = (from: 'undo' | 'redo') => {
    const last = steps[from][steps[from].length - 1];
    if (!last) return;
    const back = invert(last, current);
    update((w) => ({ ...w, marks: applyCells(w.marks, unitId, back) }));
    setErrorsFor(back);
    const rest = steps[from].slice(0, -1);
    setHistory(from === 'undo' ? { of: unitId, undo: rest, redo: [...steps.redo, back] } : { of: unitId, undo: [...steps.undo, back], redo: rest });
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
          rows: results.map(({ s, r }) => ({ reg: s.regNo, name: fullName(s), ...Object.fromEntries(components.map((c) => [c.id, r.scores[c.id] ?? ''])), final: r.weighted, grade: r.grade, remark: r.remark, pos: ranks[s.id] })),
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
      const colFor = components.map((c) => head.findIndex((h) => h.toLowerCase().startsWith(c.name.toLowerCase())));
      const rowOf = new Map(body.map((r) => [(r[regCol] ?? '').trim().toLowerCase(), r]));
      rowOf.delete('');
      const listed = students.filter((s) => s.regNo.trim() && rowOf.has(s.regNo.trim().toLowerCase()));
      if (!listed.length) throw new Error('No registration number in the file matches a student of this class.');
      const block = listed.map((s) => colFor.map((col) => (col < 0 ? '' : (rowOf.get(s.regNo.trim().toLowerCase())![col] ?? ''))));
      report(planPaste(block, { row: 0, col: 0 }, listed.map((s) => s.id), components, current), 'imported');
    });

  return (
    <Page
      back={{ to: `/students/class/${cls.id}`, label: cls.name }}
      title="Marks sheet"
      subtitle={
        <>
          {cls.name} · {cls.academicYear || ws.settings.academicYear} · weights: {components.map((c) => `${c.name} ${c.weight}%`).join(', ')}
 · <A to="/settings" query={{ tab: 'grading' }}>change</A>
        </>
      }
      actions={
        unit && (
          <>
            <FileButton accept=".xlsx,.csv" icon={<Upload className="h-4 w-4" />} onFiles={(f) => void importSheet(f[0])} disabled={busy === 'import'}>
              Import
            </FileButton>
            <Button icon={<Undo2 className="h-4 w-4" />} disabled={!steps.undo.length} title="Undo (Ctrl+Z)" onClick={() => step('undo')}>
              Undo
            </Button>
            <Button icon={<Redo2 className="h-4 w-4" />} disabled={!steps.redo.length} title="Redo (Ctrl+Y)" onClick={() => step('redo')}>
              Redo
            </Button>
            <Button icon={<Download className="h-4 w-4" />} busy={busy === 'export'} onClick={() => gate.check({ students, units: [unit], marks: ws.marks, components, bands, passMark }, () => void exportSheet())}>
              Export Excel
            </Button>
          </>
        )
      }
    >
      {gate.dialog}
      {setupIssues.length > 0 && (
        <ul className="mb-4 space-y-1 rounded-lg bg-warn/10 p-3 text-xs text-warn">
          {setupIssues.map((i) => (
            <li key={i.message}>{i.message}</li>
          ))}
        </ul>
      )}
      <div className="mb-4 max-w-xl">
        <Field label="Course unit">
          <Select value={unitId} onChange={(e) => navigate(`/students/class/${cls.id}/marks`, { unit: e.target.value }, true)}>
            <optgroup label={`Year ${cls.year}`}>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {unitLabel(u)}
                </option>
              ))}
            </optgroup>
            <optgroup label="Other units">
              {allUnits
                .filter((u) => !units.includes(u))
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {unitLabel(u)}
                  </option>
                ))}
            </optgroup>
          </Select>
        </Field>
      </div>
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
          <div className="overflow-x-auto rounded-xl border border-line" ref={grid}>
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
                  const near = r.complete ? borderline(r.weighted, passMark) : null;
                  return (
                  <tr key={s.id} className="border-t border-line" onContextMenu={(e) => openMenu(e, studentMenu(s), fullName(s))}>
                    <td className="sticky left-0 bg-panel p-2">
                      <StudentLink student={s} />
                      <div className="font-mono text-[10px] text-muted">{s.regNo}</div>
                    </td>
                    {components.map((c, col) => (
                      <td key={c.id} className="p-1.5 align-top">
                        <ScoreInput
                          key={unitId}
                          cell={`${row}:${col}`}
                          value={r.scores[c.id]}
                          label={`${c.name} for ${fullName(s)}`}
                          error={errors[`${unitId}|${cellKey(s.id, c.id)}`]}
                          missing={r.weighted !== null && c.weight > 0}
                          onCommit={(v) => setScore(s.id, c.id, v)}
                          onReset={() => setErrorsFor([{ studentId: s.id, componentId: c.id, before: null, after: null }])}
                          onKey={(e, editing) => cellKeys(e, row, col, editing)}
                          onPasteBlock={(text) => report(planPaste(parseClipboard(text), { row, col }, students.map((x) => x.id), components, current), 'pasted')}
                        />
                      </td>
                    ))}
                    <td className={cx('p-2 font-semibold', r.passed === false && 'text-bad')}>{r.weighted ?? '—'}</td>
                    <td className="p-2">{r.grade ? <span title={r.remark}>{r.grade}</span> : '—'}</td>
                    <td className="p-2">{ranks[s.id] ?? '—'}</td>
                    <td className="p-2">
                      {near && (
                        <Badge tone="warn" title={near === 'below' ? `Within 2% below the pass mark of ${passMark}%` : `Passed by 2% or less (pass mark ${passMark}%)`}>
                          {near === 'below' ? 'Borderline fail' : 'Borderline pass'}
                        </Badge>
                      )}
                      {r.weighted !== null && !r.complete && <Badge title="Some components have no mark, so the final mark is provisional">Incomplete</Badge>}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">Marks save as you leave each cell. Move with the arrow keys, Tab and Enter; Esc takes back what you typed; paste rows straight from Excel with Ctrl+V. Empty cells mean “not yet marked”, not zero, and empty pasted cells leave the mark as it was.</p>
        </>
      )}
    </Page>
  );
}


function ScoreInput({ cell, value, onCommit, onReset, onKey, onPasteBlock, label, error, missing }: { cell: string; value: number | null | undefined; onCommit: (v: string) => void; onReset: () => void; onKey: (e: React.KeyboardEvent<HTMLInputElement>, editing: boolean) => void; onPasteBlock: (text: string) => void; label: string; error?: string; missing: boolean }) {
  const text = value === null || value === undefined ? '' : String(value);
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
            setDraft(text);
            onPasteBlock(pasted);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setDraft(text);
              onReset();
              requestAnimationFrame(() => input.current?.select());
            } else if (e.key === 'Delete' && !editing && text) {
              e.preventDefault();
              onCommit('');
            } else onKey(e, editing);
          }}
          className={cx('w-full rounded-md border bg-panel2 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-accent/40', error ? 'border-bad pr-6' : empty ? 'border-dashed border-warn' : 'border-line')}
        />
        {error && <TriangleAlert aria-hidden className="pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-bad" />}
      </div>
      {error && <div className="mt-0.5 max-w-28 text-[10px] text-bad">{error}</div>}
    </div>
  );
}
