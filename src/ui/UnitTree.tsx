import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Unit } from '../lib/model';
import { shortProgrammeName, sortUnits } from '../lib/curriculum';
import { unitLabel } from '../lib/workspace';
import { semesterLabel } from '../lib/scope';
import { useWorkspace } from '../state/store';
import { usePlace } from '../state/place';
import { useContextMenu } from './ContextMenu';
import { topicMenu, unitMenu } from './menus';
import { cx } from './kit';

/** Programmes → years → semesters → course units → topics, with the notes of each topic one click away. */
export function UnitTree() {
  const ws = useWorkspace();
  const place = usePlace();
  const openMenu = useContextMenu();
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const groups = useMemo(() => {
    const out = new Map<string, { title: string; programmeId?: string; year: number; units: Unit[] }>();
    for (const u of sortUnits(ws.units)) {
      const p = ws.programmes.find((x) => x.id === u.programmeId);
      const key = `${p?.id ?? ''}|${u.year}`;
      const g = out.get(key) ?? { title: p && ws.programmes.length > 1 ? shortProgrammeName(p.title) : '', programmeId: p?.id, year: u.year, units: [] };
      g.units.push(u);
      out.set(key, g);
    }
    return [...out].sort(([, a], [, b]) => a.title.localeCompare(b.title) || a.year - b.year);
  }, [ws.units, ws.programmes]);
  const noteOf = useMemo(() => new Map(ws.notes.filter((n) => n.topicId).map((n) => [n.topicId!, n])), [ws.notes]);
  const isOpen = (key: string, byDefault: boolean) => toggled[key] ?? byDefault;
  const toggle = (key: string, now: boolean) => setToggled((t) => ({ ...t, [key]: !now }));

  if (!ws.units.length) return <p className="p-4 text-xs text-muted">Course units appear here once you import a curriculum or add one.</p>;
  return (
    <div className="p-2 text-sm">
      {groups.map(([key, g]) => {
        const open = isOpen(key, groups.length < 4 || g.units.includes(place.unit!));
        return (
          <div key={key} className="mb-1">
            <button type="button" aria-expanded={open} onClick={() => toggle(key, open)} className="flex w-full items-center gap-1 rounded-md px-1 py-1 text-left text-xs font-semibold text-muted hover:text-ink">
              <ChevronRight className={cx('h-3.5 w-3.5 shrink-0 transition', open && 'rotate-90')} />
              <span className="truncate">{`${g.title ? `${g.title} · ` : ''}Year ${g.year} units`}</span>
            </button>
            {open && (
              <ul>
                {g.units.map((u, i) => {
                  const here = place.unit?.id === u.id;
                  const unitOpen = u.topics.length > 0 && isOpen(u.id, here);
                  return (
                    <li key={u.id}>
                      {u.semester !== g.units[i - 1]?.semester && <div className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-muted">{semesterLabel(u.semester)}</div>}
                      <div className={cx('flex items-center rounded-md', here && !place.note ? 'bg-accent/15 text-accent' : 'hover:bg-panel2')} onContextMenu={(e) => openMenu(e, unitMenu(ws, u), unitLabel(u))}>
                        <button type="button" aria-label={`Topics of ${unitLabel(u)}`} aria-expanded={unitOpen} disabled={!u.topics.length} onClick={() => toggle(u.id, unitOpen)} className="shrink-0 p-1.5 text-muted disabled:opacity-0">
                          <ChevronRight className={cx('h-3.5 w-3.5 transition', unitOpen && 'rotate-90')} />
                        </button>
                        <a href={`#/units/${u.id}`} title={unitLabel(u)} aria-current={here ? 'location' : undefined} className="min-w-0 flex-1 truncate py-1 pr-2">
                          {unitLabel(u)}
                        </a>
                      </div>
                      {unitOpen && (
                        <ul className="ml-3 border-l border-line pl-2">
                          {u.topics.map((t, i) => {
                            const note = noteOf.get(t.id);
                            const state = note ? (note.status === 'final' ? 'approved notes' : 'draft notes') : 'no notes yet';
                            return (
                              <li key={t.id}>
                                <a
                                  href={note ? `#/notes/${note.id}` : `#/units/${u.id}?tab=notes`}
                                  title={`${t.title} (${state})`}
                                  onContextMenu={(e) => openMenu(e, topicMenu(ws, u, t), t.title)}
                                  aria-current={place.topic?.id === t.id ? 'page' : undefined}
                                  className={cx('flex items-center gap-2 rounded-md px-2 py-1 text-xs', place.topic?.id === t.id ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-panel2 hover:text-ink')}
                                >
                                  <span aria-hidden className={cx('h-1.5 w-1.5 shrink-0 rounded-full', note ? (note.status === 'final' ? 'bg-good' : 'bg-warn') : 'border border-muted')} />
                                  <span className="truncate">{`${i + 1}. ${t.title}`}</span>
                                  <span className="sr-only">({state})</span>
                                </a>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
