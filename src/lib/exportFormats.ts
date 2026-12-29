// Building Word (DOCX), PowerPoint (PPTX), Excel (XLSX) and PDF files. No page
// access, so it runs in the engine worker; libraries load on first use.

import { inlineRuns, parseMarkdown, plainText, slugify, toSlides, type Run } from './markdown';
import type { Picture } from './model';
import { pictureBytes } from './pictures';

export interface DocMeta {
  title?: string;
  subtitle?: string;
  author?: string;
  institution?: string;
  department?: string;
  /** Address, telephone or motto. */
  contact?: string;
  /** A PNG picture as a data address. */
  logo?: string;
  /** Lines to sign on at the end, e.g. "Prepared by". */
  signatures?: string[];
  status?: 'draft' | 'final';
  /** Wide pages, for a table with many columns. */
  landscape?: boolean;
  /** The pictures the text shows. */
  pictures?: Picture[];
}

/** How wide each column of a table should be, as shares of 1: no word broken, and more room for long texts. */
export function columnShares(rows: string[][]): number[] {
  const weights = rows[0].map((_, c) => {
    const cells = rows.map((r) => plainText(r[c] ?? ''));
    const word = Math.max(3, ...cells.flatMap((t) => t.split(/\s+/)).map((w) => Math.min(18, w.length)));
    const longest = Math.max(...cells.slice(1).map((t) => t.length), 0);
    // An empty column is there to be written in.
    return Math.max(word * 1.2 + 3, longest ? Math.min(40, Math.sqrt(longest) * 3) : 12);
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => w / sum);
}

export const MIME: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  json: 'application/json',
  csv: 'text/csv',
  md: 'text/markdown',
};

export function isNativeApp(): boolean {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export const fileName = (title: string | undefined, ext: string) => `${slugify(title || 'document') || 'document'}.${ext}`;

const hasMath = (markdown: string) => /\$|\\[([]/.test(markdown);
const MISSING = 'This picture is not on this device.';

/** The logo with its size, at most this wide and high; null when it is no usable PNG. */
export function logoOf(meta: DocMeta, maxWidth: number, maxHeight: number): { bytes: Uint8Array; width: number; height: number } | null {
  const data = /^data:image\/png;base64,(.+)$/.exec(meta.logo ?? '')?.[1];
  if (!data) return null;
  try {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const [w, h] = [view.getUint32(16), view.getUint32(20)];
    if (!w || !h) return null;
    const scale = Math.min(maxWidth / w, maxHeight / h);
    return { bytes, width: Math.round(w * scale), height: Math.round(h * scale) };
  } catch {
    return null; // a damaged picture must not stop the document
  }
}

const under = (meta: DocMeta) => [meta.department, meta.contact].map((x) => x?.trim()).filter((x): x is string => !!x);

export function footerText(meta: DocMeta): string {
  return [meta.institution, meta.subtitle, meta.status === 'final' ? 'Reviewed by tutor' : 'DRAFT, not yet reviewed']
    .filter(Boolean)
    .join(' · ');
}

/** Drop a leading "# Title" that repeats the document title shown above it. */
export function withoutRepeatedTitle(markdown: string, title?: string): string {
  if (!title) return markdown;
  const m = /^\s*#\s+(.+?)\s*(?:\n|$)/.exec(markdown);
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return m && norm(m[1]) === norm(title) ? markdown.slice(m[0].length) : markdown;
}

// ---------------------------------------------------------------- DOCX ----

export async function exportDocx(markdown: string, meta: DocMeta = {}): Promise<Blob> {
  const d = await import('docx');
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, AlignmentType, Footer, PageBreak, PageNumber, ExternalHyperlink, BorderStyle, ShadingType, LevelFormat, LeaderType, TabStopType, ImageRun } = d;
  const math = hasMath(markdown) ? await import('./math') : null;
  type Extra = { bold?: boolean; italics?: boolean; color?: string; size?: number };
  const runsFor = (text: string, extra: Extra = {}) =>
    inlineRuns(text).map((r) =>
      r.math && math ? math.mathForWord(d, r.math, false) : r.link && /^https?:/.test(r.link)
        ? new ExternalHyperlink({ link: r.link, children: [new TextRun({ text: r.text, style: 'Hyperlink' })] })
        : new TextRun({
            text: r.text,
            bold: r.bold || extra.bold,
            italics: r.italic || extra.italics,
            font: r.code ? 'Consolas' : undefined,
            color: r.source ? '1F6F43' : extra.color,
            size: extra.size,
          }),
    );
  const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [];
  const logo = logoOf(meta, 220, 80);
  if (logo) children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 80 }, children: [new ImageRun({ type: 'png', data: logo.bytes, transformation: { width: logo.width, height: logo.height }, altText: { name: 'Logo', title: 'Logo', description: `Logo of ${meta.institution || 'the institution'}` } })] }));
  if (meta.institution) children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: meta.institution.toUpperCase(), bold: true, size: 26 })] }));
  for (const line of under(meta)) children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: line, size: 20, color: '444444' })] }));
  if (meta.title) children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(meta.title)] }));
  if (meta.subtitle) children.push(new Paragraph({ children: [new TextRun({ text: meta.subtitle, italics: true, color: '555555' })], spacing: { after: 200 } }));
  let listCounter = 0;
  const blocks = parseMarkdown(withoutRepeatedTitle(markdown, meta.title));
  /** A question and its options stay on one page. */
  const heads = (i: number) => { const next = blocks[i + 1]; return next?.type === 'list' && !!next.lettered; };
  for (const [i, b] of blocks.entries()) {
    if (b.type === 'heading') children.push(new Paragraph({ heading: levels[b.level - 1], children: runsFor(b.text) }));
    else if (b.type === 'para') children.push(new Paragraph({ children: runsFor(b.text), spacing: { after: 120 }, keepNext: heads(i) }));
    else if (b.type === 'list') {
      listCounter += 1;
      for (const it of b.items)
        children.push(
          new Paragraph({
            children: runsFor(it.text),
            keepNext: !!b.lettered && it !== b.items[b.items.length - 1],
            ...(b.lettered ? { indent: { left: 700, hanging: 340 } } : b.ordered ? { numbering: { reference: 'num', level: it.depth, instance: listCounter } } : { bullet: { level: it.depth } }),
          }),
        );
    } else if (b.type === 'quote')
      children.push(
        new Paragraph({
          children: runsFor(b.text, { italics: true, color: '6B4E16' }),
          indent: { left: 400 },
          border: { left: { style: BorderStyle.SINGLE, size: 12, color: 'C9A227', space: 8 } },
        }),
      );
    else if (b.type === 'math') children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 120 }, children: [math!.mathForWord(d, b.tex, true)] }));
    else if (b.type === 'picture') {
      const p = pictureBytes(meta.pictures?.find((x) => x.id === b.id), 600 * (b.width / 100), 620);
      const caption = p ? b.caption : [b.caption, MISSING].filter(Boolean).join(': ');
      if (p) children.push(new Paragraph({ alignment: AlignmentType.CENTER, keepNext: !!caption, spacing: { before: 80, after: 60 }, children: [new ImageRun({ type: p.type, data: p.bytes, transformation: { width: Math.round(p.width), height: Math.round(p.height) }, altText: { name: b.caption || 'Picture', title: b.caption || 'Picture', description: b.caption || 'Picture' } })] }));
      if (caption) children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 160 }, children: [new TextRun({ text: caption, italics: true, size: 19, color: '444444' })] }));
    } else if (b.type === 'space') for (let i = 0; i < b.lines; i += 1) children.push(new Paragraph({ spacing: { before: 200 }, tabStops: [{ type: TabStopType.RIGHT, position: 9000, leader: LeaderType.DOT }], children: [new TextRun({ text: '\t', color: '888888' })] }));
    else if (b.type === 'page') children.push(new Paragraph({ children: [new PageBreak()] }));
    else if (b.type === 'code') children.push(...b.text.split('\n').map((line) => new Paragraph({ children: [new TextRun({ text: line, font: 'Consolas', size: 18 })] })));
    else if (b.type === 'hr') children.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '999999', space: 1 } } }));
    else if (b.type === 'table') {
      const shares = columnShares(b.rows).map((s) => Math.round(s * (meta.landscape ? 15398 : 9026)));
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          columnWidths: shares,
          rows: b.rows.map(
            (row, ri) =>
              new TableRow({
                tableHeader: ri === 0,
                children: row.map(
                  (cell, ci) =>
                    new TableCell({
                      width: { size: shares[ci], type: WidthType.DXA },
                      shading: ri === 0 ? { type: ShadingType.CLEAR, fill: 'E8EEF7', color: 'auto' } : undefined,
                      children: [new Paragraph({ children: runsFor(cell, ri === 0 ? { bold: true } : {}) })],
                    }),
                ),
              }),
          ),
        }),
        new Paragraph(''),
      );
    }
  }
  for (const [i, who] of (meta.signatures ?? []).entries())
    children.push(
      new Paragraph({
        spacing: { before: i ? 280 : 560 },
        keepLines: true,
        keepNext: i < meta.signatures!.length - 1,
        tabStops: [{ type: TabStopType.RIGHT, position: 6000, leader: LeaderType.UNDERSCORE }, { type: TabStopType.LEFT, position: 6200 }, { type: TabStopType.RIGHT, position: 9000, leader: LeaderType.UNDERSCORE }],
        children: [new TextRun(`${who}: \t\tDate: \t`)],
      }),
    );
  const doc = new Document({
    creator: meta.author || 'Deep Tutor Pro',
    title: meta.title || 'Document',
    numbering: {
      config: [
        {
          reference: 'num',
          levels: [0, 1, 2, 3].map((level) => ({
            level,
            format: LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 360 * (level + 1), hanging: 260 } } },
          })),
        },
      ],
    },
    sections: [
      {
        ...(meta.landscape ? { properties: { page: { size: { orientation: d.PageOrientation.LANDSCAPE, width: 11906, height: 16838 }, margin: { top: 720, bottom: 720, left: 720, right: 720 } } } } : {}),
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: `${footerText(meta)}  ·  Page `, size: 16, color: '777777' }), new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '777777' })],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  return Packer.toBlob(doc);
}

// ---------------------------------------------------------------- PPTX ----

export async function exportPptx(markdown: string, meta: DocMeta = {}): Promise<Blob> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = meta.author || 'Deep Tutor Pro';
  pptx.title = meta.title || 'Presentation';
  const accent = '1F4E79';
  pptx.defineSlideMaster({
    title: 'DTP',
    background: { color: 'FFFFFF' },
    objects: [
      { rect: { x: 0, y: 0, w: '100%', h: 0.12, fill: { color: accent } } },
      { text: { text: footerText(meta), options: { x: 0.4, y: 7.05, w: 9, h: 0.3, fontSize: 9, color: '888888' } } },
    ],
    slideNumber: { x: 12.4, y: 7.05, fontSize: 9, color: '888888' },
  });
  const slides = toSlides(markdown);
  const titleSlide = pptx.addSlide();
  titleSlide.background = { color: accent };
  titleSlide.addText(meta.title || slides[0]?.title || 'Presentation', { x: 0.6, y: 2.2, w: 12, h: 1.4, fontSize: 40, bold: true, color: 'FFFFFF' });
  if (meta.subtitle) titleSlide.addText(meta.subtitle, { x: 0.6, y: 3.7, w: 12, h: 0.8, fontSize: 20, color: 'DCE6F2' });
  const logo = logoOf(meta, 220, 100);
  if (logo) {
    // On white, because most logos are made for paper.
    titleSlide.addShape('rect', { x: 0.6, y: 0.5, w: logo.width / 72 + 0.3, h: logo.height / 72 + 0.3, fill: { color: 'FFFFFF' } });
    titleSlide.addImage({ data: meta.logo!, x: 0.75, y: 0.65, w: logo.width / 72, h: logo.height / 72, altText: 'Logo' });
  }
  if (meta.institution) titleSlide.addText(meta.institution, { x: 0.6, y: 4.5, w: 12, h: 0.6, fontSize: 16, color: 'DCE6F2' });
  for (const s of slides) {
    if (meta.title && s === slides[0] && s.title === meta.title && !s.bullets.length) continue;
    if (!s.bullets.length && !s.tables.length && !s.pictures.length) {
      const divider = pptx.addSlide({ masterName: 'DTP' });
      divider.background = { color: 'E8EEF7' };
      divider.addText(s.title, { x: 0.6, y: 2.8, w: 12, h: 1.2, fontSize: 34, bold: true, color: accent });
      if (s.notes.length) divider.addNotes(s.notes.join('\n'));
      continue;
    }
    // Long sections are split over several slides so text stays readable.
    const chunks: (typeof s.bullets)[] = [];
    for (let i = 0; i < Math.max(1, s.bullets.length); i += 9) chunks.push(s.bullets.slice(i, i + 9));
    // Pictures have slides of their own, in the size they need.
    chunks.forEach((bullets, ci) => {
      if (!bullets.length && !s.tables.length) return;
      const slide = pptx.addSlide({ masterName: 'DTP' });
      slide.addText(ci ? `${s.title} (cont.)` : s.title, { x: 0.5, y: 0.3, w: 12.3, h: 0.9, fontSize: 28, bold: true, color: accent });
      let y = 1.35;
      const hasTable = ci === chunks.length - 1 && s.tables.length > 0;
      if (bullets.length) {
        const size = bullets.length > 7 ? 15 : bullets.length > 4 ? 18 : 20;
        const h = hasTable ? 2.6 : 5.4;
        slide.addText(
          bullets.map((b) => ({ text: b.text, options: { bullet: b.bold ? false : { indent: 18 }, bold: b.bold, indentLevel: b.depth, breakLine: true } })),
          { x: 0.6, y, w: 12.1, h, fontSize: size, color: '222222', valign: 'top', paraSpaceAfter: 6, fit: 'shrink' },
        );
        y += h + 0.15;
      }
      if (hasTable) {
        slide.addTable(
          s.tables[0].map((row, ri) => row.map((cell) => ({ text: cell, options: { bold: ri === 0, fill: { color: ri === 0 ? 'E8EEF7' : 'FFFFFF' } } }))),
          { x: 0.6, y, w: 12.1, fontSize: 12, border: { type: 'solid', pt: 0.5, color: 'B0B7C3' }, autoPage: false },
        );
      }
      if (s.notes.length && ci === 0) slide.addNotes(s.notes.join('\n'));
    });
    for (const shown of s.pictures) {
      const own = meta.pictures?.find((x) => x.id === shown.id);
      const p = pictureBytes(own, 12.1, shown.caption ? 4.9 : 5.5);
      if (!p) continue;
      const slide = pptx.addSlide({ masterName: 'DTP' });
      slide.addText(s.title, { x: 0.5, y: 0.3, w: 12.3, h: 0.9, fontSize: 28, bold: true, color: accent });
      slide.addImage({ data: own!.data, x: 0.6 + (12.1 - p.width) / 2, y: 1.35, w: p.width, h: p.height, altText: shown.caption || 'Picture' });
      if (shown.caption) slide.addText(shown.caption, { x: 0.6, y: 6.35, w: 12.1, h: 0.5, fontSize: 14, italic: true, align: 'center', color: '444444' });
      if (s.notes.length && !s.bullets.length && !s.tables.length) slide.addNotes(s.notes.join('\n'));
    }
  }
  return new Blob([(await pptx.write({ outputType: 'blob' })) as Blob], { type: MIME.pptx });
}

// ---------------------------------------------------------------- XLSX ----

export interface SheetDef {
  name: string;
  columns: { header: string; key: string; width?: number }[];
  rows: Record<string, string | number | null>[];
  notes?: string[];
}

export async function exportXlsx(sheets: SheetDef[], meta: DocMeta = {}): Promise<Blob> {
  const mod = await import('exceljs');
  const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  wb.creator = meta.author || 'Deep Tutor Pro';
  wb.created = new Date();
  for (const def of sheets) {
    const ws = wb.addWorksheet(def.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet');
    ws.columns = def.columns.map((c) => ({ header: c.header, key: c.key, width: c.width || Math.max(10, c.header.length + 2) }));
    for (const row of def.rows) ws.addRow(row);
    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    if (def.rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: def.columns.length } };
    if (def.notes?.length) {
      ws.addRow([]);
      for (const n of def.notes) ws.addRow([n]).font = { italic: true, color: { argb: 'FF555555' } };
    }
  }
  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: MIME.xlsx });
}

/** Read the first sheet of an .xlsx file as rows of cell text. */
export async function readXlsxRows(file: Blob): Promise<string[][]> {
  const mod = await import('exceljs');
  const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  const rows: string[][] = [];
  ws?.eachRow({ includeEmpty: false }, (row) => {
    const values = (row.values as unknown[]).slice(1);
    rows.push(
      values.map((v) => {
        if (v === null || v === undefined) return '';
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        if (typeof v === 'object') {
          const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
          if (o.richText) return o.richText.map((r) => r.text).join('');
          return String(o.text ?? o.result ?? '');
        }
        return String(v);
      }),
    );
  });
  return rows;
}

// ----------------------------------------------------------------- PDF ----

export async function exportPdf(markdown: string, meta: DocMeta = {}): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: meta.landscape ? 'landscape' : 'portrait' });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const M = 56;
  const width = W - 2 * M;
  let y = M;
  const ensure = (h: number) => {
    if (y + h > H - M) {
      pdf.addPage();
      y = M;
    }
  };
  const { addSymbols, needsSymbols, textWriter } = await import('./pdfText');
  const maths = hasMath(markdown) ? await import('./math') : null;
  const words = [markdown, meta.title, meta.subtitle, meta.institution, meta.department, meta.contact, ...(meta.signatures ?? [])].join(' ');
  const writer = textWriter(pdf, (!!maths || needsSymbols(words)) && (await addSymbols(pdf)));
  const equation = (r: Run, size: number) => (maths && r.math ? maths.mathBox(writer.pen, r.math, size, false) : null);
  type Opts = { size?: number; style?: 'normal' | 'bold' | 'italic'; indent?: number; color?: [number, number, number]; gap?: number; bullet?: string; align?: 'center' };
  const write = (text: string | Run[], { size = 11, style = 'normal', indent = 0, color = [30, 30, 30], gap = 6, bullet = '', align }: Opts = {}) => {
    const runs: Run[] = typeof text === 'string' ? [{ text }] : text;
    writer.lines(runs, size, width - indent - (bullet ? 14 : 0), style, equation).forEach((line, i) => {
      // Taller than usual when an equation stands in it.
      const lh = Math.max(size * 1.35, line.up + line.down + size * 0.3);
      ensure(lh);
      const at = y + Math.max(size, line.up + size * 0.15);
      pdf.setTextColor(...color);
      if (bullet && i === 0) writer.pen.text(bullet, size).draw(M + indent, at);
      let x = align === 'center' ? (W - line.width) / 2 : M + indent + (bullet ? 14 : 0);
      for (const box of line.boxes) {
        box.draw(x, at);
        x += box.width;
      }
      y += lh;
    });
    y += gap;
  };
  const logo = logoOf(meta, 170, 60);
  if (logo) {
    try {
      pdf.addImage(logo.bytes, 'PNG', (W - logo.width) / 2, y, logo.width, logo.height, undefined, 'FAST');
      y += logo.height + 8;
    } catch {
      // Damaged inside: the document goes without it.
    }
  }
  if (meta.institution) write(meta.institution.toUpperCase(), { size: 13, style: 'bold', align: 'center', gap: under(meta).length ? 1 : 4 });
  under(meta).forEach((line, i, all) => write(line, { size: 10, align: 'center', color: [70, 70, 70], gap: i < all.length - 1 ? 1 : 8 }));
  if (meta.title) write(meta.title, { size: 20, style: 'bold', color: [31, 78, 121], gap: 4 });
  if (meta.subtitle) write(meta.subtitle, { size: 10, style: 'italic', color: [90, 90, 90], gap: 14 });
  const sizes = [18, 15, 13, 12, 11, 11];
  const blocks = parseMarkdown(withoutRepeatedTitle(markdown, meta.title));
  for (const [at, b] of blocks.entries()) {
    // A question and its options stay on one page.
    const next = blocks[at + 1];
    if (b.type === 'para' && next?.type === 'list' && next.lettered) {
      const lines = [b.text, ...next.items.map((x) => x.text)].reduce((n, t) => n + writer.lines(inlineRuns(t), 11, width - 30).length, 0);
      ensure(Math.min(H - 2 * M, lines * 15 + next.items.length * 3 + 6));
    }
    if (b.type === 'heading') {
      y += 6;
      ensure(40);
      write(inlineRuns(b.text), { size: sizes[b.level - 1], style: 'bold', color: [31, 78, 121] });
    } else if (b.type === 'para') write(inlineRuns(b.text));
    else if (b.type === 'list') b.items.forEach((it, i) => write(inlineRuns(b.lettered ? it.text.slice(3) : it.text), { indent: 12 + it.depth * 16, bullet: b.lettered ? it.text.slice(0, 2) : b.ordered ? `${i + 1}.` : '•', gap: 3 }));
    else if (b.type === 'quote') write(inlineRuns(b.text), { style: 'italic', indent: 14, color: [107, 78, 22] });
    else if (b.type === 'math') {
      let box = maths!.mathBox(writer.pen, b.tex, 12, true);
      // Too wide for the page: smaller.
      if (box.width > width) box = maths!.mathBox(writer.pen, b.tex, Math.max(6, (12 * width) / box.width), true);
      ensure(box.up + box.down + 14);
      pdf.setTextColor(30, 30, 30);
      box.draw(M + Math.max(0, (width - box.width) / 2), y + 4 + box.up);
      y += box.up + box.down + 16;
    } else if (b.type === 'picture') {
      const p = pictureBytes(meta.pictures?.find((x) => x.id === b.id), width * (b.width / 100), 460);
      let drawn = false;
      if (p) {
        ensure(p.height + (b.caption ? 30 : 10));
        try {
          pdf.addImage(p.bytes, p.type === 'png' ? 'PNG' : 'JPEG', (W - p.width) / 2, y + 4, p.width, p.height, undefined, 'FAST');
          y += p.height + 8;
          drawn = true;
        } catch {
          // Damaged inside: said in its place.
        }
      }
      const caption = drawn ? b.caption : [b.caption, MISSING].filter(Boolean).join(': ');
      if (caption) write(caption, { size: 9.5, style: 'italic', align: 'center', color: [70, 70, 70], gap: 10 });
    }
    else if (b.type === 'page') {
      pdf.addPage();
      y = M;
    } else if (b.type === 'space')
      for (let i = 0; i < b.lines; i += 1) {
        ensure(24);
        y += 24;
        pdf.setDrawColor(150);
        pdf.setLineDashPattern([1, 2], 0);
        pdf.line(M, y - 4, W - M, y - 4);
        pdf.setLineDashPattern([], 0);
      }
    else if (b.type === 'code') write(b.text, { size: 9, indent: 8, color: [60, 60, 60] });
    else if (b.type === 'hr') {
      ensure(12);
      pdf.setDrawColor(180);
      pdf.line(M, y + 4, W - M, y + 4);
      y += 12;
    } else if (b.type === 'table') {
      const widths = columnShares(b.rows).map((s) => s * width);
      const left = widths.map((_, i) => M + widths.slice(0, i).reduce((a, w) => a + w, 0));
      for (const [ri, row] of b.rows.entries()) {
        const cells = row.map((c, ci) => writer.lines(inlineRuns(c), 9, widths[ci] - 8, ri === 0 ? 'bold' : 'normal', equation));
        const high = (line: { up: number; down: number }) => Math.max(11, line.up + line.down + 2);
        const rh = Math.max(...cells.map((c) => c.reduce((n, line) => n + high(line), 0))) + 8;
        ensure(rh);
        cells.forEach((lines, ci) => {
          if (ri === 0) {
            pdf.setFillColor(232, 238, 247);
            pdf.rect(left[ci], y, widths[ci], rh, 'F');
          }
          pdf.setDrawColor(176, 183, 195);
          pdf.rect(left[ci], y, widths[ci], rh);
          pdf.setTextColor(30, 30, 30);
          let top = y + 4;
          for (const line of lines) {
            let x = left[ci] + 4;
            for (const box of line.boxes) {
              box.draw(x, top + Math.max(8, line.up));
              x += box.width;
            }
            top += high(line);
          }
        });
        y += rh;
      }
      y += 10;
    }
  }
  if (meta.signatures?.length) {
    ensure(24 + meta.signatures.length * 30);
    y += 24;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(11);
    pdf.setTextColor(30, 30, 30);
    pdf.setDrawColor(90);
    for (const who of meta.signatures) {
      const [label] = pdf.splitTextToSize(`${who}:`, width * 0.4) as string[];
      const date = M + width * 0.7;
      pdf.text(label, M, y + 11);
      pdf.line(M + pdf.getTextWidth(label) + 6, y + 13, date - 10, y + 13);
      pdf.text('Date:', date, y + 11);
      pdf.line(date + pdf.getTextWidth('Date:') + 6, y + 13, W - M, y + 13);
      y += 30;
    }
  }
  const pages = pdf.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    pdf.setPage(p);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(120);
    const foot = writer.pen.text(`${footerText(meta)}  ·  Page ${p} of ${pages}`, 8);
    foot.draw((W - foot.width) / 2, H - 28);
  }
  return pdf.output('blob');
}
