export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** What changed between two texts, line by line. Very long texts are compared at their changed middle only. */
export function diffLines(before: string, after: string): DiffLine[] {
  const [a, b] = [before.split('\n'), after.split('\n')];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const [x, y] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];
  const same = (text: string): DiffLine => ({ kind: 'same', text });
  const middle: DiffLine[] = [];
  if (x.length * y.length > 4_000_000) middle.push(...x.map((text): DiffLine => ({ kind: 'removed', text })), ...y.map((text): DiffLine => ({ kind: 'added', text })));
  else {
    // The longest common run of lines, from the end.
    const w = y.length + 1;
    const len = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i -= 1) for (let j = y.length - 1; j >= 0; j -= 1) len[i * w + j] = x[i] === y[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        middle.push(same(x[i]));
        i += 1;
        j += 1;
      } else if (i < x.length && (j >= y.length || len[(i + 1) * w + j] >= len[i * w + j + 1])) middle.push({ kind: 'removed', text: x[i++] });
      else middle.push({ kind: 'added', text: y[j++] });
    }
  }
  return [...a.slice(0, head).map(same), ...middle, ...a.slice(a.length - tail).map(same)];
}
