import type { BankQuestion } from './model';

// Questions that ask the same thing in nearly the same words.

const COMMON = new Set('a an and are as at be by for from in is it of on or that the to was were which with what how following one'.split(' '));
const words = (q: BankQuestion) => new Set(`${q.prompt} ${q.options.join(' ')}`.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !COMMON.has(w)));

/** Groups of two or more questions of one unit that share most of their words. */
export function similarQuestions(bank: BankQuestion[], atLeast = 0.75): BankQuestion[][] {
  const units = new Map<string, { q: BankQuestion; w: Set<string> }[]>();
  for (const q of bank) {
    const w = words(q);
    if (w.size) units.set(q.unitId, [...(units.get(q.unitId) ?? []), { q, w }]);
  }
  const out: BankQuestion[][] = [];
  for (const list of units.values()) {
    list.sort((a, b) => a.w.size - b.w.size);
    const group = new Map<string, BankQuestion[]>();
    list.forEach((a, i) => {
      for (let k = i + 1; k < list.length && a.w.size >= list[k].w.size * atLeast; k += 1) {
        const b = list[k];
        let both = 0;
        for (const x of a.w) if (b.w.has(x)) both += 1;
        if (both / (a.w.size + b.w.size - both) < atLeast) continue;
        const [ga, gb] = [group.get(a.q.id) ?? [a.q], group.get(b.q.id) ?? [b.q]];
        if (ga === gb) continue;
        const joined = [...ga, ...gb];
        for (const q of joined) group.set(q.id, joined);
      }
    });
    out.push(...new Set(group.values()));
  }
  return out;
}
