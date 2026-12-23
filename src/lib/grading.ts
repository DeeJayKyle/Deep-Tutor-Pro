import type { GradeBand, GradeComponent, MarkEntry, Student, Unit } from './model';

// Deterministic grading. Every score, weight, maximum and grade boundary is
// converted to a whole number of hundredths before any arithmetic, and sums of
// products are carried out exactly (BigInt), so the same marks always give the
// same final mark on every device. Decimals appear only at the edges: what the
// tutor types and what is displayed.

export const SCALE = 100;

/** 72.35 → 7235. Decimal noise beyond two places (0.1 + 0.2) is rounded away. */
export const toScaled = (n: number): number => Math.round(Number((n * SCALE).toPrecision(15)));
export const fromScaled = (n: number): number => n / SCALE;

/** Round a non-negative exact fraction half-up to a whole number. */
const divRound = (num: bigint, den: bigint): number => Number((num * 2n + den) / (den * 2n));

export interface UnitResult {
  scores: Record<string, number | null>; // componentId → raw score
  weighted: number | null; // final percentage, null when nothing entered
  complete: boolean; // every component has a score
  grade: string;
  points: number;
  remark: string;
  passed: boolean | null;
}

/** Final percentage from component scores, each entered out of its maxScore. */
export function weightedTotal(components: GradeComponent[], scores: Record<string, number | null | undefined>): { total: number | null; complete: boolean } {
  let any = false;
  let complete = components.length > 0;
  const parts: { score: bigint; weight: bigint; max: bigint }[] = [];
  let weightSum = 0n;
  for (const c of components) {
    const weight = BigInt(Math.max(0, toScaled(c.weight)));
    weightSum += weight;
    const v = scores[c.id];
    if (v === null || v === undefined || !Number.isFinite(v)) {
      complete = false;
      continue;
    }
    any = true;
    const max = toScaled(c.maxScore) || 100 * SCALE;
    parts.push({ score: BigInt(Math.min(Math.max(toScaled(v), 0), max)), weight, max: BigInt(max) });
  }
  if (!any) return { total: null, complete: false };
  if (weightSum === 0n) return { total: 0, complete };
  // Σ score/max · weight over a common denominator, then ÷ Σ weight: weights
  // that do not add to 100 are scaled so the result is still a percentage.
  const common = parts.reduce((d, p) => d * p.max, 1n);
  const sum = parts.reduce((s, p) => s + p.score * p.weight * (common / p.max), 0n);
  return { total: divRound(sum * 1000n, common * weightSum) / 10, complete };
}

export function gradeFor(percent: number | null, bands: GradeBand[]): GradeBand | null {
  if (percent === null) return null;
  const p = toScaled(percent);
  const sorted = [...bands].sort((a, b) => b.min - a.min);
  return sorted.find((b) => p >= toScaled(b.min)) ?? sorted[sorted.length - 1] ?? null;
}

export function scoresFor(marks: MarkEntry[], studentId: string, unitId: string): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const m of marks) if (m.studentId === studentId && m.unitId === unitId) out[m.componentId] = m.score;
  return out;
}

export function unitResult(
  marks: MarkEntry[],
  studentId: string,
  unitId: string,
  components: GradeComponent[],
  bands: GradeBand[],
  passMark: number,
): UnitResult {
  const scores = scoresFor(marks, studentId, unitId);
  const { total, complete } = weightedTotal(components, scores);
  const band = gradeFor(total, bands);
  return {
    scores,
    weighted: total,
    complete,
    grade: band?.grade ?? '',
    points: band?.points ?? 0,
    remark: band?.remark ?? '',
    passed: total === null ? null : toScaled(total) >= toScaled(passMark),
  };
}

/** Competition ranking ("1, 2, 2, 4"): equal scores share a position. */
export function rank(values: { id: string; value: number | null }[]): Record<string, number | null> {
  const scored = values.filter((v) => v.value !== null) as { id: string; value: number }[];
  scored.sort((a, b) => b.value - a.value);
  const out: Record<string, number | null> = {};
  scored.forEach((v, i) => {
    out[v.id] = i > 0 && scored[i - 1].value === v.value ? out[scored[i - 1].id] : i + 1;
  });
  for (const v of values) if (v.value === null) out[v.id] = null;
  return out;
}

export interface Stats {
  count: number;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  sd: number | null;
  passRate: number | null;
}

/** Mean of percentages to one decimal place, computed on whole hundredths. */
export function meanOf(values: number[]): number | null {
  if (!values.length) return null;
  const sum = values.reduce((s, v) => s + toScaled(v), 0);
  return Math.round(sum / (values.length * 10)) / 10;
}

export function stats(values: (number | null)[], passMark = 50): Stats {
  const v = values.filter((x): x is number => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return { count: 0, mean: null, median: null, min: null, max: null, sd: null, passRate: null };
  const n = v.length;
  const scaled = v.map(toScaled);
  const sum = scaled.reduce((s, x) => s + x, 0);
  const squares = scaled.reduce((s, x) => s + BigInt(x) * BigInt(x), 0n);
  const mid = Math.floor(n / 2);
  const median = n % 2 ? scaled[mid] : (scaled[mid - 1] + scaled[mid]) / 2;
  // Variance · n² is a whole number, so only the final square root is inexact.
  const variance = Number(BigInt(n) * squares - BigInt(sum) * BigInt(sum)) / (n * n);
  const pass = toScaled(passMark);
  return {
    count: n,
    mean: Math.round(sum / (n * 10)) / 10,
    median: Math.round(median / 10) / 10,
    min: v[0],
    max: v[n - 1],
    sd: Math.round(Math.sqrt(variance) / 10) / 10,
    passRate: Math.round((scaled.filter((x) => x >= pass).length * 1000) / n) / 10,
  };
}

/** Credit-weighted grade point average across units (units without credits count as 1). */
export function gpa(results: { unit: Unit; result: UnitResult }[]): number | null {
  let pts = 0n;
  let credits = 0n;
  for (const { unit, result } of results) {
    if (result.weighted === null) continue;
    const c = BigInt(toScaled(unit.creditUnits || 1));
    pts += BigInt(toScaled(result.points)) * c;
    credits += c;
  }
  return credits > 0n ? fromScaled(divRound(pts, credits)) : null;
}

/** Validate a typed score against a component's maximum. */
export function parseScore(input: string, max: number): { ok: true; value: number | null } | { ok: false; error: string } {
  const text = input.trim();
  if (text === '') return { ok: true, value: null };
  const value = Number(text.replace(',', '.'));
  if (!Number.isFinite(value)) return { ok: false, error: 'Enter a number' };
  if (value < 0) return { ok: false, error: 'Marks cannot be negative' };
  if (value > max) return { ok: false, error: `Maximum is ${max}` };
  return { ok: true, value: fromScaled(toScaled(value)) };
}

// -------------------------------------------------------------- validation --

export interface GradingIssue {
  level: 'error' | 'warning';
  message: string;
}

/** Problems with the assessment components (CATs, assignments, practicals, exam). */
export function validateComponents(components: GradeComponent[]): GradingIssue[] {
  const issues: GradingIssue[] = [];
  if (!components.length) return [{ level: 'error', message: 'Add at least one assessment component.' }];
  const total = components.reduce((s, c) => s + toScaled(c.weight), 0);
  if (total !== 100 * SCALE) issues.push({ level: 'error', message: `Weights add to ${fromScaled(total)}%, not 100%.` });
  const names = new Map<string, number>();
  for (const c of components) {
    if (!Number.isFinite(c.weight) || c.weight < 0) issues.push({ level: 'error', message: `${c.name}: the weight cannot be negative.` });
    else if (c.weight === 0) issues.push({ level: 'warning', message: `${c.name} has no weight, so its marks do not count.` });
    if (!Number.isFinite(c.maxScore) || c.maxScore <= 0) issues.push({ level: 'error', message: `${c.name}: “Out of” must be more than 0.` });
    const key = c.name.trim().toLowerCase();
    names.set(key, (names.get(key) ?? 0) + 1);
    if (names.get(key) === 2) issues.push({ level: 'warning', message: `Two components are called “${c.name}”; imports cannot tell them apart.` });
  }
  return issues;
}

/** Problems with the grade bands: gaps at the bottom, duplicates, points out of order. */
export function validateBands(bands: GradeBand[], passMark: number): GradingIssue[] {
  const issues: GradingIssue[] = [];
  if (!bands.length) return [{ level: 'error', message: 'Add at least one grade band.' }];
  const sorted = [...bands].sort((a, b) => b.min - a.min);
  if (sorted.some((b) => !Number.isFinite(b.min) || b.min < 0 || b.min > 100)) issues.push({ level: 'error', message: 'Band boundaries must be between 0 and 100.' });
  if (toScaled(sorted[sorted.length - 1].min) !== 0) issues.push({ level: 'error', message: `No band covers marks below ${sorted[sorted.length - 1].min}%. Add one starting at 0.` });
  sorted.forEach((b, i) => {
    const above = sorted[i - 1];
    if (!above) return;
    if (toScaled(above.min) === toScaled(b.min)) issues.push({ level: 'error', message: `${above.grade} and ${b.grade} both start at ${b.min}%.` });
    if (toScaled(b.points) > toScaled(above.points)) issues.push({ level: 'warning', message: `${b.grade} earns more grade points than ${above.grade}, which is a higher band.` });
  });
  const grades = sorted.map((b) => b.grade.trim().toUpperCase());
  const repeated = grades.find((g, i) => grades.indexOf(g) !== i);
  if (repeated) issues.push({ level: 'warning', message: `Grade ${repeated} is used for more than one band.` });
  if (passMark < 0 || passMark > 100) issues.push({ level: 'error', message: 'The pass mark must be between 0 and 100.' });
  return issues;
}

export const BORDERLINE_MARGIN = 2;

/** 'above' or 'below' when a final mark is within 2 percentage points of the pass mark. */
export function borderline(total: number | null, passMark: number, margin = BORDERLINE_MARGIN): 'above' | 'below' | null {
  if (total === null) return null;
  const gap = toScaled(total) - toScaled(passMark);
  if (Math.abs(gap) > toScaled(margin)) return null;
  return gap >= 0 ? 'above' : 'below';
}

export interface MarkGap {
  studentId: string;
  unitId: string;
  components: string[]; // component names
}

export interface MarksAudit {
  missing: MarkGap[];
  outOfRange: MarkGap[];
  borderline: { studentId: string; unitId: string; total: number; side: 'above' | 'below' }[];
  settings: GradingIssue[];
  /** Nothing would make the exported results wrong or incomplete. */
  clean: boolean;
}

/** Students who are not expected to have marks. */
const EXEMPT = new Set<Student['status']>(['Deferred', 'Discontinued', 'Suspended']);

/** Everything worth checking before marks leave the app: gaps, impossible scores, near-passes. */
export function auditMarks(input: {
  students: Pick<Student, 'id' | 'status'>[];
  units: Pick<Unit, 'id'>[];
  marks: MarkEntry[];
  components: GradeComponent[];
  bands: GradeBand[];
  passMark: number;
}): MarksAudit {
  const { students, units, marks, components, bands, passMark } = input;
  const byCell = new Map(marks.map((m) => [`${m.studentId}|${m.unitId}|${m.componentId}`, m.score]));
  const audit: MarksAudit = { missing: [], outOfRange: [], borderline: [], settings: [...validateComponents(components), ...validateBands(bands, passMark)], clean: true };
  for (const unit of units) {
    for (const s of students) {
      const scores: Record<string, number | null> = {};
      const missing: string[] = [];
      const bad: string[] = [];
      for (const c of components) {
        const v = byCell.get(`${s.id}|${unit.id}|${c.id}`) ?? null;
        scores[c.id] = v;
        if (v === null) {
          if (c.weight > 0) missing.push(c.name);
        } else if (v < 0 || toScaled(v) > toScaled(c.maxScore)) bad.push(c.name);
      }
      if (missing.length && !EXEMPT.has(s.status)) audit.missing.push({ studentId: s.id, unitId: unit.id, components: missing });
      if (bad.length) audit.outOfRange.push({ studentId: s.id, unitId: unit.id, components: bad });
      const { total, complete } = weightedTotal(components, scores);
      const side = complete ? borderline(total, passMark) : null;
      if (side && total !== null) audit.borderline.push({ studentId: s.id, unitId: unit.id, total, side });
    }
  }
  audit.clean = !audit.missing.length && !audit.outOfRange.length && !audit.settings.some((i) => i.level === 'error');
  return audit;
}
