import { useState } from 'react';
import type { Paper } from '../lib/model';
import { KIND_LABEL } from '../lib/papers';
import { classesOf, termsOf } from '../lib/scope';
import { firstFree, lastLessons, nextYear, semesterProblem, startSemester } from '../lib/semester';
import { addDays, dayName, today } from '../lib/timetable';
import { unitLabel } from '../lib/workspace';
import { newReferences, refreshNotes } from '../state/freshness';
import { plural } from '../state/helpers';
import { navigate } from '../state/router';
import { store, undoable, useWorkspace } from '../state/store';
import { A, Button, Checkbox, Field, Input, Modal, Select, useUi } from './kit';

const HALF_YEAR = 182 * 864e5;

/** One guided step into the next semester: units, dates, classes, and what needs a fresh look. */
export function NewSemester({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const newest = ws.lessons.reduce<(typeof ws.lessons)[number] | undefined>((a, b) => (!a || b.from > a.from ? b : a), undefined);
  const terms = termsOf(ws, ws.units);
  const semesters = [...new Set(ws.units.map((u) => u.semester || 1))].sort();
  const was = ws.units.find((u) => u.id === newest?.unitId)?.semester || 1;
  const guess = semesters.find((s) => s > was) ?? semesters[0] ?? 1;
  const [semester, setSemester] = useState(guess);
  const pick = (s: number) => ws.units.filter((u) => (u.semester || 1) === s).map((u) => u.id);
  const [unitIds, setUnitIds] = useState(() => pick(guess));
  const start = firstFree(ws, today());
  const weeks = newest ? Math.max(1, Math.ceil(((Date.parse(newest.until) - Date.parse(newest.from)) / 864e5 + 1) / 7)) : 16;
  const [from, setFrom] = useState(start);
  const [until, setUntil] = useState(addDays(start, weeks * 7 - 1));
  const yearFor = (s: number) => (s > was ? ws.settings.academicYear : nextYear(ws.settings.academicYear));
  const [year, setYear] = useState(yearFor(guess));
  const [paperIds, setPaperIds] = useState<string[]>([]);
  const [renew, setRenew] = useState(false);
  const chosen = ws.units.filter((u) => unitIds.includes(u.id));
  const hasStudents = (id: string) => ws.students.some((s) => s.classId === id && s.status === 'Active');
  const classes = [...new Map(chosen.flatMap((u) => classesOf(ws, u.year, u.programmeId)).map((c) => [c.id, c])).values()].filter((c) => (c.semester ?? 0) !== semester);
  // A class that goes back to the first semester should have been promoted first.
  const waiting = classes.filter((c) => (c.semester ?? 0) > semester && hasStudents(c.id));
  const moving = classes.filter((c) => !waiting.includes(c));
  const notes = ws.notes.filter((n) => unitIds.includes(n.unitId) && (Date.now() - Date.parse(n.checkedAt ?? n.updatedAt) > HALF_YEAR || newReferences(ws, n).length > 0));
  const papers = ws.papers.filter((p) => unitIds.includes(p.unitId) && !p.variantOf && p.kind !== 'quiz').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const count = unitIds.reduce((n, id) => n + lastLessons(ws, id).length, 0);
  const without = chosen.filter((u) => !lastLessons(ws, u.id).length);
  const input = { unitIds, from, until, academicYear: year.trim(), classes: Object.fromEntries(moving.map((c) => [c.id, semester])), paperIds: paperIds.filter((id) => papers.some((p) => p.id === id)) };
  const overlap = ws.lessons.some((l) => unitIds.includes(l.unitId) && l.until >= from && l.from <= until);
  const problem = !unitIds.length ? 'Choose at least one unit.' : semesterProblem(input) || (overlap ? 'Some of these units already have lessons in these days. Choose a later first day, or shorten those lessons.' : '');
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));
  const go = () => {
    const undo = undoable((w) => startSemester(w, input));
    toast(`Semester started with ${plural(count, 'weekly lesson')}`, 'good', { label: 'Undo', run: undo });
    const ids = notes.map((n) => n.id).filter((id) => store.get().notes.some((n) => n.id === id));
    if (renew && ids.length) refreshNotes(ids).catch((err: Error) => toast(err.message, 'bad'));
    onClose();
    navigate('/timetable', { week: from });
  };
  const paperRow = (p: Paper) => (
    <Checkbox key={p.id} checked={paperIds.includes(p.id)} onChange={(v) => setPaperIds(toggle(paperIds, p.id, v))} label={<>{p.title} <span className="text-xs text-muted">{KIND_LABEL[p.kind]}{p.academicYear && `, ${p.academicYear}`}</span></>} />
  );
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Start a new semester"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!!problem} onClick={go}>
            Start the semester
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="text-sm text-muted">Your weekly lessons are used again with new dates, and every unit starts at its first topic. What you taught, your notes, plans, marks and grading stay as they are.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Semester that begins">
            <Select
              value={semester}
              onChange={(e) => {
                const s = Number(e.target.value);
                setSemester(s);
                setUnitIds(pick(s));
                setYear(yearFor(s));
              }}
            >
              {semesters.map((s) => (
                <option key={s} value={s}>
                  Semester {s}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Academic year">
            <Input value={year} maxLength={40} onChange={(e) => setYear(e.target.value)} />
          </Field>
          <Field label="First day">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Last day">
            <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </Field>
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-semibold">Units you teach</legend>
          <div className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-line p-3">
            {terms.map((t) => (
              <div key={t.key}>
                <p className="mb-1 text-xs font-medium text-muted">{t.title}</p>
                {t.units.map((u) => (
                  <Checkbox key={u.id} checked={unitIds.includes(u.id)} onChange={(v) => setUnitIds(toggle(unitIds, u.id, v))} label={<>{unitLabel(u)} <span className="text-xs text-muted">{lastLessons(ws, u.id).length ? plural(lastLessons(ws, u.id).length, 'weekly lesson') : 'no lessons yet'}</span></>} />
                ))}
              </div>
            ))}
          </div>
          {without.length > 0 && <p className="mt-1 text-xs text-muted">{plural(without.length, 'unit has', 'units have')} no earlier lessons. Add them in the timetable afterwards.</p>}
        </fieldset>
        {(moving.length > 0 || waiting.length > 0) && (
          <div className="text-sm">
            <h3 className="mb-1 font-semibold">Classes</h3>
            {moving.length > 0 && <p>{moving.map((c) => c.name).join(', ')} will be in semester {semester}.</p>}
            {waiting.length > 0 && (
              <p className="text-warn">
                {waiting.map((c, i) => (
                  <span key={c.id}>
                    {i > 0 && ', '}
                    <A to={`/students/class/${c.id}`}>{c.name}</A>
                  </span>
                ))}{' '}
                still {waiting.length === 1 ? 'has' : 'have'} students from last year. Promote them first under “Class details”; the class then starts again for the new intake.
              </p>
            )}
          </div>
        )}
        {notes.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Notes to look at again ({notes.length})</h3>
            <ul className="mb-2 max-h-32 space-y-0.5 overflow-y-auto text-sm">
              {notes.map((n) => (
                <li key={n.id}>
                  <A to={`/notes/${n.id}`}>{n.title}</A> <span className="text-xs text-muted">{newReferences(ws, n).length ? 'the library has new documents for it' : `last looked at ${dayName((n.checkedAt ?? n.updatedAt).slice(0, 10), 'short')}`}</span>
                </li>
              ))}
            </ul>
            <Checkbox checked={renew} onChange={setRenew} label="Look for updates now. Approved notes get a proposal; nothing in them changes by itself." />
          </div>
        )}
        {papers.length > 0 && (
          <fieldset>
            <legend className="mb-1 text-sm font-semibold">Copy papers as drafts for {year || 'the new year'}</legend>
            <p className="mb-2 text-xs text-muted">Students may have last year’s paper: change the questions before you use a copy.</p>
            <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-line p-3">{papers.map(paperRow)}</div>
          </fieldset>
        )}
        {problem && (
          <p role="alert" className="text-sm text-bad">
            {problem}
          </p>
        )}
      </div>
    </Modal>
  );
}
