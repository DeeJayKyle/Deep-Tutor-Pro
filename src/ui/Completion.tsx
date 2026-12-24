import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Unit } from '../lib/model';
import { classify, semesterLabel, type Scope } from '../lib/scope';
import { unitLabel } from '../lib/workspace';
import { ASPECT_LABEL, ASPECT_UNIT, completionOf, percent, type Completion } from '../state/completion';
import { useWorkspace } from '../state/store';
import { CreateAllButton } from './CreateAll';
import { Card, cx, Progress } from './kit';

/** Every aspect of these units with its percentage. */
export function CompletionBars({ units }: { units: Unit[] }) {
  const ws = useWorkspace();
  const c = useMemo(() => completionOf(ws)(units), [ws, units]);
  const one = units.length === 1;
  return (
    <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
      {c.parts.map((p) => (
        <Progress
          key={p.aspect}
          value={p.total ? p.done / p.total : 0}
          label={`${ASPECT_LABEL[p.aspect]}: ${percent(p.total ? p.done / p.total : 0)}%${one && ASPECT_UNIT[p.aspect] === 'units' ? '' : ` (${p.done} of ${p.total} ${ASPECT_UNIT[p.aspect]})`}`}
        />
      ))}
    </div>
  );
}

export const overallLabel = (c: Completion) => `${percent(c.overall)}% complete`;

function Row({ id, label, c, depth, open, toggle, href }: { id: string; label: string; c: Completion; depth: number; open?: boolean; toggle?: () => void; href?: string }) {
  const pct = percent(c.overall);
  const body = (
    <>
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      <span aria-hidden className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-panel2 sm:w-40">
        <span className={cx('block h-full rounded-full', pct === 100 ? 'bg-good' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </span>
      <span className="w-11 shrink-0 text-right text-sm font-semibold tabular-nums">{pct}%</span>
    </>
  );
  const style = { paddingLeft: `${depth * 1.1 + 0.25}rem` };
  return toggle ? (
    <button type="button" aria-expanded={open} data-testid={`completion-${id}`} onClick={toggle} style={style} className="flex w-full items-center gap-2 rounded-md py-1 pr-1 text-left hover:bg-panel2">
      <ChevronRight className={cx('h-3.5 w-3.5 shrink-0 text-muted transition', open && 'rotate-90')} />
      {body}
    </button>
  ) : (
    <a href={href} style={style} className="flex items-center gap-2 rounded-md py-1 pr-1 text-muted hover:bg-panel2 hover:text-ink">
      <span className="w-3.5 shrink-0" />
      {body}
    </a>
  );
}

/** How far everything is: by course, year and semester down to each unit. */
export function CompletionCard({ units, scope, title = 'How complete everything is' }: { units: Unit[]; scope?: Scope; title?: string }) {
  const ws = useWorkspace();
  const of = useMemo(() => completionOf(ws), [ws]);
  const groups = useMemo(() => classify(ws, units), [ws, units]);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  if (!units.length) return null;
  const isOpen = (id: string, byDefault = false) => toggled[id] ?? byDefault;
  const flip = (id: string, byDefault = false) => () => setToggled((t) => ({ ...t, [id]: !(t[id] ?? byDefault) }));
  const all = of(units);
  return (
    <Card className="mb-5" title={`${title}: ${percent(all.overall)}%`} actions={<CreateAllButton size="sm" scope={scope} />}>
      <CompletionBars units={units} />
      <div className="mt-4 border-t border-line pt-3">
        {groups.map((p) => {
          const pUnits = p.years.flatMap((y) => y.semesters.flatMap((s) => s.units));
          const pOpen = isOpen(p.id || 'none', groups.length === 1);
          return (
            <div key={p.id}>
              <Row id={p.id || 'none'} label={p.title} c={of(pUnits)} depth={0} open={pOpen} toggle={flip(p.id || 'none', groups.length === 1)} />
              {pOpen &&
                p.years.map((y) => {
                  const yId = `${p.id}-${y.year}`;
                  return (
                    <div key={yId}>
                      <Row id={yId} label={`Year ${y.year}`} c={of(y.semesters.flatMap((s) => s.units))} depth={1} open={isOpen(yId)} toggle={flip(yId)} />
                      {isOpen(yId) &&
                        y.semesters.map((s) => {
                          const sId = `${yId}-${s.semester}`;
                          return (
                            <div key={sId}>
                              <Row id={sId} label={semesterLabel(s.semester)} c={of(s.units)} depth={2} open={isOpen(sId, true)} toggle={flip(sId, true)} />
                              {isOpen(sId, true) && s.units.map((u) => <Row key={u.id} id={u.id} label={unitLabel(u)} c={of([u])} depth={3} href={`#/units/${u.id}`} />)}
                            </div>
                          );
                        })}
                    </div>
                  );
                })}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
