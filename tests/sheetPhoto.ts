// A photo of a filled answer sheet, drawn from its geometry: tilted, shaded and with a little noise.
import { bubble, encodeStrip, formCode, pageItems, paperCode, studentCode } from '../src/lib/omr';
import type { Paper } from '../src/lib/model';

type Point = [number, number];
/** Darkness (0–1) on the sheet at a place in millimetres. */
function sheet(paper: Paper, student: string | null, marks: Record<number, [option: number, ink: number][]>, page = 0) {
  const bits = encodeStrip({ paper: paperCode(paper.id), form: formCode(paper), student: student ? studentCode(student) : 0, page });
  const circles = pageItems(paper, page).flatMap((x, slot) => x.question.options.map((_, o) => ({ at: bubble(slot, o), ink: marks[slot]?.find(([k]) => k === o)?.[1] ?? 0 })));
  // Circles by the square millimetre they touch: looking at all of them for every pixel takes seconds.
  const near = new Map<number, (typeof circles)[number]>();
  for (const c of circles) for (let y = Math.floor(c.at[1] - 2.5); y <= c.at[1] + 2.5; y += 1) for (let x = Math.floor(c.at[0] - 2.5); x <= c.at[0] + 2.5; x += 1) if (!near.has(y * 1000 + x) || Math.hypot(x + 0.5 - c.at[0], y + 0.5 - c.at[1]) < Math.hypot(x + 0.5 - near.get(y * 1000 + x)!.at[0], y + 0.5 - near.get(y * 1000 + x)!.at[1])) near.set(y * 1000 + x, c);
  return (x: number, y: number): number => {
    for (const [cx, cy] of [[14, 14], [196, 14], [196, 283], [14, 283]]) if (Math.abs(x - cx) <= 4 && Math.abs(y - cy) <= 4) return 1;
    const [i, j] = [Math.floor((x - 51) / 4.5), Math.floor((y - 7.5) / 4.5)];
    if (i >= 0 && i < 24 && j >= 0 && j < 3) return bits[j * 24 + i];
    const c = near.get(Math.floor(y) * 1000 + Math.floor(x));
    const d = c ? Math.hypot(x - c.at[0], y - c.at[1]) : 9;
    return d > 2.5 ? 0 : Math.max(d > 2.1 ? 0.7 : 0, d < 2.2 ? c!.ink : 0);
  };
}
export interface Photo {
  width: number;
  height: number;
  data: Uint8Array;
}
/** `corners`: where the corners of the page are in the photo, clockwise from its top left. */
export function photo(paper: Paper, student: string | null, marks: Record<number, [number, number][]>, opts: { corners?: Point[]; width?: number; height?: number; page?: number; shade?: number } = {}): Photo {
  const { width = 1000, height = 1400, shade = 0.35, corners = [[90, 70], [920, 110], [950, 1330], [40, 1290]] } = opts;
  const dark = sheet(paper, student, marks, opts.page);
  const data = new Uint8Array(width * height);
  // From the photo back to the page.
  const m: number[][] = [];
  corners.forEach(([u, v], i) => {
    const [x, y] = [[0, 0], [210, 0], [210, 297], [0, 297]][i];
    m.push([u, v, 1, 0, 0, 0, -x * u, -x * v, x], [0, 0, 0, u, v, 1, -y * u, -y * v, y]);
  });
  for (let c = 0; c < 8; c += 1) {
    const p = m.slice(c).reduce((b, r, i) => (Math.abs(r[c]) > Math.abs(m[b][c]) ? i + c : b), c);
    [m[c], m[p]] = [m[p], m[c]];
    m.forEach((r, i) => {
      if (i === c) return;
      const f = r[c] / m[c][c];
      for (let k = c; k < 9; k += 1) r[k] -= f * m[c][k];
    });
  }
  const h = m.map((r, i) => r[8] / r[i]);
  let seed = 7;
  for (let v = 0; v < height; v += 1)
    for (let u = 0; u < width; u += 1) {
      const d = h[6] * u + h[7] * v + 1;
      const x = (h[0] * u + h[1] * v + h[2]) / d;
      const y = (h[3] * u + h[4] * v + h[5]) / d;
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const on = x >= 0 && y >= 0 && x <= 210 && y <= 297;
      const light = on ? 235 * (1 - shade * (u / width)) : 80;
      data[v * width + u] = Math.max(0, Math.min(255, light * (1 - 0.85 * (on ? dark(x, y) : 0)) + (seed % 13) - 6));
    }
  return { width, height, data };
}
/** The same as a file a browser opens. */
export function bmp({ width, height, data }: Photo): Buffer {
  const row = Math.ceil((width * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * height);
  out.write('BM');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(-height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out.fill(data[y * width + x], 54 + y * row + x * 3, 57 + y * row + x * 3);
  return out;
}
