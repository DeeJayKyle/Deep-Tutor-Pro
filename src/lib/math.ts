import katex from 'katex';
import 'katex/contrib/mhchem';
import type * as Docx from 'docx';

// Equations drawn: for the page, for Word (as real equations that can be
// edited there) and for PDF. KaTeX reads the TeX; Word and PDF are made from
// the MathML it gives. Loaded only when a text has an equation.

const options = { throwOnError: false, trust: false, strict: 'ignore', maxExpand: 200, maxSize: 20 } as const;
export const mathHtml = (tex: string, display: boolean): string => katex.renderToString(tex, { ...options, displayMode: display });
/** For a page that has to do without KaTeX's fonts and styles. */
export const mathMl = (tex: string, display: boolean): string => katex.renderToString(tex, { ...options, displayMode: display, output: 'mathml' });
/** What is wrong with an equation, in KaTeX's words; '' when nothing is. */
export function mathProblem(tex: string): string {
  try {
    katex.renderToString(tex, { ...options, throwOnError: true });
    return '';
  } catch (err) {
    return (err as Error).message.replace(/^KaTeX parse error:\s*/, '');
  }
}

export interface MathNode {
  tag: string;
  attrs: Record<string, string>;
  children: MathNode[];
  text: string;
}
const unescape = (s: string) => s.replace(/&#x([\da-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const INVISIBLE = /[\u2061-\u2064\u200b]/g;

const isEmpty = (n: MathNode): boolean => n.tag === 'mphantom' || (!n.children.length && !n.text) || (n.children.length > 0 && n.children.every(isEmpty));
/** Boxes without a meaning are opened, and a sub- or superscript that chemistry hangs on nothing goes to what is before it. */
function tidy(nodes: MathNode[]): MathNode[] {
  const out: MathNode[] = [];
  for (const n of nodes) {
    if (n.tag === 'annotation' || n.tag === 'mphantom') continue;
    if (['semantics', 'mstyle', 'mpadded', 'math', 'span', 'menclose'].includes(n.tag)) {
      out.push(...tidy(n.children));
      continue;
    }
    if (/^m(sub|sup|frac|subsup|under|over|underover|root)$/.test(n.tag)) {
      const parts = n.children.map((c) => ({ tag: 'mrow', attrs: {}, children: tidy([c]), text: '' }));
      const before = out[out.length - 1];
      if (/^msu[bp]$/.test(n.tag) && isEmpty(parts[0]) && before && !/^m(o|text)$/.test(before.tag)) {
        out.pop();
        if (before.tag === 'msub' && n.tag === 'msup') out.push({ ...before, tag: 'msubsup', children: [...before.children, parts[1]] });
        else out.push({ ...n, children: [before, parts[1]] });
      } else out.push({ ...n, children: parts });
      continue;
    }
    if (n.tag === 'mrow') {
      const inner = tidy(n.children);
      if (inner.length === 1) out.push(inner[0]);
      else if (inner.length) out.push({ ...n, children: inner });
      continue;
    }
    out.push({ ...n, children: tidy(n.children), text: n.text.replace(INVISIBLE, '') });
  }
  return out;
}

export function mathTree(tex: string, display: boolean): MathNode[] {
  const source = mathMl(tex, display);
  const root: MathNode = { tag: 'math', attrs: {}, children: [], text: '' };
  // Not valid TeX: shown as it was typed.
  if (source.includes('katex-error')) return [{ tag: 'mtext', attrs: {}, children: [], text: tex }];
  const stack = [root];
  for (const m of source.matchAll(/<(\/?)([a-z]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) top.text += unescape(m[5]);
    else if (m[1]) stack.pop();
    else {
      const node: MathNode = { tag: m[2], attrs: Object.fromEntries([...m[3].matchAll(/([\w:-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]])), children: [], text: '' };
      top.children.push(node);
      if (!m[4]) stack.push(node);
    }
  }
  return tidy(root.children);
}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}', '|': '|', '∣': '∣', '∥': '∥', '⟨': '⟩' };
/** What stands in brackets that grow with it: \left( … \right). */
function fenced(list: MathNode[]): { open: string; close: string; inner: MathNode[] } | null {
  const [a, b] = [list[0], list[list.length - 1]];
  if (list.length < 3 || a.attrs.fence !== 'true' || b.attrs.fence !== 'true') return null;
  return { open: a.text, close: b.text, inner: list.slice(1, -1) };
}
const inside = (n: MathNode): MathNode[] => (n.tag === 'mrow' ? n.children : [n]);
const plain = (n: MathNode): string => n.text + n.children.map(plain).join('');
const matrixRows = (n: MathNode) => n.children.filter((r) => r.tag === 'mtr').map((r) => r.children.filter((c) => c.tag === 'mtd').map((c) => c.children));

// -------------------------------------------------------------------- Word --

export function mathForWord(d: typeof Docx, tex: string, display: boolean): Docx.Math {
  type Part = Docx.MathComponent;
  /** Upright letters: chemical symbols, units and words. */
  const upright = (s: string) =>
    new d.BuilderElement({ name: 'm:r', children: [
      new d.BuilderElement({ name: 'm:rPr', children: [new d.BuilderElement({ name: 'm:sty', attributes: { val: { key: 'm:val', value: 'p' } } })] }),
      new d.BuilderElement({ name: 'm:t', attributes: { space: { key: 'xml:space', value: 'preserve' } }, children: [s as unknown as Docx.XmlComponent] }),
    ] }) as unknown as Part;
  const all = (list: MathNode[]): Part[] => {
    const f = fenced(list);
    if (f) {
      const children = all(f.inner);
      if (f.open === '(' && f.close === ')') return [new d.MathRoundBrackets({ children })];
      if (f.open === '[' && f.close === ']') return [new d.MathSquareBrackets({ children })];
      if (f.open === '{' && f.close === '}') return [new d.MathCurlyBrackets({ children })];
      return [new d.MathRun(f.open), ...children, new d.MathRun(f.close)];
    }
    return list.flatMap(one);
  };
  const of = (n?: MathNode): Part[] => {
    const parts = n ? all(inside(n)) : [];
    return parts.length ? parts : [new d.MathRun(' ')];
  };
  const one = (n: MathNode): Part[] => {
    const [a, b, c] = n.children;
    switch (n.tag) {
      case 'mrow':
        return all(n.children);
      case 'mfrac':
        return n.attrs.linethickness === '0px' ? [new d.MathLimitUpper({ children: of(b), limit: of(a) })] : [new d.MathFraction({ numerator: of(a), denominator: of(b) })];
      case 'msup':
        return [new d.MathSuperScript({ children: of(a), superScript: of(b) })];
      case 'msub':
        return [new d.MathSubScript({ children: of(a), subScript: of(b) })];
      case 'msubsup':
        return [new d.MathSubSuperScript({ children: of(a), subScript: of(b), superScript: of(c) })];
      case 'munder':
        return [new d.MathLimitLower({ children: of(a), limit: of(b) })];
      case 'mover':
        return b && !isEmpty(b) ? [new d.MathLimitUpper({ children: of(a), limit: of(b) })] : of(a);
      case 'munderover':
        return [new d.MathLimitUpper({ children: [new d.MathLimitLower({ children: of(a), limit: of(b) })], limit: of(c) })];
      case 'msqrt':
        return [new d.MathRadical({ children: all(n.children) })];
      case 'mroot':
        return [new d.MathRadical({ children: of(a), degree: of(b) })];
      case 'mtable':
        // docx has no matrix of its own; this is how Word writes one.
        return [new d.BuilderElement({ name: 'm:m', children: matrixRows(n).map((r) => new d.BuilderElement({ name: 'm:mr', children: r.map((cell) => d.createMathBase({ children: cell.length ? all(cell) : [new d.MathRun(' ')] })) })) }) as unknown as Part];
      case 'mspace':
        return [new d.MathRun(' ')];
      default:
        if (n.text && (n.tag === 'mtext' || n.attrs.mathvariant === 'normal' || (n.tag === 'mi' && /^[a-z]{2,}$/i.test(n.text)))) return [upright(n.text)];
        return n.children.length ? all(n.children) : n.text ? [new d.MathRun(/^m(o)$/.test(n.tag) && /^[=+→⇌≈≤≥<>≠↔−-]$/.test(n.text) ? ` ${n.text} ` : n.text)] : [];
    }
  };
  return new d.Math({ children: all(mathTree(tex, display)) });
}

// --------------------------------------------------------------------- PDF --

/** Something with a size that can be put on a line of a PDF page. */
export interface Box {
  width: number;
  /** Above and below the line the letters stand on. */
  up: number;
  down: number;
  draw: (x: number, y: number) => void;
}
export interface Pen {
  /** One word in the right font; upright or slanted. */
  text: (s: string, size: number, slanted?: boolean) => Box;
  line: (x1: number, y1: number, x2: number, y2: number, thick: number) => void;
}
const row = (boxes: Box[]): Box => ({
  width: boxes.reduce((n, b) => n + b.width, 0),
  up: Math.max(0, ...boxes.map((b) => b.up)),
  down: Math.max(0, ...boxes.map((b) => b.down)),
  draw: (x, y) => boxes.forEach((b) => (b.draw(x, y), (x += b.width))),
});
const space = (width: number): Box => ({ width, up: 0, down: 0, draw: () => undefined });
const middle = (b: Box, width: number, x: number) => x + (width - b.width) / 2;

export function mathBox(pen: Pen, tex: string, size: number, display: boolean): Box {
  const big = /^[∑∏∫∬∮]$/;
  const bracket = (s: string, inner: Box, sz: number): Box => {
    if (!s || s === '.') return space(0);
    const tall = inner.up + inner.down;
    const scaled = Math.min(sz * 4, Math.max(sz, tall * 0.95));
    const b = pen.text(s, scaled);
    const shift = scaled > sz * 1.15 ? scaled * 0.36 - ((inner.up - inner.down) / 2) : 0;
    return { width: b.width, up: Math.max(inner.up, 0), down: Math.max(inner.down, 0), draw: (x, y) => b.draw(x, y + shift) };
  };
  const all = (list: MathNode[], sz: number): Box => {
    const f = fenced(list);
    if (f) {
      const inner = all(f.inner, sz);
      return row([bracket(f.open, inner, sz), inner, bracket(f.close, inner, sz)]);
    }
    return row(list.map((n) => one(n, sz)));
  };
  const of = (n: MathNode | undefined, sz: number) => (n ? all(inside(n), sz) : space(0));
  const over = (sz: number, base: Box, above?: Box, below?: Box): Box => {
    const width = Math.max(base.width, above?.width ?? 0, below?.width ?? 0);
    const gap = sz * 0.12;
    return {
      width,
      up: base.up + (above?.width ? above.up + above.down + gap : 0),
      down: base.down + (below?.width ? below.up + below.down + gap : 0),
      draw: (x, y) => {
        base.draw(middle(base, width, x), y);
        if (above?.width) above.draw(middle(above, width, x), y - base.up - gap - above.down);
        if (below?.width) below.draw(middle(below, width, x), y + base.down + gap + below.up);
      },
    };
  };
  const scripts = (sz: number, base: Box, sub?: Box, sup?: Box): Box => {
    const rise = Math.max(sz * 0.38, base.up - sz * 0.3);
    const fall = Math.max(sz * 0.18, base.down);
    return {
      width: base.width + Math.max(sub?.width ?? 0, sup?.width ?? 0) + sz * 0.05,
      up: Math.max(base.up, sup ? rise + sup.up : 0),
      down: Math.max(base.down, sub ? fall + sub.down : 0),
      draw: (x, y) => {
        base.draw(x, y);
        sup?.draw(x + base.width + sz * 0.03, y - rise);
        sub?.draw(x + base.width + sz * 0.03, y + fall);
      },
    };
  };
  const less = (sz: number) => Math.max(6, sz * 0.72);
  const one = (n: MathNode, sz: number): Box => {
    const [a, b, c] = n.children;
    switch (n.tag) {
      case 'mrow':
        return all(n.children, sz);
      case 'mfrac': {
        const s = display ? sz : Math.max(7, sz * 0.82);
        const [top, bottom] = [of(a, s), of(b, s)];
        const width = Math.max(top.width, bottom.width) + sz * 0.3;
        const axis = sz * 0.28;
        const gap = sz * 0.18;
        const bar = n.attrs.linethickness !== '0px';
        return {
          width: width + sz * 0.1,
          up: axis + gap + top.down + top.up,
          down: Math.max(0, gap + bottom.up + bottom.down - axis),
          draw: (x, y) => {
            top.draw(middle(top, width, x), y - axis - gap - top.down);
            bottom.draw(middle(bottom, width, x), y - axis + gap + bottom.up);
            if (bar) pen.line(x, y - axis, x + width, y - axis, sz * 0.05);
          },
        };
      }
      case 'msup':
        return scripts(sz, of(a, sz), undefined, of(b, less(sz)));
      case 'msub':
        return scripts(sz, of(a, sz), of(b, less(sz)));
      case 'msubsup':
        return scripts(sz, of(a, sz), of(b, less(sz)), of(c, less(sz)));
      case 'munder':
        return over(sz, of(a, big.test(a && plain(a)) ? sz * 1.5 : sz), undefined, of(b, less(sz)));
      case 'mover':
        return over(sz, of(a, sz), b && !isEmpty(b) ? of(b, less(sz)) : undefined);
      case 'munderover':
        return over(sz, of(a, big.test(a && plain(a)) ? sz * 1.5 : sz), of(c, less(sz)), of(b, less(sz)));
      case 'msqrt':
      case 'mroot': {
        const inner = n.tag === 'mroot' ? of(a, sz) : all(n.children, sz);
        const degree = n.tag === 'mroot' ? of(b, less(sz) * 0.8) : space(0);
        const [up, down] = [inner.up + sz * 0.15, inner.down + sz * 0.05];
        const start = Math.max(0, degree.width - sz * 0.25);
        const hook = sz * 0.55;
        return {
          width: start + hook + inner.width + sz * 0.1,
          up: Math.max(up + sz * 0.05, up * 0.6 + degree.up),
          down,
          draw: (x, y) => {
            degree.draw(x, y - up * 0.6);
            const s = x + start;
            const t = sz * 0.05;
            pen.line(s, y - up * 0.35, s + hook * 0.25, y - up * 0.45, t);
            pen.line(s + hook * 0.25, y - up * 0.45, s + hook * 0.55, y + down, t * 1.6);
            pen.line(s + hook * 0.55, y + down, s + hook * 0.9, y - up, t);
            pen.line(s + hook * 0.9, y - up, s + hook + inner.width + sz * 0.05, y - up, t);
            inner.draw(s + hook, y);
          },
        };
      }
      case 'mtable': {
        const rows = matrixRows(n).map((r) => r.map((cell) => all(cell, sz)));
        const cols = Math.max(0, ...rows.map((r) => r.length));
        const widths = Array.from({ length: cols }, (_, k) => Math.max(0, ...rows.map((r) => r[k]?.width ?? 0)));
        const heights = rows.map((r) => ({ up: Math.max(sz * 0.7, ...r.map((x) => x.up)), down: Math.max(sz * 0.25, ...r.map((x) => x.down)) }));
        const gap = sz * 0.25;
        const tall = heights.reduce((s, h) => s + h.up + h.down, 0) + gap * Math.max(0, rows.length - 1);
        const axis = sz * 0.28;
        const aligned = /right/.test(n.attrs.columnalign ?? '');
        const apart = aligned ? sz * 0.1 : sz * 0.9;
        return {
          width: widths.reduce((s, w) => s + w, 0) + apart * Math.max(0, cols - 1),
          up: tall / 2 + axis,
          down: tall / 2 - axis,
          draw: (x, y) => {
            let top = y - tall / 2 - axis;
            rows.forEach((r, i) => {
              let left = x;
              r.forEach((cell, k) => {
                cell.draw(aligned ? (k % 2 ? left : left + widths[k] - cell.width) : middle(cell, widths[k], left), top + heights[i].up);
                left += widths[k] + apart;
              });
              top += heights[i].up + heights[i].down + gap;
            });
          },
        };
      }
      case 'mspace':
        return space(sz * Math.max(0, parseFloat(n.attrs.width ?? '0') || 0));
      default: {
        if (n.children.length) return all(n.children, sz);
        if (!n.text) return space(0);
        const slanted = n.tag === 'mi' && n.attrs.mathvariant !== 'normal' && /^[a-zA-Zα-ω]$/.test(n.text);
        const letter = pen.text(n.text, sz, slanted);
        if (n.tag === 'mo' && /^[=+−×·÷±≈≤≥<>≠≡∝→⇌↔⇒←∈-]$/.test(n.text)) return row([space(sz * 0.22), letter, space(sz * 0.22)]);
        if (n.tag === 'mi' && /^[a-z]{2,}$/i.test(n.text)) return row([letter, space(sz * 0.17)]); // ln, sin
        return n.tag === 'mo' && /^[,;]$/.test(n.text) ? row([letter, space(sz * 0.2)]) : letter;
      }
    }
  };
  return all(mathTree(tex, display), size);
}
