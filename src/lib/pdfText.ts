import type { jsPDF } from 'jspdf';
import regular from 'dejavu-fonts-ttf/ttf/DejaVuSans.ttf?url';
import bold from 'dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf?url';
import type { Run } from './markdown';
import type { Box, Pen } from './math';

// Text on a PDF page. The fonts every PDF reader has know only the letters of
// Western Europe; Greek letters, arrows, subscripts and signs such as ≥ come
// from DejaVu Sans, of which only the characters used go into the file.

type Style = 'normal' | 'bold' | 'italic' | 'bolditalic';
/** The characters of Windows-1252. */
const COMMON = /^[\u0020-\u007e\u00a0-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]+$/;
export const needsSymbols = (text: string): boolean => !COMMON.test(text.replace(/\s+/g, ' ') || ' ');

let read = async (url: string): Promise<ArrayBuffer> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error('The font could not be loaded.');
  return res.arrayBuffer();
};
/** For tests, which have no server to fetch from. */
export const readFontsWith = (fn: typeof read) => (read = fn);

export async function addSymbols(pdf: jsPDF): Promise<boolean> {
  try {
    for (const [url, style] of [[regular, 'normal'], [bold, 'bold']] as const) {
      const bytes = new Uint8Array(await read(url));
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      pdf.addFileToVFS(`symbols-${style}.ttf`, binary);
      pdf.addFont(`symbols-${style}.ttf`, 'symbols', style, undefined, 'Identity-H');
    }
    return true;
  } catch {
    return false; // offline in a browser that never saw them: the document is made without
  }
}

export interface TextLine {
  boxes: Box[];
  up: number;
  down: number;
  width: number;
}
export interface Writer {
  pen: Pen;
  /** Runs of text broken into lines of at most this width. */
  lines: (runs: Run[], size: number, width: number, style?: Style, math?: (run: Run, size: number) => Box | null) => TextLine[];
}

export function textWriter(pdf: jsPDF, symbols: boolean): Writer {
  const use = (s: string, size: number, style: Style) => {
    if (symbols && !COMMON.test(s)) pdf.setFont('symbols', style.startsWith('bold') ? 'bold' : 'normal');
    else pdf.setFont('helvetica', style);
    pdf.setFontSize(size);
  };
  const piece = (s: string, size: number, style: Style): Box => {
    // Letters the common font has, and those it lacks, in turns.
    const parts = symbols ? (s.match(/[\u0020-\u007e\u00a0-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]+|[^\u0020-\u007e\u00a0-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]+/g) ?? []) : [s];
    const widths = parts.map((p) => (use(p, size, style), pdf.getTextWidth(p)));
    return {
      width: widths.reduce((a, b) => a + b, 0),
      up: size * 0.78,
      down: size * 0.22,
      draw: (x, y) =>
        parts.forEach((p, i) => {
          use(p, size, style);
          pdf.text(p, x, y);
          x += widths[i];
        }),
    };
  };
  const pen: Pen = {
    text: (s, size, slanted) => piece(s, size, slanted ? 'italic' : 'normal'),
    line: (x1, y1, x2, y2, thick) => {
      pdf.setDrawColor(30, 30, 30);
      pdf.setLineWidth(thick);
      pdf.line(x1, y1, x2, y2);
      pdf.setLineWidth(0.57);
    },
  };
  const lines: Writer['lines'] = (runs, size, width, style = 'normal', math) => {
    const out: TextLine[] = [];
    let line: { box: Box; space: boolean; word?: [string, Style] }[] = [];
    let used = 0;
    const end = () => {
      while (line[line.length - 1]?.space) used -= line.pop()!.box.width;
      // Words of one kind are written together, so that the text can be searched and copied.
      const boxes: Box[] = [];
      for (let i = 0; i < line.length; i += 1) {
        const { box, word } = line[i];
        let text = word?.[0] ?? '';
        while (word && line[i + 1]?.word?.[1] === word[1]) text += line[(i += 1)].word![0];
        boxes.push(word && text !== word[0] ? piece(text, size, word[1]) : box);
      }
      out.push({ boxes, up: Math.max(size * 0.78, ...line.map((x) => x.box.up)), down: Math.max(size * 0.22, ...line.map((x) => x.box.down)), width: used });
      line = [];
      used = 0;
    };
    const put = (box: Box, space = false, word?: [string, Style]) => {
      if (space && !line.length) return;
      if (!space && line.length && used + box.width > width) end();
      line.push({ box, space, word });
      used += box.width;
    };
    for (const r of runs) {
      const drawn = r.math ? math?.(r, size) : null;
      if (drawn) {
        put(drawn);
        continue;
      }
      const both = style.startsWith('bold') || r.bold;
      const slanted = style.endsWith('italic') || r.italic;
      const own: Style = both ? (slanted ? 'bolditalic' : 'bold') : slanted ? 'italic' : 'normal';
      for (const word of r.text.match(/\n|[^\S\n]+|\S+/g) ?? []) {
        if (word === '\n') end();
        else if (/^\s/.test(word)) put(piece(' '.repeat(word.length), size, own), true, [' '.repeat(word.length), own]);
        else {
          const box = piece(word, size, own);
          if (box.width <= width) put(box, false, [word, own]);
          // Longer than a line: an address, for example.
          else for (const c of word) put(piece(c, size, own), false, [c, own]);
        }
      }
    }
    if (line.length || !out.length) end();
    return out;
  };
  return { pen, lines };
}
