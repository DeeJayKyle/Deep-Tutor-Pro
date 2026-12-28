// Whether what AI read out of a document is really in it: compared word for
// word, on the device. It proves nothing about meaning, but shows the tutor
// where to look.

const words = (s: string): string[] => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) ?? [];
const SMALL = new Set(['the', 'and', 'of', 'for', 'in', 'to', 'an', 'a', 'with', 'on', 'or', 'by', 'its', 'their']);

/** Those of the items that the text does not contain, not even with a few words in between. */
export function notIn(text: string, items: string[]): string[] {
  const all = words(text);
  const line = ` ${all.join(' ')} `;
  const at = new Map<string, number[]>();
  all.forEach((w, i) => (at.get(w) ?? at.set(w, []).get(w)!).push(i));
  return items.filter((item) => {
    const full = words(item);
    if (!full.length || line.includes(` ${full.join(' ')} `)) return false;
    const wanted = [...new Set(full.filter((w) => !SMALL.has(w)))];
    if (!wanted.length || wanted.some((w) => !at.has(w))) return true;
    // Broken over lines or columns: all words close together.
    const rare = wanted.reduce((a, b) => (at.get(b)!.length < at.get(a)!.length ? b : a));
    const reach = wanted.length * 3 + 12;
    return !at.get(rare)!.some((i) => wanted.every((w) => at.get(w)!.some((k) => Math.abs(k - i) <= reach)));
  });
}
