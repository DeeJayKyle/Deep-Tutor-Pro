// Minimal Markdown → block model. The same blocks drive the on-screen preview
// and every exporter (Word, PowerPoint, PDF), so formatting stays consistent.

import { INLINE_MATH, mathText, texOf } from './mathText';
import { PICTURE_LINE, readPicture } from './pictures';

export type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'para'; text: string }
  | { type: 'list'; ordered: boolean; items: { text: string; depth: number }[]; lettered?: boolean } // lettered: options, which carry their own letter
  | { type: 'space'; lines: number } // room to write an answer
  | { type: 'page' }
  | { type: 'table'; rows: string[][] }
  | { type: 'quote'; text: string }
  | { type: 'code'; text: string }
  | { type: 'picture'; id: string; caption: string; width: number } // lib/pictures.ts
  | { type: 'math'; tex: string }
  | { type: 'hr' };

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  source?: boolean;
  link?: string;
  /** An equation in TeX; `text` is the same in plain characters. */
  math?: string;
}

const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
export const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  // A bar that belongs to the text of a cell is written \|.
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));
}

export function parseMarkdown(src: string): Block[] {
  return parseLines(String(src ?? '').replace(/\r\n?/g, '\n').split('\n'));
}

/** Every block with the lines it was written in: [first, one after the last]. */
export function blocksWithLines(lines: string[]): { block: Block; from: number; to: number }[] {
  const ranges: [number, number][] = [];
  return parseLines(lines, ranges).map((block, k) => ({ block, from: ranges[k][0], to: ranges[k][1] }));
}

/** An equation on lines of its own, between $$ and $$ or \\[ and \\]. */
export function readMath(lines: string[], from: number): { tex: string; next: number } | null {
  const first = lines[from].trim();
  const end = first.startsWith('$$') ? '$$' : first.startsWith('\\[') ? '\\]' : '';
  if (!end) return null;
  let tex = first.slice(2);
  for (let i = from; ; ) {
    const at = tex.indexOf(end);
    // Words after it on the same line: then it is part of a sentence.
    if (at >= 0) return tex.slice(at + 2).trim() || !tex.slice(0, at).trim() ? null : { tex: tex.slice(0, at).trim(), next: i + 1 };
    i += 1;
    if (i >= lines.length || i > from + 40 || !lines[i].trim()) return null;
    tex += `\n${lines[i]}`;
  }
}

function parseLines(lines: string[], ranges: [number, number][] = []): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  let start = 0;
  const note = () => {
    if (blocks.length > ranges.length) ranges.push([start, i]);
    start = i;
  };
  while (i < lines.length) {
    note();
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i++]);
      i += 1;
      blocks.push({ type: 'code', text: body.join('\n') });
      continue;
    }
    const room = /^\[\[(?:lines:(\d{1,2})|page)\]\]$/.exec(trimmed);
    if (room) {
      blocks.push(room[1] ? { type: 'space', lines: Number(room[1]) } : { type: 'page' });
      i += 1;
      continue;
    }
    const picture = readPicture(trimmed);
    if (picture) {
      blocks.push({ type: 'picture', ...picture });
      i += 1;
      continue;
    }
    const math = readMath(lines, i);
    if (math) {
      blocks.push({ type: 'math', tex: math.tex });
      i = math.next;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].replace(/#+$/, '').trim() });
      i += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }
    if (trimmed.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const rows = [splitRow(trimmed)];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) rows.push(splitRow(lines[i++]));
      const width = rows[0].length;
      blocks.push({ type: 'table', rows: rows.map((r) => Array.from({ length: width }, (_, k) => r[k] ?? '')) });
      continue;
    }
    if (trimmed.startsWith('>')) {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) body.push(lines[i++].trim().replace(/^>\s?/, ''));
      blocks.push({ type: 'quote', text: body.join(' ').trim() });
      continue;
    }
    const listMatch = LIST_ITEM.exec(line);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[2]);
      const items: { text: string; depth: number }[] = [];
      while (i < lines.length) {
        const m = LIST_ITEM.exec(lines[i]);
        // A top-level marker of the other kind starts a new list.
        if (m && items.length && !m[1] && /\d/.test(m[2]) !== ordered) break;
        if (m) {
          items.push({ text: m[3].trim(), depth: Math.min(3, Math.floor(m[1].replace(/\t/g, '  ').length / 2)) });
          i += 1;
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          items[items.length - 1].text += ' ' + lines[i].trim();
          i += 1;
        } else break;
      }
      const lettered = !ordered && items.length > 1 && items.every((it, k) => !it.depth && it.text.startsWith(`${String.fromCharCode(65 + k)}. `));
      blocks.push({ type: 'list', ordered, items, ...(lettered ? { lettered } : {}) });
      continue;
    }
    const body = [trimmed];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s|>|```|(\s*)([-*+]|\d+[.)])\s)/.test(lines[i]) &&
      !readPicture(lines[i]) &&
      !readMath(lines, i) &&
      !(lines[i].includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]))
    ) {
      body.push(lines[i++].trim());
    }
    blocks.push({ type: 'para', text: body.join(' ') });
  }
  note();
  return blocks;
}

const MATH = new RegExp(INLINE_MATH, 'g');
/** The same words with the equations in them as runs of their own. */
function withMath(run: Run): Run[] {
  if (!/\$|\\\(/.test(run.text) || run.code || run.source || run.link) return [run];
  const out: Run[] = [];
  let last = 0;
  for (const m of run.text.matchAll(MATH)) {
    const tex = texOf(m[0]);
    if (!tex) continue;
    if (m.index > last) out.push({ ...run, text: run.text.slice(last, m.index) });
    out.push({ ...run, text: mathText(tex), math: tex });
    last = m.index + m[0].length;
  }
  if (last < run.text.length || !out.length) out.push({ ...run, text: run.text.slice(last) });
  return out;
}

/** Split inline text into styled runs. */
export function inlineRuns(text: string): Run[] {
  // Signs inside an equation (a*b, x_1) are no formatting: it is put aside meanwhile.
  const kept: string[] = [];
  const src = /\$|\\\(/.test(text ?? '') ? String(text).replace(MATH, (m) => (texOf(m) ? `\uE000${kept.push(m) - 1}\uE001` : m)) : String(text ?? '');
  const back = (s: string) => (kept.length ? s.replace(/\uE000(\d+)\uE001/g, (_, i) => kept[Number(i)]) : s);
  return styledRuns(src).flatMap((r) => (kept.length ? withMath({ ...r, text: back(r.text), ...(r.link ? { link: back(r.link) } : {}) }) : [r]));
}
function styledRuns(src: string): Run[] {
  const runs: Run[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|`[^`]+`|\[Source:[^\]]+\]|\[([^\]]+)\]\(((?:https?:|#)[^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m.index > last) runs.push({ text: src.slice(last, m.index) });
    const tok = m[0];
    if (tok.startsWith('**') || tok.startsWith('__')) runs.push({ text: tok.slice(2, -2), bold: true });
    else if (tok.startsWith('`')) runs.push({ text: tok.slice(1, -1), code: true });
    else if (tok.startsWith('[Source:')) runs.push({ text: tok, source: true });
    else if (m[2]) runs.push({ text: m[2], link: m[3] });
    else runs.push({ text: tok.slice(1, -1), italic: true });
    last = m.index + tok.length;
  }
  if (last < src.length) runs.push({ text: src.slice(last) });
  return runs;
}

export const plainText = (text: string): string =>
  inlineRuns(text.includes('](pic:') ? text.replace(new RegExp(PICTURE_LINE, 'gm'), (_, caption: string) => caption && `[${caption}]`) : text)
    .map((r) => r.text)
    .join('');

export interface Slide {
  title: string;
  level: number;
  bullets: { text: string; depth: number; bold?: boolean }[];
  notes: string[];
  tables: string[][][];
  pictures: { id: string; caption: string }[];
}

/** Split a deck or notes into slides on level-1/2 headings. */
export function toSlides(src: string): Slide[] {
  const slides: (Slide & { inNotes?: boolean })[] = [];
  let current: (Slide & { inNotes?: boolean }) | null = null;
  for (const block of parseMarkdown(src)) {
    if (block.type === 'heading' && block.level <= 2) {
      current = { title: plainText(block.text), level: block.level, bullets: [], notes: [], tables: [], pictures: [] };
      slides.push(current);
      continue;
    }
    if (!current) {
      current = { title: 'Overview', level: 2, bullets: [], notes: [], tables: [], pictures: [] };
      slides.push(current);
    }
    if (block.type === 'para' && /^notes?:/i.test(block.text)) {
      current.notes.push(plainText(block.text.replace(/^notes?:\s*/i, '')));
      current.inNotes = true;
    } else if (current.inNotes && (block.type === 'para' || block.type === 'list')) {
      if (block.type === 'para') current.notes.push(plainText(block.text));
      else current.notes.push(...block.items.map((it) => plainText(it.text)));
    } else if (block.type === 'list') {
      current.bullets.push(...block.items.map((it) => ({ text: plainText(it.text), depth: it.depth })));
    } else if (block.type === 'para' || block.type === 'quote') {
      current.bullets.push({ text: plainText(block.text), depth: 0 });
    } else if (block.type === 'heading') {
      current.bullets.push({ text: plainText(block.text), depth: 0, bold: true });
    } else if (block.type === 'picture') {
      current.pictures.push(block);
    } else if (block.type === 'math') {
      current.bullets.push({ text: mathText(block.tex), depth: 0 });
    } else if (block.type === 'table') {
      current.tables.push(block.rows.map((r) => r.map(plainText)));
    }
  }
  return slides.map(({ inNotes: _inNotes, ...s }) => s);
}

/** Share of statements in a draft that are tied to uploaded sources. */
export function provenance(src: string): { sourced: number; total: number; ratio: number; sources: string[] } {
  let sourced = 0;
  let total = 0;
  const visit = (text: string) => {
    total += 1;
    if (/\[Source:[^\]]+\]/.test(text)) sourced += 1;
  };
  for (const b of parseMarkdown(src)) {
    if (b.type === 'para' || b.type === 'quote') visit(b.text);
    if (b.type === 'list') b.items.forEach((it) => visit(it.text));
  }
  const tags = new Set((String(src).match(/\[Source:\s*([^\]]+)\]/g) || []).map((t) => t.replace(/\[Source:\s*|\]/g, '').trim()));
  return { sourced, total, ratio: total ? sourced / total : 0, sources: [...tags] };
}

/** Headings of a document, for a table of contents with in-page links. */
export function outline(src: string): { level: number; text: string; slug: string }[] {
  const seen = new Map<string, number>();
  return parseMarkdown(src)
    .filter((b): b is Extract<Block, { type: 'heading' }> => b.type === 'heading')
    .map((b) => {
      const text = plainText(b.text);
      const base = slugify(text) || 'section';
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return { level: b.level, text, slug: n ? `${base}-${n}` : base };
    });
}

export function slugify(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);
}
