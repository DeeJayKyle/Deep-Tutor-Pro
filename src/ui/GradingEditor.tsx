import { Plus, Trash2 } from 'lucide-react';
import type { GradeBand, GradeComponent, GradingScheme, Workspace } from '../lib/model';
import { fromScaled, toScaled, validateBands, validateComponents, type GradingIssue } from '../lib/grading';
import { affected } from '../lib/results';
import { DEFAULT_BANDS, DEFAULT_COMPONENTS, uid } from '../lib/workspace';
import { store, update } from '../state/store';
import { plural } from '../state/helpers';
import { Button, Card, Checkbox, EditableText, Field, Select, useUi } from './kit';

/** Change how results are graded: when that changes results that are not approved yet, only after asking. */
export function useGradingChange() {
  const { confirm } = useUi();
  return async (fn: (w: Workspace) => Workspace): Promise<boolean> => {
    const now = store.get();
    const hit = affected(now, fn(now));
    if (hit.results && !(await confirm(`Change ${plural(hit.results, 'result')} of ${plural(hit.students, 'student')}?`, { ok: 'Change them', detail: 'Their final marks, grades or GPA change with this setting. Results you approved stay as they are. To keep others too, cancel and approve them on the marks sheet first.' }))) return false;
    update(fn);
    return true;
  };
}

function Issues({ list }: { list: GradingIssue[] }) {
  if (!list.length) return null;
  return (
    <ul className="mb-3 space-y-1 text-xs">
      {list.map((i) => (
        <li key={i.message} className={i.level === 'error' ? 'text-bad' : 'text-warn'}>
          {i.message}
        </li>
      ))}
    </ul>
  );
}

/** Components, bands and pass mark. `onChange` answers false when the tutor decided against it. */
export function GradingEditor({ scheme, onChange }: { scheme: GradingScheme; onChange: (changes: Partial<GradingScheme>) => Promise<boolean> }) {
  const { components, bands, passMark } = scheme;
  const total = fromScaled(components.reduce((s, c) => s + toScaled(c.weight), 0));
  const setC = (i: number, c: Partial<GradeComponent>) => onChange({ components: components.map((x, j) => (j === i ? { ...x, ...c } : x)) });
  const setB = (i: number, b: Partial<GradeBand>) => onChange({ bands: bands.map((x, j) => (j === i ? { ...x, ...b } : x)).sort((a, b2) => b2.min - a.min) });
  const n = (v: string) => Math.max(0, Number(v) || 0);
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card
        title={
          <>
            Assessment components — weights total <span className={total === 100 ? 'text-good' : 'text-warn'}>{total}%</span>
          </>
        }
        actions={
          <>
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => void onChange({ components: [...components, { id: uid('c-'), name: 'New component', kind: 'coursework', weight: 0, maxScore: 100 }] })}>
              Add
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void onChange({ components: DEFAULT_COMPONENTS.map((c) => ({ ...c })) })}>
              Reset
            </Button>
          </>
        }
      >
        <Issues list={validateComponents(components)} />
        <p className="mb-3 text-xs text-muted">Each component is entered out of its own maximum and counts for its weight in the final mark (e.g. two CATs 30%, assignment 10%, exam 60%). Removing a component hides its marks but keeps them.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="p-1">Name</th>
                <th className="p-1">Kind</th>
                <th className="p-1">Out of</th>
                <th className="p-1">Weight %</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {components.map((c, i) => (
                <tr key={c.id} className="border-t border-line">
                  <td className="p-1">
                    <EditableText value={c.name} ariaLabel="Component name" onCommit={(v) => (v.trim() ? setC(i, { name: v.trim() }) : false)} />
                  </td>
                  <td className="p-1">
                    <Select aria-label="Kind" value={c.kind} onChange={(e) => void setC(i, { kind: e.target.value as GradeComponent['kind'] })}>
                      <option value="coursework">Coursework / CAT</option>
                      <option value="assignment">Assignment</option>
                      <option value="practical">Practical</option>
                      <option value="exam">Exam</option>
                      <option value="other">Other</option>
                    </Select>
                  </td>
                  <td className="w-24 p-1">
                    <EditableText type="number" ariaLabel="Maximum score" value={String(c.maxScore)} onCommit={(v) => setC(i, { maxScore: Math.max(1, n(v)) })} />
                  </td>
                  <td className="w-24 p-1">
                    <EditableText type="number" ariaLabel="Weight" value={String(c.weight)} onCommit={(v) => setC(i, { weight: n(v) })} />
                  </td>
                  <td className="p-1">
                    <Button size="sm" variant="ghost" aria-label="Remove component" icon={<Trash2 className="h-3.5 w-3.5" />} disabled={components.length < 2} onClick={() => void onChange({ components: components.filter((_, j) => j !== i) })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card
        title="Grade bands"
        actions={
          <>
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => void onChange({ bands: [...bands, { min: 0, grade: '?', points: 0, remark: '' }].sort((a, b) => b.min - a.min) })}>
              Add
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void onChange({ bands: DEFAULT_BANDS.map((b) => ({ ...b })) })}>
              Reset
            </Button>
          </>
        }
      >
        <Issues list={validateBands(bands, passMark)} />
        <div className="mb-3 flex flex-wrap items-end gap-4">
          <Field label="Pass mark (%)" className="w-32">
            <EditableText type="number" value={String(passMark)} onCommit={(v) => onChange({ passMark: Math.min(100, n(v)) })} />
          </Field>
          <Checkbox label="Cap a resit at the pass mark" checked={!!scheme.capResits} onChange={(capResits) => void onChange({ capResits })} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="p-1">From %</th>
                <th className="p-1">Grade</th>
                <th className="p-1">Points</th>
                <th className="p-1">Remark</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {bands.map((b, i) => (
                <tr key={`${b.grade}-${i}`} className="border-t border-line">
                  <td className="w-20 p-1">
                    <EditableText type="number" ariaLabel="Lower bound" value={String(b.min)} onCommit={(v) => setB(i, { min: Math.min(100, n(v)) })} />
                  </td>
                  <td className="w-20 p-1">
                    <EditableText ariaLabel="Grade" value={b.grade} onCommit={(v) => setB(i, { grade: v })} />
                  </td>
                  <td className="w-20 p-1">
                    <EditableText type="number" ariaLabel="Grade points" value={String(b.points)} onCommit={(v) => setB(i, { points: Number(v) || 0 })} />
                  </td>
                  <td className="p-1">
                    <EditableText ariaLabel="Remark" value={b.remark} onCommit={(v) => setB(i, { remark: v })} />
                  </td>
                  <td className="p-1">
                    <Button size="sm" variant="ghost" aria-label="Remove band" icon={<Trash2 className="h-3.5 w-3.5" />} disabled={bands.length < 2} onClick={() => void onChange({ bands: bands.filter((_, j) => j !== i) })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
