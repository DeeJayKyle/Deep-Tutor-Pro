import type { ClassGroup, Programme, Topic, Unit, Workspace } from './model';
import { now, uid } from './workspace';

// Shapes returned by the server's /api/tutorpro/curriculum endpoints.
export interface OutlineUnit {
  code: string;
  title: string;
  year: number;
  semester: number;
  credit_units: number;
  lecture_hours: number;
  tutorial_hours: number;
  practical_hours: number;
  clinical_hours: number;
  total_hours: number;
  start_marker: string;
}

export interface Outline {
  programme: {
    title: string;
    institution: string;
    award_level: string;
    duration_years: number;
    total_hours: number;
    overview: string;
    entry_requirements: string;
    assessment_policy: string;
  };
  classes: { name: string; year: number }[];
  units: OutlineUnit[];
}

export interface UnitDetail {
  overview: string;
  aims: string[];
  learning_outcomes: string[];
  topics: { title: string; hours: number; objectives: string[]; subtopics: string[]; practicals: string }[];
  teaching_methods: string[];
  assessment: string;
  references: string[];
  hours_estimated: boolean;
}

const DETAIL_WORDS = /objective|outcome|contact hours|content|topic|aims?\b|description|competenc/;

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Character offset where a unit's detailed section starts, or -1. */
export function findUnitStart(text: string, unit: Pick<OutlineUnit, 'start_marker' | 'code' | 'title'>, from = 0): number {
  const lower = text.toLowerCase();
  const tryFind = (needle: string) => {
    const n = needle.trim().toLowerCase();
    if (n.length < 4) return -1;
    // A unit is often first mentioned in a contents page or summary table; its
    // detailed section is the mention followed by outline vocabulary.
    const hits: number[] = [];
    for (let idx = lower.indexOf(n, from); idx >= 0 && hits.length < 50; idx = lower.indexOf(n, idx + n.length)) hits.push(idx);
    if (!hits.length) return -1;
    const detailed = hits.find((h) => DETAIL_WORDS.test(lower.slice(h + n.length, h + n.length + 600)));
    return detailed ?? hits[0];
  };
  for (const needle of [unit.start_marker, unit.code && `${unit.code} ${unit.title}`, unit.code, unit.title]) {
    if (!needle) continue;
    const at = tryFind(needle);
    if (at >= 0) return at;
  }
  // Fuzzy: compare with punctuation removed, then map back approximately.
  const title = squash(unit.title);
  if (title.length >= 6) {
    const words = title.split(' ').slice(0, 5).join(' ');
    const re = new RegExp(words.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^a-z0-9]+'), 'i');
    const m = re.exec(text.slice(from));
    if (m) return from + m.index;
  }
  return -1;
}

type Named = Pick<OutlineUnit, 'code' | 'title'>;

/** Every place that names the unit, however its code is written (PHA-2103, PHA 2103, PHA2103). */
function mentions(text: string, unit: Named): number[] {
  const loose = (s: string, gap: string) => (s.match(/[a-z]+|\d+/gi) ?? []).join(gap);
  const found = new Set<number>();
  const collect = (pattern: string) => {
    for (const m of text.matchAll(new RegExp(`(?<![a-z0-9])${pattern}(?![a-z0-9])`, 'gi'))) found.add(m.index);
  };
  if (/\d/.test(unit.code) && unit.code.length >= 3) collect(loose(unit.code, '[^a-z0-9]{0,3}'));
  if (squash(unit.title).length >= 6) collect(loose(unit.title, '[^a-z0-9]{1,4}'));
  return [...found].sort((a, b) => a - b);
}

const OUTLINE_WORDS = ['objective', 'outcome', 'content', 'topic', 'description', 'competenc', 'introduction', 'definition', 'by the end', 'learner', 'student', 'assessment', 'reference', 'mode of', 'teaching', 'aim'];

/** Where the unit is described rather than listed: many outline words after it, and few other units. */
function describedAt(text: string, unit: Named, others: Named[]): { at: number; score: number } | null {
  let best: { at: number; score: number } | null = null;
  const codes = others.map((o) => squash(o.code)).filter((c) => /\d/.test(c));
  for (const at of mentions(text, unit).slice(0, 80)) {
    const after = squash(text.slice(at, at + 2000));
    const score = OUTLINE_WORDS.filter((w) => after.includes(w)).length - 2 * codes.filter((c) => after.slice(0, 1000).includes(c)).length;
    if (!best || score > best.score) best = { at, score };
  }
  return best;
}

/** The part of a curriculum that describes one unit. A unit that is not named gets the start of the document. */
export function unitSection(text: string, unit: Named, others: Named[], maxChars = 60_000): string {
  const own = describedAt(text, unit, others);
  if (!own) return text.slice(0, maxChars);
  const next = others.map((o) => describedAt(text, o, [unit])?.at ?? -1).filter((p) => p > own.at);
  const end = Math.max(Math.min(text.length, ...next), own.at + 4000);
  return text.slice(own.at, Math.min(end, own.at + maxChars));
}

/** Everything around each mention of a unit, for when its section alone gave no topics. */
export function unitSurroundings(text: string, unit: Named, maxChars = 60_000): string {
  const parts: string[] = [];
  let size = 0;
  let last = 0;
  for (const at of mentions(text, unit)) {
    const from = Math.max(last, at - 1000);
    const to = Math.min(text.length, at + 9000, from + maxChars - size);
    if (to <= from) continue;
    parts.push(text.slice(from, to));
    size += to - from;
    last = to;
    if (size >= maxChars) break;
  }
  return parts.join('\n…\n');
}

const isBlank = (t: Topic) => /^(new topic)?$/i.test(t.title.trim()) && !t.objectives.length && !t.subtopics.length && !t.practicals;
/** No topics yet, whatever an earlier reading recorded. Topics added by hand count. */
export const needsOutline = (u: Unit): boolean => u.topics.every(isBlank) && (!u.analysed || !!u.programmeId);

/** A total already includes every kind of hour, so clinical hours equal to it beside others are the "CH" (contact hours) column misread. */
export const checkedHours = <T extends { lecture: number; tutorial: number; practical: number; clinical: number; total: number }>(h: T): T =>
  h.total > 0 && h.clinical === h.total && h.lecture + h.tutorial + h.practical > 0 ? { ...h, clinical: 0 } : h;

/** Split the curriculum text into one section per unit, in document order. */
export function sliceUnitSections(text: string, units: OutlineUnit[], maxChars = 60_000): string[] {
  const starts = units.map((u) => findUnitStart(text, u));
  const order = starts
    .map((s, i) => ({ s, i }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s);
  return units.map((u, i) => {
    const s = starts[i];
    if (s < 0) {
      // Not located: give the model the whole document (capped) and let it find the unit.
      return text.slice(0, maxChars);
    }
    const pos = order.findIndex((x) => x.i === i);
    const next = order[pos + 1]?.s ?? text.length;
    const end = Math.max(next, Math.min(text.length, s + 4000));
    return text.slice(s, Math.min(end, s + maxChars));
  });
}

/** Contact-hour ranges for a unit's topics, numbered across the unit (1-based). */
export function hourRanges(topics: Topic[]): Record<string, { start: number; end: number }> {
  const out: Record<string, { start: number; end: number }> = {};
  let next = 1;
  for (const t of topics) {
    const hours = t.hours > 0 ? t.hours : 1;
    out[t.id] = { start: next, end: next + hours - 1 };
    next += hours;
  }
  return out;
}

export function formatHours(start: number, end: number): string {
  const f = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  if (end <= start) return `Hour ${f(start)}`;
  return `Hours ${f(start)}–${f(end)}`;
}

export function unitTotalHours(u: Unit): number {
  const fromTopics = u.topics.reduce((s, t) => s + (t.hours || 0), 0);
  return u.hours.total || u.hours.lecture + u.hours.tutorial + u.hours.practical + u.hours.clinical || fromTopics;
}

export function shortProgrammeName(title: string): string {
  return title.replace(/\s*(curriculum|syllabus|teacher'?s guide|programme|program)\b.*$/i, '').trim() || title;
}

/** Add an analysed curriculum to the workspace: programme, one class per year, and units. */
export function applyOutline(ws: Workspace, outline: Outline, opts: { referenceId?: string; intake?: string } = {}): { ws: Workspace; programme: Programme; unitIds: string[] } {
  const t = now();
  const programme: Programme = {
    id: uid('p-'),
    title: outline.programme.title || 'Imported curriculum',
    institution: outline.programme.institution,
    awardLevel: outline.programme.award_level,
    durationYears: Math.max(1, outline.programme.duration_years || 1),
    totalHours: outline.programme.total_hours,
    overview: outline.programme.overview,
    entryRequirements: outline.programme.entry_requirements,
    assessmentPolicy: outline.programme.assessment_policy,
    sourceReferenceId: opts.referenceId,
    createdAt: t,
    updatedAt: t,
  };
  const short = shortProgrammeName(programme.title);
  // Units without a year are placed in year 1 (below), so never create a "Year 0" class for them.
  const years = new Set<number>([...outline.classes.map((c) => c.year), ...outline.units.map((u) => u.year || 1)].filter((y) => y >= 1));
  for (let y = 1; y <= programme.durationYears; y += 1) years.add(y);
  const classes: ClassGroup[] = [...years]
    .sort((a, b) => a - b)
    .map((year) => {
      const named = outline.classes.find((c) => c.year === year)?.name;
      return {
        id: uid('cl-'),
        programmeId: programme.id,
        name: named || `${short} — Year ${year}`,
        year,
        semester: 1,
        intake: opts.intake ?? '',
        academicYear: ws.settings.academicYear,
        notes: '',
        createdAt: t,
      };
    });
  const units: Unit[] = outline.units.map((u) => ({
    id: uid('u-'),
    programmeId: programme.id,
    code: u.code,
    title: u.title,
    year: u.year || 1,
    semester: u.semester,
    creditUnits: u.credit_units,
    hours: checkedHours({
      lecture: u.lecture_hours,
      tutorial: u.tutorial_hours,
      practical: u.practical_hours,
      clinical: u.clinical_hours,
      total: u.total_hours,
    }),
    overview: '',
    aims: [],
    outcomes: [],
    topics: [],
    teachingMethods: [],
    assessment: '',
    references: [],
    hoursEstimated: false,
    referenceIds: opts.referenceId ? [opts.referenceId] : [],
    analysed: false,
    createdAt: t,
    updatedAt: t,
  }));
  return {
    ws: { ...ws, programmes: [...ws.programmes, programme], classes: [...ws.classes, ...classes], units: [...ws.units, ...units], updatedAt: t },
    programme,
    unitIds: units.map((u) => u.id),
  };
}

/** Without these units and everything that belongs to them. */
export function removeUnits(ws: Workspace, ids: Iterable<string>): Workspace {
  const gone = new Set(ids);
  const keep = <T extends { unitId: string }>(list: T[]): T[] => (list.some((x) => gone.has(x.unitId)) ? list.filter((x) => !gone.has(x.unitId)) : list);
  return {
    ...ws,
    units: ws.units.filter((u) => !gone.has(u.id)),
    notes: keep(ws.notes),
    papers: keep(ws.papers),
    bank: keep(ws.bank),
    marks: keep(ws.marks),
    results: keep(ws.results),
    attendance: keep(ws.attendance),
    handins: keep(ws.handins),
    second: keep(ws.second),
    sittings: keep(ws.sittings),
    lessons: keep(ws.lessons),
    plans: keep(ws.plans),
    taught: keep(ws.taught),
  };
}

/** What goes with these units, for the question before they are deleted. */
export function belongings(ws: Workspace, ids: Iterable<string>): string {
  const of = new Set(ids);
  const count = (list: { unitId: string }[], one: string, many = `${one}s`) => {
    const n = list.filter((x) => of.has(x.unitId)).length;
    return n ? [`${n} ${n === 1 ? one : many}`] : [];
  };
  const parts = [...count(ws.notes, 'lecture note'), ...count(ws.papers, 'paper'), ...count(ws.bank, 'bank question'), ...count(ws.marks.filter((m) => m.score !== null || m.special), 'mark'), ...count(ws.results, 'set of approved results', 'sets of approved results'), ...count(ws.plans, 'lesson plan'), ...count(ws.lessons, 'weekly lesson'), ...count(ws.taught, 'record of a lesson', 'records of lessons')];
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '');
}

/** Without a programme and everything that belongs to it. Students stay; their class is back if it is put back. */
export function removeProgramme(ws: Workspace, id: string): Workspace {
  const classes = new Set(ws.classes.filter((c) => c.programmeId === id).map((c) => c.id));
  return {
    ...removeUnits(ws, ws.units.filter((u) => u.programmeId === id).map((u) => u.id)),
    programmes: ws.programmes.filter((p) => p.id !== id),
    classes: ws.classes.filter((c) => !classes.has(c.id)),
  };
}

/** Bring a curriculum that was read again into the programme it belongs to: only units it does not have are added. */
export function addMissingUnits(ws: Workspace, programmeId: string, outline: Outline, referenceId?: string): { ws: Workspace; unitIds: string[] } {
  const mine = ws.units.filter((u) => u.programmeId === programmeId);
  const known = new Set(mine.flatMap((u) => [squash(u.title), squash(u.code)]).filter(Boolean));
  const units = outline.units.filter((u) => !known.has(squash(u.title)) && !(u.code && known.has(squash(u.code))));
  const made = applyOutline(ws, { ...outline, units }, { referenceId });
  const added = made.ws.units.filter((u) => made.unitIds.includes(u.id)).map((u) => ({ ...u, programmeId }));
  return {
    ws: { ...ws, units: [...ws.units, ...added], programmes: ws.programmes.map((p) => (p.id === programmeId && referenceId ? { ...p, sourceReferenceId: referenceId, updatedAt: now() } : p)) },
    unitIds: added.map((u) => u.id),
  };
}

/** The programme a curriculum was imported as before: by document, or by name. */
export const sameProgramme = (ws: Workspace, outline: Outline, referenceId?: string): Programme | undefined =>
  ws.programmes.find((p) => (referenceId && p.sourceReferenceId === referenceId) || squash(shortProgrammeName(p.title)) === squash(shortProgrammeName(outline.programme.title)));

export function applyUnitDetail(unit: Unit, d: UnitDetail): Unit {
  // Topics already in the unit keep their ids, so notes, bank questions and
  // papers linked to them stay linked when the outline is read again.
  const key = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const existing = new Map(unit.topics.map((t) => [key(t.title), t.id]));
  const used = new Set<string>();
  const topics: Topic[] = d.topics.map((t) => {
    const keep = existing.get(key(t.title));
    const id = keep && !used.has(keep) ? keep : uid('t-');
    used.add(id);
    return { id, title: t.title, hours: t.hours, objectives: t.objectives, subtopics: t.subtopics, practicals: t.practicals };
  });
  return {
    ...unit,
    hours: checkedHours(unit.hours),
    overview: d.overview || unit.overview,
    aims: d.aims.length ? d.aims : unit.aims,
    outcomes: d.learning_outcomes.length ? d.learning_outcomes : unit.outcomes,
    topics: topics.length ? topics : unit.topics,
    teachingMethods: d.teaching_methods.length ? d.teaching_methods : unit.teachingMethods,
    assessment: d.assessment || unit.assessment,
    references: d.references.length ? d.references : unit.references,
    hoursEstimated: topics.length ? d.hours_estimated : unit.hoursEstimated,
    analysed: topics.length > 0 || !needsOutline(unit),
    outlineSuggested: topics.length ? undefined : unit.outlineSuggested,
    updatedAt: now(),
  };
}

/** Sort units the way a timetable reads: year, semester, code. */
export function sortUnits<T extends Pick<Unit, 'year' | 'semester' | 'code' | 'title'>>(units: T[]): T[] {
  return [...units].sort((a, b) => a.year - b.year || a.semester - b.semester || a.code.localeCompare(b.code, undefined, { numeric: true }) || a.title.localeCompare(b.title));
}

/** Move one item of a list; `to` is the place it ends up in. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, item);
  return out;
}

/**
 * Change a unit's topics (order, hours, additions) and carry the new "Hours X–Y"
 * to its notes. Notes whose hours the tutor set by hand are left as they are.
 */
export function withTopics(ws: Workspace, unitId: string, topics: Topic[], t: string): Workspace {
  const unit = ws.units.find((u) => u.id === unitId);
  if (!unit) return ws;
  const before = hourRanges(unit.topics);
  const after = hourRanges(topics);
  return {
    ...ws,
    units: ws.units.map((u) => (u.id === unitId ? { ...u, topics, updatedAt: t } : u)),
    notes: ws.notes.map((n) => {
      const was = n.topicId ? before[n.topicId] : undefined;
      const is = n.topicId ? after[n.topicId] : undefined;
      if (n.unitId !== unitId || !was || !is || n.hourStart !== was.start || n.hourEnd !== was.end) return n;
      return was.start === is.start && was.end === is.end ? n : { ...n, hourStart: is.start, hourEnd: is.end, updatedAt: t };
    }),
  };
}
