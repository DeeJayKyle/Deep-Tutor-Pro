// The geometry of reading a page: from the text detector's heat map to
// slanted boxes, and from boxes to lines in reading order. No drawing, no
// model: tests/ocr.test.ts covers it.

/** A slanted rectangle: centre, size along the text and across it, slant in radians. */
export interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angle: number;
}
export interface Line extends Box {
  text: string;
  score: number;
}

type Point = [number, number];

function hull(points: Point[]): Point[] {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return points.length < 3 ? points : [...half(points), ...half([...points].reverse())];
}

/** The smallest rectangle around the points; its long side is taken as the direction of the text. */
export function smallestBox(points: Point[]): Box {
  const h = hull(points);
  let best: Box | null = null;
  for (let i = 0; i < h.length; i += 1) {
    const [a, b] = [h[i], h[(i + 1) % h.length]];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of h) {
      const [u, v] = [x * c + y * s, y * c - x * s];
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const [w, d, um, vm] = [u1 - u0, v1 - v0, (u0 + u1) / 2, (v0 + v1) / 2];
    if (!best || w * d < best.w * best.h) best = { cx: um * c - vm * s, cy: um * s + vm * c, w, h: d, angle };
  }
  if (!best) return { cx: points[0][0], cy: points[0][1], w: 0, h: 0, angle: 0 };
  // Slants between -45° and 45°: the text runs along the more horizontal side.
  let { w, h: d, angle } = best;
  angle = ((((angle + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI) - Math.PI / 2;
  if (Math.abs(angle) > Math.PI / 4) {
    angle -= (Math.sign(angle) * Math.PI) / 2;
    [w, d] = [d, w];
  }
  return { cx: best.cx, cy: best.cy, w, h: d, angle };
}

/** Text boxes in the detector's heat map (DB: each blob is a shrunken line, grown back here). */
export function findBoxes(map: Float32Array, width: number, height: number, { level = 0.2, sure = 0.45, grow = 1.4 } = {}): Box[] {
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const boxes: Box[] = [];
  for (let start = 0; start < map.length; start += 1) {
    if (seen[start] || map[start] <= level) continue;
    let sum = 0;
    let count = 0;
    const left = new Map<number, [number, number]>(); // row → first and last column
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      sum += map[i];
      count += 1;
      const row = left.get(y);
      if (!row) left.set(y, [x, x]);
      else if (x < row[0]) row[0] = x;
      else if (x > row[1]) row[1] = x;
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (seen[n] || map[n] <= level) continue;
          seen[n] = 1;
          stack.push(n);
        }
    }
    if (count < 6 || sum / count < sure) continue;
    const outline: Point[] = [];
    for (const [y, [a, b]] of left) outline.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]);
    const box = smallestBox(outline);
    if (Math.min(box.w, box.h) < 3) continue;
    const by = (box.w * box.h * grow) / (2 * (box.w + box.h));
    boxes.push({ ...box, w: box.w + 2 * by, h: box.h + 2 * by });
  }
  return boxes;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

interface Flat {
  l: Line;
  x0: number;
  x1: number;
  y: number;
  h: number;
}

/** Pieces side by side on the same line of the page. */
function toRows(items: Flat[]): Flat[][] {
  const rows: Flat[][] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(item.y - median(row.map((r) => r.y))) < 0.5 * Math.min(item.h, median(row.map((r) => r.h)))) row.push(item);
    else rows.push([item]);
  }
  for (const row of rows) row.sort((a, b) => a.x0 - b.x0);
  return rows;
}

/** The empty strip between two columns of running text, over as many rows as it lasts. Table cells do not count. */
function findColumns(rows: Flat[][], unit: number): { from: number; to: number; at: number } | null {
  let best: { from: number; to: number; at: number } | null = null;
  for (let from = 0; from < rows.length; from += 1) {
    for (let i = 1; i < rows[from].length; i += 1) {
      let [a, b] = [rows[from][i - 1].x1, rows[from][i].x0];
      if (b - a < unit * 0.6) continue;
      let to = from;
      for (let r = from + 1; r < rows.length; r += 1) {
        let [na, nb] = [a, b];
        for (const it of rows[r]) {
          if (it.x1 <= (a + b) / 2 || it.x1 <= b - unit * 0.6) na = Math.max(na, it.x1);
          else if (it.x0 >= a + unit * 0.6) nb = Math.min(nb, it.x0);
          else na = Infinity;
        }
        if (nb - na < unit * 0.6) break;
        [a, b] = [na, nb];
        to = r;
      }
      const at = (a + b) / 2;
      const all = rows.slice(from, to + 1).flat();
      const prose = [all.filter((x) => x.x1 <= at), all.filter((x) => x.x0 >= at)].every((side) => {
        if (side.length < 4) return false;
        const span = Math.max(...side.map((x) => x.x1)) - Math.min(...side.map((x) => x.x0));
        return span > unit * 10 && median(side.map((x) => x.x1 - x.x0)) > span * 0.7;
      });
      if (prose && (!best || to - from > best.to - best.from)) best = { from, to, at };
    }
  }
  return best;
}

function write(items: Flat[], unit: number): string[] {
  const rows = toRows(items);
  const cols = findColumns(rows, unit);
  if (cols) {
    const inside = rows.slice(cols.from, cols.to + 1).flat();
    return [rows.slice(0, cols.from).flat(), inside.filter((x) => x.x1 <= cols.at), inside.filter((x) => x.x1 > cols.at), rows.slice(cols.to + 1).flat()]
      .filter((part) => part.length)
      .flatMap((part) => ['', ...write(part, unit)]);
  }
  const y = rows.map((r) => median(r.map((i) => i.y)));
  const step = median(y.slice(1).map((v, i) => v - y[i]));
  return rows.flatMap((row, i) => {
    const text = row.reduce((s, it, j) => s + (j ? (it.x0 - row[j - 1].x1 > unit * 1.5 ? '   ' : ' ') : '') + it.l.text, '');
    return i && y[i] - y[i - 1] > step * 1.4 ? ['', text] : [text];
  });
}

/** The recognised lines as text: slant removed, columns one after the other, a blank line between paragraphs. */
export function inReadingOrder(lines: Line[]): string {
  if (!lines.length) return '';
  const slant = median(lines.filter((l) => l.w > l.h * 4).map((l) => l.angle));
  const [c, s] = [Math.cos(slant), Math.sin(slant)];
  const flat = lines.map((l) => {
    const x = l.cx * c + l.cy * s;
    return { l, x0: x - l.w / 2, x1: x + l.w / 2, y: l.cy * c - l.cx * s, h: l.h };
  });
  return write(flat, median(flat.map((f) => f.h)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Look-alikes from the models' wide alphabet that English and Latin-script pages never mean. */
export const tidy = (text: string): string =>
  text
    .replace(/°?℃/g, '°C')
    .replace(/(?<=[a-z])[μµ](?=[a-z])/g, 'u')
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)) // full-width forms
    .replace(/(?<=[A-Za-z])\|(?=[a-z])/g, 'l')
    .trim();

/** The most likely characters, step by step: repeats are merged and blanks (class 0) dropped. */
export function decode(odds: Float32Array, steps: number, classes: number, characters: string[]): { text: string; score: number } {
  let text = '';
  let last = 0;
  let sum = 0;
  let n = 0;
  for (let t = 0; t < steps; t += 1) {
    const from = t * classes;
    let best = 0;
    let top = odds[from];
    // Most steps are blank; nothing can beat more than half of the odds.
    if (top <= 0.5)
      for (let k = 1; k < classes; k += 1)
        if (odds[from + k] > top) {
          top = odds[from + k];
          best = k;
          if (top > 0.5) break;
        }
    if (best && best !== last) {
      text += characters[best - 1] ?? ' ';
      sum += top;
      n += 1;
    }
    last = best;
  }
  return { text: tidy(text), score: n ? sum / n : 0 };
}
