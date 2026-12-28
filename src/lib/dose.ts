// Works a weight-based dose out again with plain arithmetic, so that a tutor
// can compare it with what the AI wrote. It only answers when the question
// states every figure exactly once; anything else is left alone.

export interface DoseFigure {
  label: string;
  value: number;
  unit: string;
}

const NUM = '(\\d+(?:[.,]\\d+)?)';
const UNIT = '(mg|mcg|µg|μg|micrograms?|grams?|g|units?|iu)';
const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, six: 6 };
const num = (s: string) => Number(s.replace(',', '.'));
const unitOf = (u: string): string => {
  const s = u.toLowerCase();
  if (s === 'mg') return 'mg';
  if (s === 'g' || s.startsWith('gram')) return 'g';
  if (s === 'iu' || s.startsWith('unit')) return 'units';
  return 'mcg';
};
/** How many micrograms one of these is; null for units, which are not a weight. */
const MICRO: Record<string, number | null> = { mcg: 1, mg: 1000, g: 1_000_000, units: null };
const convert = (value: number, from: string, to: string): number | null => (from === to ? value : MICRO[from] && MICRO[to] ? (value * MICRO[from]!) / MICRO[to]! : null);

function dosesADay(text: string): number | null {
  const found = new Set<number>();
  for (const m of text.matchAll(/\b(\d+|one|two|three|four|six)\s+(?:equal(?:ly)?\s+)?divided\s+doses/g)) found.add(COUNT[m[1]] ?? Number(m[1]));
  for (const m of text.matchAll(/\b(?:every\s+(\d+)\s*(?:hours|hourly|hrs|h)\b|(\d+)[\s-]hourly\b|q(\d+)h\b)/g)) found.add(24 / Number(m[1] ?? m[2] ?? m[3]));
  for (const m of text.matchAll(/\b(once|twice|(?:three|four|3|4)\s+times)\s+(?:a\s+day|daily|per\s+day)/g)) found.add(m[1] === 'once' ? 1 : m[1] === 'twice' ? 2 : /^(three|3)/.test(m[1]) ? 3 : 4);
  for (const m of text.matchAll(/\b(bd|bid|tds|tid|qds|qid)\b/g)) found.add({ bd: 2, bid: 2, tds: 3, tid: 3, qds: 4, qid: 4 }[m[1]]!);
  const [n] = found;
  return found.size === 1 && Number.isInteger(n) && n > 0 ? n : null;
}

/** The figures of a dose question; null when it is not one, or not complete and unambiguous. */
export function workOutDose(question: string): DoseFigure[] | null {
  const text = question.toLowerCase().replace(/\s+/g, ' ');
  const weights = [...text.matchAll(new RegExp(`${NUM}\\s*(?:kg|kilograms?)\\b`, 'g'))];
  const rates = [...text.matchAll(new RegExp(`(-\\s*|–\\s*|to\\s+)?${NUM}\\s*${UNIT}\\s*(?:/|per)\\s*kg(?:\\s*(?:/|per|a|every)?\\s*(day|24\\s*h(?:ours|rs)?|dose|d\\b|hours?|hr?\\b|min(?:ute)?))?`, 'g'))];
  if (weights.length !== 1 || rates.length !== 1) return null;
  const [, range, amount, unitText, period = ''] = rates[0];
  if (range || !/^(day|24|dose|d$)/.test(period)) return null;
  const weight = num(weights[0][1]);
  const unit = unitOf(unitText);
  const total = num(amount) * weight;
  if (!(total > 0)) return null;
  const times = dosesADay(text);
  const out: DoseFigure[] = [];
  let single: number | null;
  if (period === 'dose') {
    single = total;
    out.push({ label: 'Each dose', value: total, unit });
    if (times) out.push({ label: 'In a day', value: total * times, unit });
  } else {
    single = times ? total / times : null;
    out.push({ label: 'In a day', value: total, unit });
    if (single) out.push({ label: `Each of ${times} doses`, value: single, unit });
  }
  const strengths = [...text.matchAll(new RegExp(`${NUM}\\s*${UNIT}\\s*(?:/|per|in)\\s*(\\d+(?:[.,]\\d+)?)?\\s*ml\\b`, 'g'))];
  if (single && strengths.length === 1) {
    const [, content, contentUnit, volume] = strengths[0];
    const same = convert(single, unit, unitOf(contentUnit));
    if (same !== null && num(content) > 0) out.push({ label: 'Volume of each dose', value: (same / num(content)) * (volume ? num(volume) : 1), unit: 'mL' });
  }
  return out;
}

export const figureText = (f: DoseFigure): string => `${Number(f.value.toPrecision(f.value >= 1000 ? 6 : 4)).toLocaleString('en', { maximumFractionDigits: 3 })} ${f.unit}`;

/** The figures an answer does not give, within the rounding of one part in fifty. */
export function notIn(answer: string, figures: DoseFigure[]): DoseFigure[] {
  const said = [...answer.replace(/(\d),(?=\d{3}\b)/g, '$1').matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  return figures.filter((f) => !said.some((n) => Math.abs(n - f.value) <= f.value / 50));
}

/** Whether an answer gives an amount of a medicine. */
export const givesDose = (text: string): boolean => /\d\s*(?:mg|mcg|µg|μg|micrograms?|units|iu|mmol|mL)\b/i.test(text) && /\b(dose|doses|dosage|dosing|tablets?|infusion|inject|administer|oral|orally|iv|im)\b/i.test(text);
