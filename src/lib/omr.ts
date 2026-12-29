import type { jsPDF } from 'jspdf';
import { fingerprint, fullName } from './workspace';
import type { Paper, Question, Student } from './model';
import { numbered } from './papers';

// Answer sheets for multiple-choice questions: printed with a black square in
// each corner and a strip of cells that names the paper, the student and the
// page, and read from a photo or scan. Reading is geometry on the pixels: no
// model, and nothing leaves the device. All measures are millimetres on A4.

const SQUARE = 8;
const CORNERS: Point[] = [[14, 14], [196, 14], [196, 283], [14, 283]];
const STRIP = { x: 51, y: 7.5, cell: 4.5, cols: 24, rows: 3 };
const GRID = { x: 16, y: 66, column: 60, row: 8, rows: 25, columns: 3, first: 13, pitch: 6.4, radius: 2.3 };
const PER_PAGE = GRID.rows * GRID.columns;
export const MOST_OPTIONS = 8;

type Point = [number, number];
export interface SheetItem {
  question: Question;
  number: number;
}
/** The questions of a paper that can be answered on the sheet. */
export const sheetItems = (paper: Pick<Paper, 'sections'>): SheetItem[] => numbered(paper).filter((x) => x.question.options.length > 1 && x.question.options.length <= MOST_OPTIONS);
export const sheetPages = (paper: Pick<Paper, 'sections'>): number => Math.ceil(sheetItems(paper).length / PER_PAGE);

const hash = (text: string, bits: number): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  return (h ^ (h >>> 13)) >>> 0 & (2 ** bits - 1);
};
export const paperCode = (id: string): number => hash(id, 20);
/** 0 is a sheet without a name. */
export const studentCode = (id: string): number => hash(id, 20) || 1;
/** Changes when questions or options are moved, added or reworded. */
export const formCode = (paper: Pick<Paper, 'sections'>): number => hash(fingerprint(JSON.stringify(sheetItems(paper).map((x) => [x.question.id, x.question.options]))), 12);

export interface SheetCode {
  paper: number;
  form: number;
  student: number;
  page: number;
}
function crc(bits: number[]): number {
  let c = 0xffff;
  for (const b of bits) {
    const top = ((c >> 15) & 1) ^ b;
    c = (c << 1) & 0xffff;
    if (top) c ^= 0x1021;
  }
  return c;
}
const toBits = (n: number, count: number) => Array.from({ length: count }, (_, i) => (n >> (count - 1 - i)) & 1);
const fromBits = (b: number[]) => b.reduce((n, x) => n * 2 + x, 0);
export function encodeStrip(c: SheetCode): number[] {
  const bits = [...toBits(c.paper, 20), ...toBits(c.form, 12), ...toBits(c.student, 20), ...toBits(c.page, 4)];
  return [...bits, ...toBits(crc(bits), 16)];
}
export function decodeStrip(bits: number[]): SheetCode | null {
  if (bits.length !== 72 || crc(bits.slice(0, 56)) !== fromBits(bits.slice(56))) return null;
  return { paper: fromBits(bits.slice(0, 20)), form: fromBits(bits.slice(20, 32)), student: fromBits(bits.slice(32, 52)), page: fromBits(bits.slice(52, 56)) };
}

const stripCell = (i: number): Point => [STRIP.x + ((i % STRIP.cols) + 0.5) * STRIP.cell, STRIP.y + (Math.floor(i / STRIP.cols) + 0.5) * STRIP.cell];
/** Centre of a bubble: the how-manieth question of the page, and the option. */
export function bubble(slot: number, option: number): Point {
  const column = Math.floor(slot / GRID.rows);
  return [GRID.x + column * GRID.column + GRID.first + option * GRID.pitch, GRID.y + (slot % GRID.rows) * GRID.row];
}

// ------------------------------------------------------------------ printing --

/** One set of pages for each student, or one without a name. */
export async function drawSheets(pdf: jsPDF, paper: Paper, students: Student[], head: { unit: string; institution: string }): Promise<void> {
  const items = sheetItems(paper);
  const pages = sheetPages(paper);
  const form = formCode(paper);
  let first = true;
  const { textWriter, addSymbols, needsSymbols } = await import('./pdfText');
  const names = [paper.title, head.unit, head.institution, ...students.map((s) => fullName(s) + s.regNo)].join(' ');
  const writer = textWriter(pdf, needsSymbols(names) && (await addSymbols(pdf)));
  // The writer places text by its baseline, in the unit of the document.
  const text = (s: string, x: number, y: number, size: number, width: number, style: 'normal' | 'bold' = 'normal') => {
    const line = writer.lines([{ text: s }] as never, size, width, style)[0];
    let at = x;
    for (const b of line?.boxes ?? []) {
      b.draw(at, y);
      at += b.width;
    }
  };
  for (const s of students.length ? students : [undefined])
    for (let page = 0; page < pages; page += 1) {
      if (!first) pdf.addPage();
      first = false;
      pdf.setFillColor(0, 0, 0);
      for (const [x, y] of CORNERS) pdf.rect(x - SQUARE / 2, y - SQUARE / 2, SQUARE, SQUARE, 'F');
      encodeStrip({ paper: paperCode(paper.id), form, student: s ? studentCode(s.id) : 0, page }).forEach((bit, i) => {
        const [x, y] = stripCell(i);
        if (bit) pdf.rect(x - STRIP.cell / 2, y - STRIP.cell / 2, STRIP.cell, STRIP.cell, 'F');
      });
      pdf.setTextColor(20, 20, 20);
      text([head.institution, head.unit].filter(Boolean).join(' · '), 16, 29, 9, 178);
      text(paper.title + (pages > 1 ? ` (sheet ${page + 1} of ${pages})` : ''), 16, 35, 12, 178, 'bold');
      if (s) {
        text(fullName(s), 16, 43, 12, 110, 'bold');
        text(s.regNo, 130, 43, 12, 60);
      } else {
        text('Name:', 16, 43, 10, 20);
        text('Reg. no.:', 125, 43, 10, 20);
        pdf.setDrawColor(90, 90, 90).setLineWidth(0.2).line(29, 43.5, 120, 43.5).line(142, 43.5, 194, 43.5);
      }
      text('Fill the circle of one answer completely, with a dark pen or pencil. Keep the black squares clean.', 16, 51, 8.5, 178);
      pdf.setLineWidth(0.3);
      items.slice(page * PER_PAGE, (page + 1) * PER_PAGE).forEach((item, slot) => {
        const [bx, by] = bubble(slot, 0);
        pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor(20, 20, 20).text(`${item.number}.`, bx - 4.5, by + 1.1, { align: 'right' });
        item.question.options.forEach((_, o) => {
          const [x, y] = bubble(slot, o);
          pdf.setDrawColor(70, 70, 70).circle(x, y, GRID.radius, 'S');
          pdf.setFont('helvetica', 'normal').setFontSize(7).setTextColor(150, 150, 150).text(String.fromCharCode(65 + o), x, y + 0.9, { align: 'center' });
        });
      });
    }
}
export async function sheetsPdf(paper: Paper, students: Student[], head: { unit: string; institution: string }): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  await drawSheets(pdf, paper, students, head);
  return pdf.output('blob');
}

// ------------------------------------------------------------------- reading --

export interface Gray {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}
export function toGray(rgba: { width: number; height: number; data: Uint8ClampedArray }): Gray {
  const data = new Uint8Array(rgba.width * rgba.height);
  for (let i = 0, k = 0; i < data.length; i += 1, k += 4) data[i] = (rgba.data[k] * 77 + rgba.data[k + 1] * 150 + rgba.data[k + 2] * 29) >> 8;
  return { width: rgba.width, height: rgba.height, data };
}

interface Blob4 {
  x: number;
  y: number;
  area: number;
}
/** Solid, squarish dark spots: the corner squares, and whatever looks like them. */
function spots({ width: w, height: h, data }: Gray): Blob4[] {
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let row = 0;
    for (let x = 0; x < w; x += 1) {
      row += data[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  const long = Math.max(w, h);
  const r = Math.round(long / 14);
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(h, y + r + 1)];
    for (let x = 0; x < w; x += 1) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
      const mean = (sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      if (data[y * w + x] < mean * 0.68) dark[y * w + x] = 1;
    }
  }
  const out: Blob4[] = [];
  const stack: number[] = [];
  for (let start = 0; start < dark.length; start += 1) {
    if (dark[start] !== 1) continue;
    let [n, sx, sy, x0, x1, y0, y1] = [0, 0, 0, w, 0, h, 0];
    stack.push(start);
    dark[start] = 2;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      n += 1;
      sx += x;
      sy += y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && dark[p - 1] === 1) (dark[p - 1] = 2), stack.push(p - 1);
      if (x < w - 1 && dark[p + 1] === 1) (dark[p + 1] = 2), stack.push(p + 1);
      if (y > 0 && dark[p - w] === 1) (dark[p - w] = 2), stack.push(p - w);
      if (y < h - 1 && dark[p + w] === 1) (dark[p + w] = 2), stack.push(p + w);
    }
    const [bw, bh] = [x1 - x0 + 1, y1 - y0 + 1];
    const side = Math.max(bw, bh);
    if (side >= long * 0.01 && side <= long * 0.09 && Math.min(bw, bh) >= side * 0.55 && n >= bw * bh * 0.55) out.push({ x: sx / n, y: sy / n, area: n });
  }
  return out;
}

type Matrix = number[];
/** The projection that takes four points to four others. */
function projection(from: Point[], to: Point[]): Matrix | null {
  const m: number[][] = [];
  from.forEach(([x, y], i) => {
    const [u, v] = to[i];
    m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let c = 0; c < 8; c += 1) {
    let best = c;
    for (let r = c + 1; r < 8; r += 1) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    if (Math.abs(m[best][c]) < 1e-9) return null;
    [m[c], m[best]] = [m[best], m[c]];
    for (let r = 0; r < 8; r += 1) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      if (f) for (let k = c; k < 9; k += 1) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[8] / row[i]);
}
const project = (m: Matrix, [x, y]: Point): Point => {
  const d = m[6] * x + m[7] * y + 1;
  return [(m[0] * x + m[1] * y + m[2]) / d, (m[3] * x + m[4] * y + m[5]) / d];
};

export type Answer = { choice: number | null; doubt: '' | 'blank' | 'double' | 'faint' };
export interface ReadSheet extends SheetCode {
  /** For each question of this page, in order. */
  answers: Answer[];
  /** From millimetres on the sheet to pixels of the photo. */
  place: Matrix;
}
export const onPhoto = (s: Pick<ReadSheet, 'place'>, p: Point): Point => project(s.place, p);

const SHORT = 'The four black squares and the strip at the top could not be found. Lay the sheet flat, get all four corners into the photo, and avoid shadows.';
/** Where the sheet is in a photo, and which one it is. Throws, in words, when none is found. */
export function findSheet(img: Gray): SheetCode & { place: Matrix } {
  const at = (p: Point): number => {
    const [x, y] = [Math.round(p[0]), Math.round(p[1])];
    return x < 0 || y < 0 || x >= img.width || y >= img.height ? 255 : img.data[y * img.width + x];
  };
  const all = spots(img);
  const pick = (score: (b: Blob4) => number) => [...all].sort((a, b) => score(a) - score(b)).slice(0, 7);
  const [a, b, c, d] = [pick((s) => s.x + s.y), pick((s) => s.y - s.x), pick((s) => -s.x - s.y), pick((s) => s.x - s.y)];
  for (const p of a)
    for (const q of b)
      for (const r of c)
        for (const s of d) {
          const four = [p, q, r, s];
          if (new Set(four).size < 4) continue;
          const areas = four.map((x) => x.area);
          if (Math.max(...areas) > 3 * Math.min(...areas)) continue;
          const width = Math.hypot(q.x - p.x, q.y - p.y);
          const height = Math.hypot(s.x - p.x, s.y - p.y);
          const side = Math.sqrt(p.area);
          // The squares are 8 mm on a frame of 182 by 269 mm.
          if (Math.min(width, height) < side * 12 || Math.max(width, height) > side * 60) continue;
          for (let turn = 0; turn < 4; turn += 1) {
            const place = projection(CORNERS, four.map((_, i) => four[(i + turn) % 4]).map((x): Point => [x.x, x.y]));
            if (!place) continue;
            const cells = Array.from({ length: 72 }, (_, i) => {
              const [x, y] = stripCell(i);
              let sum = 0;
              for (const [dx, dy] of [[0, 0], [-0.9, 0], [0.9, 0], [0, -0.9], [0, 0.9]]) sum += at(project(place, [x + dx, y + dy]));
              return sum / 5;
            });
            const middle = (Math.min(...cells) + Math.max(...cells)) / 2;
            const code = decodeStrip(cells.map((v) => (v < middle ? 1 : 0)));
            if (code) return { ...code, place };
          }
        }
  throw new Error(SHORT);
}

const FILLED = 0.3;
const FAINT = 0.14;
/** Which circles are filled. `options` says how many each question of the page has. */
export function readAnswers(img: Gray, place: Matrix, options: number[]): Answer[] {
  const at = (p: Point): number => {
    const [x, y] = project(place, p);
    const [x0, y0] = [Math.floor(x), Math.floor(y)];
    if (x0 < 0 || y0 < 0 || x0 >= img.width - 1 || y0 >= img.height - 1) return 255;
    const [fx, fy, i] = [x - x0, y - y0, y0 * img.width + x0];
    const { data, width: w } = img;
    return (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + w] * (1 - fx) + data[i + w + 1] * fx) * fy;
  };
  const ring = Array.from({ length: 12 }, (_, i): Point => [Math.cos((i * Math.PI) / 6), Math.sin((i * Math.PI) / 6)]);
  const inside: Point[] = [[0, 0], ...ring.map(([x, y]): Point => [x * 1.45, y * 1.45]), ...ring.filter((_, i) => i % 2).map(([x, y]): Point => [x * 0.75, y * 0.75])];
  // Paper is never quite flat: every five rows look for their circles within a millimetre and a half.
  const shift = new Map<number, Point>();
  options.forEach((_, slot) => {
    const block = Math.floor(slot / 5);
    if (shift.has(block)) return;
    const slots = options.map((n, s) => [s, n]).filter(([s]) => Math.floor(s / 5) === block);
    let best = -1;
    for (let dx = -1.5; dx <= 1.5; dx += 0.3)
      for (let dy = -1.5; dy <= 1.5; dy += 0.3) {
        let sum = 0;
        let n = 0;
        for (const [s, count] of slots)
          for (let o = 0; o < count; o += 1) {
            const [x, y] = bubble(s, o);
            for (const [cx, cy] of ring) {
              sum += 255 - at([x + dx + cx * GRID.radius, y + dy + cy * GRID.radius]);
              sum -= 255 - at([x + dx + cx * (GRID.radius + 0.75), y + dy + cy * (GRID.radius + 0.75)]);
              n += 1;
            }
          }
        // Not moved without a reason.
        const score = sum / n - Math.hypot(dx, dy) * 1.5;
        if (score > best) (best = score), shift.set(block, [dx, dy]);
      }
    if (!shift.has(block)) shift.set(block, [0, 0]);
  });
  const darkness = options.map((count, slot) => {
    const [dx, dy] = shift.get(Math.floor(slot / 5))!;
    return Array.from({ length: count }, (_, o) => {
      const [x, y] = bubble(slot, o);
      // The paper right beside the circle, so that a shadow does not count as ink.
      const paper = [[-GRID.pitch / 2, -3], [GRID.pitch / 2, -3], [-GRID.pitch / 2, 3], [GRID.pitch / 2, 3]].map(([px, py]) => at([x + dx + px, y + dy + py])).sort((p, q) => q - p);
      const white = Math.max(30, (paper[0] + paper[1]) / 2);
      const ink = inside.reduce((n, [px, py]) => n + at([x + dx + px, y + dy + py]), 0) / inside.length;
      return Math.max(0, 1 - ink / white);
    });
  });
  // What an empty circle measures, with its printed letter.
  const sorted = darkness.flat().sort((p, q) => p - q);
  const empty = Math.min(0.25, sorted[Math.floor(sorted.length * 0.3)] ?? 0);
  return darkness.map((row): Answer => {
    const marks = row.map((v, i) => ({ i, v: (v - empty) / (1 - empty) })).sort((p, q) => q.v - p.v);
    const [one, two] = marks;
    if (one.v < FAINT) return { choice: null, doubt: 'blank' };
    if (one.v < FILLED) return { choice: one.i, doubt: 'faint' };
    if (two && two.v >= FILLED * 0.8 && two.v > one.v * 0.55) return { choice: null, doubt: 'double' };
    // Something was rubbed out or crossed out beside it.
    return { choice: one.i, doubt: two && two.v >= FAINT * 1.4 ? 'faint' : '' };
  });
}

/** The options of the questions on one page of a paper's sheet. */
export const pageItems = (paper: Pick<Paper, 'sections'>, page: number): SheetItem[] => sheetItems(paper).slice(page * PER_PAGE, (page + 1) * PER_PAGE);
export function readSheet(img: Gray, papers: Paper[]): { sheet: ReadSheet; paper: Paper; changed: boolean } {
  const found = findSheet(img);
  const paper = papers.find((p) => paperCode(p.id) === found.paper);
  if (!paper) throw new Error('This sheet belongs to a paper that is not on this device.');
  const items = pageItems(paper, found.page);
  if (!items.length) throw new Error('The paper has fewer questions now than when this sheet was printed.');
  return { sheet: { ...found, answers: readAnswers(img, found.place, items.map((x) => x.question.options.length)) }, paper, changed: found.form !== formCode(paper) };
}

/** Marks for the answers of one page. Questions without a correct option chosen are left out. */
export function markAnswers(items: SheetItem[], answers: (number | null)[]): Record<string, number> {
  return Object.fromEntries(items.flatMap(({ question: q }, i) => (q.answerIndex === null ? [] : [[q.id, answers[i] === q.answerIndex ? q.marks : 0]])));
}
