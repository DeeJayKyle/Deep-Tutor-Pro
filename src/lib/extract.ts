// Reads text out of uploaded documents and images on the device, so it works
// offline: PDF (text layer, with OCR for scanned pages), Word, PowerPoint and
// Excel old and new, OpenDocument, e-books, RTF, web pages, e-mails, plain text,
// and photos (OCR). What a file is, is told by what is in it, not by its name.
// Pictures inside documents are read as well.
import { ReaderUnusable, readerPool } from './ocr/pool';

export interface Extracted {
  text: string;
  pages: number;
  ocrPages: number;
  kind: 'pdf' | 'image' | 'docx' | 'pptx' | 'xlsx' | 'odf' | 'text';
  note?: string;
}

export type Progress = (message: string, fraction?: number) => void;

const MIN_PAGE_CHARS = 25; // fewer characters → treat the page as scanned
export const MAX_OCR_PAGES = 600;
/** Pages read with less certainty than this are named, so the tutor can check them. */
export const UNSURE = 0.9;

/** Endings of files that are worth opening when a whole folder is added. */
export const READABLE = new Set(
  ('pdf docx docm dotx dotm doc dot pptx pptm ppsx ppsm potx potm ppt pps pot xlsx xlsm xltx xltm xls xlt odt ott odp otp ods ots epub xps oxps pages key numbers msg eml mht mhtml ' +
    'txt text md markdown csv tsv json xml tex log srt vtt html htm xhtml rtf png jpg jpeg jfif webp bmp gif tif tiff heic heif avif svg').split(' '),
);
/** For file pickers. Any file: phones grey out documents they do not know by their ending. */
export const ACCEPT = '*/*';

/** Reads text in an image with the device's own OCR (Android ML Kit, Windows OCR). */
export type ImageReader = (image: Blob, said?: string) => Promise<string>;
interface Environment {
  baseUrl: string;
  nativeOcr?: ImageReader;
  /** Phones: the device's own OCR is far quicker there than the built-in reader. */
  nativeFirst?: boolean;
  /** AI, for pages the device cannot read with certainty, or for all of them. */
  expert?: { read: ImageReader; pages: 'hard' | 'all' };
}
let environment: Environment = { baseUrl: typeof document === 'undefined' ? '' : document.baseURI };
/** Where the app's files are, and the device's OCR if it has one. Set by the engine worker, which cannot see the page. */
export function setExtractEnvironment(next: Environment): void {
  environment = next;
}

const vendor = (name: string) => new URL(`vendor/${name}/`, environment.baseUrl).href;

export function extOf(name: string): string {
  return (name.split('.').pop() || '').toLowerCase();
}

export function isImage(file: { name: string; type?: string }): boolean {
  return (/^image\//.test(file.type || '') && !/svg/.test(file.type!)) || ['png', 'jpg', 'jpeg', 'jfif', 'webp', 'bmp', 'gif', 'tif', 'tiff', 'heic', 'heif', 'avif'].includes(extOf(file.name));
}

// ------------------------------------------------------------------- OCR --

interface PageResult {
  text: string;
  /** 0 to 1; undefined when the engine does not say. */
  score?: number;
  byAi?: boolean;
}
interface OcrEngine {
  /** Pages worth reading at the same time. */
  parallel: number;
  /** `alone`: without asking AI. */
  read: (image: AnyCanvas | Blob, alone?: boolean) => Promise<PageResult>;
  close: () => Promise<unknown>;
}

async function createTesseract(onProgress?: (p: number) => void): Promise<{ read: ImageReader; close: () => Promise<unknown> }> {
  const { createWorker } = await import('tesseract.js');
  const base = vendor('tesseract');
  try {
    const worker = await createWorker('eng', 1, {
      workerPath: `${base}worker.min.js`,
      corePath: base,
      langPath: base,
      gzip: true,
      workerBlobURL: false,
      logger: (m: { status: string; progress: number }) => {
        if (m.status === 'recognizing text') onProgress?.(m.progress);
      },
    });
    return { read: async (image) => ((await worker.recognize(image)).data.text || '').trim(), close: () => worker.terminate() };
  } catch (err) {
    // On the web the engine is downloaded the first time it is needed, then kept.
    if (!navigator.onLine) throw new Error('Reading scans and photos needs a connection the first time. After that it works offline too.');
    throw new Error(`The OCR engine could not start (${(err as Error | undefined)?.message || err || 'its files could not be loaded'}).`);
  }
}

const canPool = () => typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined';
const MAX_PHOTO_SIDE = 3200;

/**
 * The built-in page reader (PaddleOCR, several pages at once), the device's own
 * OCR and Tesseract, in that order; on phones the device's own comes first. An
 * engine that fails on a page hands it to the next one, and an engine that
 * cannot run here is not tried again.
 */
function createOcrEngine(onProgress?: (p: number) => void, env = environment): OcrEngine {
  let native = env.nativeOcr;
  let paddle = canPool();
  let tesseract: ReturnType<typeof createTesseract> | undefined;

  const byPaddle = async (image: AnyCanvas | Blob): Promise<PageResult | null> => {
    if (!paddle) return null;
    try {
      let bitmap = await createImageBitmap(image);
      const scale = MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height);
      if (scale < 1) {
        const full = bitmap;
        bitmap = await createImageBitmap(full, { resizeWidth: Math.round(full.width * scale), resizeHeight: Math.round(full.height * scale), resizeQuality: 'high' });
        full.close();
      }
      return await readerPool().read(vendor('paddle-v6'), bitmap);
    } catch (err) {
      if (err instanceof ReaderUnusable) paddle = false;
      return null;
    }
  };
  const byDevice = async (image: AnyCanvas | Blob): Promise<PageResult | null> => {
    if (!native) return null;
    try {
      const text = (await native(await toImage(image))).trim();
      return text ? { text } : null;
    } catch {
      native = undefined;
      return null;
    }
  };
  const byTesseract = async (image: AnyCanvas | Blob): Promise<PageResult> => {
    tesseract ??= createTesseract(onProgress);
    return { text: await (await tesseract).read(await toImage(image)) };
  };
  const byThisDevice = async (image: AnyCanvas | Blob): Promise<PageResult> => {
    const [first, second] = env.nativeFirst ? [byDevice, byPaddle] : [byPaddle, byDevice];
    return (await first(image)) ?? (await second(image)) ?? byTesseract(image);
  };
  let expert = env.expert;
  return {
    parallel: paddle ? readerPool().size + 1 : 1, // one page being drawn while the others are read
    read: async (image, alone = false) => {
      if (alone) return byThisDevice(image);
      let own: PageResult | undefined;
      let problem: unknown;
      if (expert?.pages !== 'all') {
        try {
          own = await byThisDevice(image);
        } catch (err) {
          problem = err;
        }
        if (own && !isHard(own)) return own;
      }
      if (expert) {
        const picture = await toImage(image);
        // A drawn page with nothing on it is a very small picture.
        if (!own?.text && !(image instanceof Blob) && picture.size < BLANK) return { text: '' };
        try {
          const text = (await expert.read(picture, own?.text)).trim();
          if (text) return { text, byAi: true, score: /\[illegible\]|\(\?\)/i.test(text) ? 0 : 1 };
        } catch {
          expert = undefined; // no key, no connection, no requests left, or it names students: the device goes on alone
        }
      }
      if (own) return own;
      if (problem) throw problem;
      return byThisDevice(image);
    },
    close: async () => (await tesseract?.catch(() => undefined))?.close(),
  };
}

const BLANK = 12_000;

/** Read without certainty, or so that hardly any of it is words. */
export function isHard({ text, score }: PageResult): boolean {
  if (!text.trim()) return true;
  if (score !== undefined) return score < UNSURE;
  const tokens = text.split(/\s+/).filter(Boolean);
  const words = tokens.filter((t) => /^["'(]?[a-z]{2,20}[.,;:!?)"']*$/i.test(t) && /[aeiouy]/i.test(t) && !/[^aeiouy\W]{6}/i.test(t));
  return tokens.length >= 8 && words.length < tokens.length * 0.45 && tokens.filter((t) => /^[\d.,%/()-]+$/.test(t)).length < tokens.length * 0.4; // a table of figures is no puzzle
}

/** OCR a photo or rendered page. */
export async function ocrImage(image: Blob, onProgress?: Progress): Promise<PageResult> {
  onProgress?.('Reading text from the image…', 0);
  const engine = createOcrEngine((p) => onProgress?.('Reading text from the image…', p));
  try {
    return await engine.read(image);
  } finally {
    await engine.close();
  }
}

/** Runs `work` for every item, `limit` at a time. */
export async function eachOf<T>(items: T[], limit: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await work(items[i], i);
      }
    }),
  );
}

const pageList = (pages: number[]) => `${pages.length === 1 ? 'Page' : 'Pages'} ${pages.slice(0, 12).join(', ')}${pages.length > 12 ? ` and ${pages.length - 12} more` : ''}`;

// ------------------------------------------------------------------- PDF --

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof document === 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}
const toImage = async (canvas: AnyCanvas | Blob): Promise<Blob> =>
  canvas instanceof Blob
    ? canvas
    : 'convertToBlob' in canvas
    ? canvas.convertToBlob({ type: 'image/png' })
    : new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The page could not be drawn.'))), 'image/png'));

/** pdf.js draws helper canvases through the page's document, which a worker does not have. */
class OffscreenCanvasFactory {
  create(width: number, height: number) {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  }
  reset(entry: { canvas: OffscreenCanvas }, width: number, height: number) {
    entry.canvas.width = width;
    entry.canvas.height = height;
  }
  destroy(entry: { canvas: OffscreenCanvas | null; context: unknown }) {
    if (entry.canvas) entry.canvas.width = entry.canvas.height = 0;
    entry.canvas = null;
    entry.context = null;
  }
}
/** Colour filters need the page's DOM; text recognition does not need them. */
class NoFilterFactory {
  addFilter = () => 'none';
  addHCMFilter = () => 'none';
  addAlphaFilter = () => 'none';
  addLuminosityFilter = () => 'none';
  addKnockoutFilter = () => 'none';
  addHighlightHCMFilter = () => 'none';
  destroy = () => undefined;
}

async function loadPdfjs() {
  if (typeof document === 'undefined') {
    // Inside the engine worker pdf.js parses on this same thread.
    const g = globalThis as { pdfjsWorker?: unknown };
    g.pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs' as string);
  }
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  return lib;
}

/** A PDF, to read or to show. End with loadingTask.destroy(). */
export async function openPdf(file: Blob) {
  const pdfjs = await loadPdfjs();
  const inWorker = typeof document === 'undefined';
  return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), ...(inWorker ? { CanvasFactory: OffscreenCanvasFactory, FilterFactory: NoFilterFactory, disableFontFace: true } : {}) }).promise;
}

export async function readPdf(file: Blob, onProgress?: Progress, ocr = true, signal?: AbortSignal): Promise<Extracted> {
  const doc = await openPdf(file);
  const task = doc.loadingTask;
  const pages: string[] = [];
  const scanned: number[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n += 1) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = (content.items as { str?: string; hasEOL?: boolean }[])
        .map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' '))
        .join('')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
      pages.push(text);
      if (text.length < MIN_PAGE_CHARS) scanned.push(n);
      onProgress?.(`Reading page ${n} of ${doc.numPages}…`, n / doc.numPages);
    }
    let ocrPages = 0;
    const toOcr = ocr ? scanned.slice(0, MAX_OCR_PAGES) : [];
    const unsure: number[] = [];
    const failed: number[] = [];
    const byAiPages: number[] = [];
    if (toOcr.length) {
      const engine = createOcrEngine();
      let done = 0;
      let problem: unknown;
      try {
        onProgress?.(`Recognising text on ${toOcr.length} scanned page${toOcr.length === 1 ? '' : 's'}…`, 0);
        await eachOf(toOcr, engine.parallel, async (n) => {
          signal?.throwIfAborted();
          try {
            const page = await doc.getPage(n);
            // The same sharpness for every paper size.
            const { width, height } = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: Math.min(4, 2000 / Math.max(width, height)) });
            const canvas = makeCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
            // pdf.js accepts an OffscreenCanvas; its types only name the page's canvas.
            await page.render({ canvasContext: canvas.getContext('2d') as CanvasRenderingContext2D, viewport, canvas: canvas as HTMLCanvasElement }).promise;
            const { text, score, byAi } = await engine.read(canvas);
            canvas.width = canvas.height = 0;
            page.cleanup();
            if (text) {
              pages[n - 1] = text;
              ocrPages += 1;
              if (byAi) byAiPages.push(n);
              if (score !== undefined && score < UNSURE) unsure.push(n);
            }
          } catch (err) {
            // One bad page does not stop the others.
            failed.push(n);
            problem ??= err;
          }
          done += 1;
          onProgress?.(`Recognising text: ${done} of ${toOcr.length} scanned pages`, done / toOcr.length);
        });
      } finally {
        await engine.close();
      }
      if (failed.length === toOcr.length && !pages.some((t) => t.length >= MIN_PAGE_CHARS)) throw problem;
    }
    const text = pages
      .map((t, i) => (t ? `[Page ${i + 1}]\n${t}` : ''))
      .filter(Boolean)
      .join('\n\n');
    const skipped = Math.max(0, scanned.length - toOcr.length);
    const byNumber = (list: number[]) => pageList(list.sort((a, b) => a - b));
    const note = [
      byAiPages.length && `${byNumber(byAiPages)}: hard to read, so read by Google. Check the text.`,
      unsure.length && `${byNumber(unsure)}: hard to read, check the text.`,
      failed.length && `${byNumber(failed)}: could not be read.`,
      skipped && `${skipped} scanned page(s) beyond the first ${MAX_OCR_PAGES} were skipped.`,
    ]
      .filter(Boolean)
      .join(' ');
    return { text, pages: pages.length, ocrPages, kind: 'pdf', note: note || undefined };
  } finally {
    await task.destroy();
  }
}

// --------------------------------------------------- Office / OpenDocument --

function xmlDoc(xml: string): Document {
  return new DOMParser().parseFromString(xml, 'application/xml');
}

const STRICT_W = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
const OLD_COPY = 'Fallback'; // the same drawing again, for programs that are older

/** A place in a text where a picture is; replaced by what the picture says. */
const mark = (id: string) => `\u0001${id}\u0001`;
/** The picture an element shows, by its relation. */
const pictureOf = (el: Element): string => (el.localName === 'blip' ? 'embed' : el.localName === 'imagedata' ? 'id' : '') && (Array.from(el.attributes).find((a) => (a.localName === 'embed' || a.localName === 'id') && a.name.includes(':'))?.value ?? '');

/** Word: paragraphs in order, tables as pipe-separated rows. */
export function docxXmlToText(xml: string): string {
  const doc = xmlDoc(xml);
  // Files saved as "Strict Open XML" name the same things differently.
  const W = xml.includes(STRICT_W) ? STRICT_W : 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const body = doc.getElementsByTagNameNS(W, 'body')[0] ?? doc.documentElement;
  const out: string[] = [];
  const paraText = (p: Element) => {
    let s = '';
    const walk = (node: Element) => {
      for (const child of Array.from(node.children)) {
        if (child.localName === OLD_COPY) continue;
        const picture = pictureOf(child);
        if (picture) s += mark(picture);
        else if (child.namespaceURI === W && child.localName === 't') s += child.textContent ?? '';
        else if (child.namespaceURI === W && (child.localName === 'tab' || child.localName === 'ptab')) s += '\t';
        else if (child.namespaceURI === W && (child.localName === 'br' || child.localName === 'cr')) s += '\n';
        else walk(child);
      }
    };
    walk(p);
    return s;
  };
  const visit = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (child.namespaceURI !== W) {
        if (child.localName !== OLD_COPY) visit(child);
        continue;
      }
      if (child.localName === 'p') {
        const style = child.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') ?? child.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttribute('w:val') ?? '';
        const text = paraText(child).trim();
        if (!text) continue;
        const level = /^Heading(\d)/i.exec(style)?.[1];
        out.push(level ? `${'#'.repeat(Math.min(6, Number(level)))} ${text}` : text);
      } else if (child.localName === 'tbl') {
        for (const tr of Array.from(child.children).filter((c) => c.localName === 'tr')) {
          const cells = Array.from(tr.children)
            .filter((c) => c.localName === 'tc')
            .map((tc) =>
              Array.from(tc.getElementsByTagNameNS(W, 'p'))
                .map(paraText)
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim(),
            );
          if (cells.some(Boolean)) out.push(cells.join(' | '));
        }
      } else visit(child);
    }
  };
  visit(body);
  return out.join('\n');
}

/** PowerPoint and drawings: one line per paragraph, tables as pipe-separated rows, pictures by their mark. */
export function drawingXmlToText(xml: string): string {
  const out: string[] = [];
  const textOf = (p: Element) =>
    Array.from(p.getElementsByTagNameNS('*', '*'))
      .map((t) => (t.localName === 't' ? (t.textContent ?? '') : t.localName === 'br' ? '\n' : ''))
      .join('')
      .trim();
  const visit = (node: Element): void => {
    for (const el of Array.from(node.children)) {
      if (el.localName === OLD_COPY) continue;
      const picture = pictureOf(el);
      if (picture) out.push(mark(picture));
      else if (el.localName === 'tr' && /drawingml/.test(el.namespaceURI ?? '')) {
        const cells = Array.from(el.children).filter((c) => c.localName === 'tc').map((c) => Array.from(c.getElementsByTagNameNS(c.namespaceURI, 'p')).map(textOf).join(' ').replace(/\s+/g, ' ').trim());
        if (cells.some(Boolean)) out.push(cells.join(' | '));
      } else if (el.localName === 'p' && /drawingml/.test(el.namespaceURI ?? '')) out.push(textOf(el));
      else visit(el);
    }
  };
  visit(xmlDoc(xml).documentElement);
  return out.filter(Boolean).join('\n');
}

/** OpenDocument content.xml: headings, paragraphs, table rows and slides. */
export function odfXmlToText(xml: string): string {
  const out: string[] = [];
  let slide = 0;
  const textOf = (el: Element): string =>
    Array.from(el.childNodes)
      .map((n) => (n.nodeType === 3 ? (n.textContent ?? '') : n.nodeType !== 1 ? '' : /^(tab|s)$/.test((n as Element).localName) ? ' ' : (n as Element).localName === 'line-break' ? '\n' : /^(page-number|annotation)$/.test((n as Element).localName) ? '' : textOf(n as Element)))
      .join('');
  const visit = (node: Element): void => {
    for (const el of Array.from(node.children)) {
      const name = el.localName;
      if (name === 'h' || name === 'p') {
        const text = textOf(el).trim();
        const level = name === 'h' ? Number(Array.from(el.attributes).find((x) => x.localName === 'outline-level')?.value || 1) : 0;
        if (text) out.push(level ? `${'#'.repeat(Math.min(6, level))} ${text}` : text);
      } else if (name === 'table-row') {
        const cells = Array.from(el.children).filter((c) => c.localName === 'table-cell').map((c) => textOf(c).replace(/\s+/g, ' ').trim());
        if (cells.some(Boolean)) out.push(cells.join(' | ').replace(/(?: \| )+$/, ''));
      } else if (name === 'table' && !slide && /spreadsheet/.test(node.localName)) {
        out.push(`${out.length ? '\n' : ''}[Sheet: ${Array.from(el.attributes).find((x) => x.localName === 'name')?.value ?? ''}]`);
        visit(el);
      } else if (name === 'page') {
        slide += 1;
        out.push(`${out.length ? '\n' : ''}[Slide ${slide}]`);
        visit(el);
      } else if (name === 'notes') {
        const at = out.length;
        visit(el);
        const said = out.splice(at).join('\n');
        if (said) out.push(`Notes: ${said}`);
      } else visit(el);
    }
  };
  visit(xmlDoc(xml).documentElement);
  return out.join('\n');
}

type Zip = Awaited<ReturnType<typeof loadZip>>;
async function loadZip(file: Blob) {
  const { default: JSZip } = await import('jszip');
  try {
    return await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    throw new Error('This file is damaged and cannot be read. Try to open it, save it again, and add that copy.');
  }
}

/** What a part of an Office file refers to, by its number: rId3 → ppt/media/image1.png. */
async function relations(zip: Zip, part: string): Promise<Map<string, { type: string; target: string }>> {
  const at = part.lastIndexOf('/');
  const rels = await zip.file(`${part.slice(0, at)}/_rels/${part.slice(at + 1)}.rels`)?.async('string');
  const out = new Map<string, { type: string; target: string }>();
  for (const el of rels ? Array.from(xmlDoc(rels).getElementsByTagNameNS('*', 'Relationship')) : []) {
    if (el.getAttribute('TargetMode') === 'External') continue;
    const target = new URL(el.getAttribute('Target') ?? '', `file:///${part}`).pathname.slice(1);
    out.set(el.getAttribute('Id') ?? '', { type: (el.getAttribute('Type') ?? '').split('/').pop()!, target: decodeURIComponent(target) });
  }
  return out;
}

/** Diagrams and charts are parts of their own. */
async function drawingsOf(zip: Zip, rels: Awaited<ReturnType<typeof relations>>): Promise<string[]> {
  const out: string[] = [];
  for (const { type, target } of rels.values()) {
    if (type !== 'diagramData' && type !== 'chart') continue;
    const text = drawingXmlToText((await zip.file(target)?.async('string')) ?? '<x/>');
    if (text) out.push(text);
  }
  return out;
}

interface How {
  onProgress?: Progress;
  signal?: AbortSignal;
  environment: Environment;
}
const MAX_PICTURES = 300;
/** Smaller files are bullets, lines and logos. */
const SMALL_PICTURE = 4000;
const PICTURE = /\.(png|jpe?g|jfif|gif|bmp|webp|tiff?)$/i;

type Pictures = Map<string, () => Promise<Blob>>;
const unmarked = (text: string) => text.replace(/\u0001[^\u0001]*\u0001/g, '');
/** Puts what the pictures say where they stand; pictures without a place come last. */
async function withPictures(doc: Extracted, pictures: Pictures, how: How): Promise<Extracted> {
  const own = unmarked(doc.text).replace(/\[(Slide|Sheet)[^\]]*\]/g, '').trim();
  const read = new Map<string, string>();
  const todo = [...pictures].slice(0, MAX_PICTURES);
  // A document that is mostly pictures is a scan: every one is read as carefully as a scanned page.
  const isScan = own.length < todo.length * 80;
  let [done, unsure, failed] = [0, 0, 0];
  let problem: unknown;
  if (todo.length) {
    const engine = createOcrEngine(undefined, how.environment);
    try {
      await eachOf(todo, engine.parallel, async ([id, open]) => {
        how.signal?.throwIfAborted();
        try {
          const blob = await open();
          if (blob.size >= SMALL_PICTURE || (isScan && todo.length < 4)) {
            const { text, score } = await engine.read(blob, !isScan);
            const letters = text.replace(/[^\p{L}\p{N}]/gu, '').length;
            // A photo of a plant has no text, only specks that look like some.
            if (letters >= (isScan ? 1 : 8) && (isScan || score === undefined || score > 0.6)) {
              read.set(id, text);
              if (score !== undefined && score < UNSURE) unsure += 1;
            }
          }
        } catch (err) {
          failed += 1;
          problem ??= err;
        }
        done += 1;
        how.onProgress?.(`Reading text from ${todo.length === 1 ? 'a picture' : `pictures: ${done} of ${todo.length}`} in the document…`, done / todo.length);
      });
    } finally {
      await engine.close();
    }
    how.signal?.throwIfAborted();
    if (failed === todo.length && !own) throw problem;
  }
  const placed = new Set<string>();
  let text = doc.text.replace(/\u0001([^\u0001]*)\u0001/g, (_, id: string) => {
    if (placed.has(id) || !read.has(id)) return '';
    placed.add(id);
    return `\n[Picture]\n${read.get(id)}\n`;
  });
  const rest = [...read].filter(([id]) => !placed.has(id));
  if (rest.length) text += rest.map(([, t]) => `\n\n[Picture]\n${t}`).join('');
  const s = (n: number) => (n === 1 ? '1 picture' : `${n} pictures`);
  const note = [
    doc.note,
    read.size && `${s(read.size)} in it read as text.`,
    unsure && `${s(unsure)}: hard to read, check the text.`,
    failed && `${s(failed)} could not be read.`,
    pictures.size > MAX_PICTURES && `Only the first ${MAX_PICTURES} pictures were read.`,
  ]
    .filter(Boolean)
    .join(' ');
  return { ...doc, text: text.replace(/\n{3,}/g, '\n\n').replace(/^(\[Slide \d+\])\n\s*(?=\n\[Slide|$)/gm, '').trim(), ocrPages: doc.ocrPages + read.size, note: note || undefined };
}
const inZip = (zip: Zip, target: string) => async () => new Blob([await zip.file(target)!.async('arraybuffer')], { type: `image/${extOf(target).replace('jpg', 'jpeg').replace('tif', 'tiff').replace('tifff', 'tiff')}` });
/** Marks named after a relation become marks named after the picture itself, so that one shown twice is read once. */
function resolve(text: string, rels: Awaited<ReturnType<typeof relations>>, zip: Zip, pictures: Pictures): string {
  return text.replace(/\u0001([^\u0001]*)\u0001/g, (_, id: string) => {
    const target = rels.get(id)?.target ?? '';
    if (!PICTURE.test(target) || !zip.file(target)) return '';
    pictures.set(target, inZip(zip, target));
    return mark(target);
  });
}

async function readDocx(zip: Zip, how: How): Promise<Extracted> {
  const name = zip.file('word/document.xml') ? 'word/document.xml' : Object.keys(zip.files).find((n) => /^word\/document\d*\.xml$/.test(n));
  if (!name) throw new Error('This Word file has no document body.');
  const rels = await relations(zip, name);
  const pictures: Pictures = new Map();
  const parts = [resolve(docxXmlToText(await zip.file(name)!.async('string')), rels, zip, pictures), ...(await drawingsOf(zip, rels)).map(unmarked)];
  for (const n of Object.keys(zip.files).filter((x) => /^word\/(footnotes|endnotes)\.xml$/.test(x))) {
    const t = unmarked(docxXmlToText(await zip.file(n)!.async('string')));
    if (t.trim()) parts.push(t);
  }
  return withPictures({ text: parts.join('\n\n'), pages: 0, ocrPages: 0, kind: 'docx' }, pictures, how);
}

async function readPptx(zip: Zip, how: How): Promise<Extracted> {
  // As shown: the number in a file's name is the order the slides were made in.
  const show = await zip.file('ppt/presentation.xml')?.async('string');
  const order = await relations(zip, 'ppt/presentation.xml');
  const listed = show ? Array.from(xmlDoc(show).getElementsByTagNameNS('*', 'sldId')).flatMap((el) => order.get(Array.from(el.attributes).find((a) => a.name.includes(':') && a.localName === 'id')?.value ?? '')?.target ?? []) : [];
  const slideNames = listed.length
    ? listed.filter((n) => zip.file(n))
    : Object.keys(zip.files)
        .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  const parts: string[] = [];
  const pictures: Pictures = new Map();
  for (const [i, name] of slideNames.entries()) {
    const rels = await relations(zip, name);
    let text = [resolve(drawingXmlToText(await zip.file(name)!.async('string')), rels, zip, pictures), ...(await drawingsOf(zip, rels)).map(unmarked)].filter(Boolean).join('\n');
    const notes = zip.file([...rels.values()].find((r) => r.type === 'notesSlide')?.target ?? name.replace('slides/slide', 'notesSlides/notesSlide'));
    if (notes) {
      const n = unmarked(drawingXmlToText(await notes.async('string'))).replace(/^\d+$/gm, '').trim();
      if (n) text += `\nNotes: ${n}`;
    }
    if (text.trim()) parts.push(`[Slide ${i + 1}]\n${text}`);
  }
  return withPictures({ text: parts.join('\n\n'), pages: slideNames.length, ocrPages: 0, kind: 'pptx' }, pictures, how);
}

const plainXml = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/** The cells alone, for a workbook with something in it that ExcelJS does not know. */
export async function sheetsPlainly(zip: Zip): Promise<string[]> {
  const shared = [...((await zip.file('xl/sharedStrings.xml')?.async('string')) ?? '').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => plainXml(m[1].replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, '')));
  const out: string[] = [];
  const names = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]));
  for (const [i, name] of names.entries()) {
    const rows = [...(await zip.file(name)!.async('string')).matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)].map(([, row]) =>
      [...row.matchAll(/<(?:\w+:)?c\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?c>/g)].map(([, how, cell]) => {
        const value = plainXml(/<(?:\w+:)?(v|is)>([\s\S]*?)<\/(?:\w+:)?\1>/.exec(cell)?.[2] ?? '');
        return /t="s"/.test(how) ? (shared[Number(value)] ?? '') : value;
      }),
    );
    const text = rows.filter((r) => r.some((c) => c.trim())).map((r) => r.join(' | ')).join('\n');
    if (text) out.push(`[Sheet ${i + 1}]\n${text}`);
  }
  return out;
}

async function readXlsx(file: Blob, zip: Zip, how: How): Promise<Extracted> {
  const mod = await import('exceljs');
  const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  const parts: string[] = [];
  try {
    await wb.xlsx.load(await file.arrayBuffer());
    const say = (v: unknown): string => {
      if (v === null || v === undefined) return '';
      if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().replace(/T00:00:00\.000Z$/, '').replace('T', ' ').slice(0, 16);
      if (typeof v !== 'object') return String(v);
      const o = v as { text?: unknown; result?: unknown; richText?: { text: string }[]; error?: string };
      return o.richText ? o.richText.map((r) => r.text).join('') : (o.error ?? say(o.text ?? o.result));
    };
    for (const ws of wb.worksheets) {
      const rows: string[] = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const cells = Array.from((row.values as unknown[]).slice(1), say);
        if (cells.some((c) => c.trim())) rows.push(cells.join(' | '));
      });
      if (rows.length) parts.push(`[Sheet: ${ws.name}]\n${rows.join('\n')}`);
    }
  } catch {
    parts.splice(0, parts.length, ...(await sheetsPlainly(zip)));
  }
  const pictures: Pictures = new Map(Object.keys(zip.files).filter((n) => n.startsWith('xl/media/') && PICTURE.test(n)).map((n) => [n, inZip(zip, n)]));
  return withPictures({ text: parts.join('\n\n'), pages: wb.worksheets.length || parts.length, ocrPages: 0, kind: 'xlsx' }, pictures, how);
}

async function readOdf(zip: Zip, how: How): Promise<Extracted> {
  const pictures: Pictures = new Map(Object.keys(zip.files).filter((n) => /^(Pictures|media)\//.test(n) && PICTURE.test(n)).map((n) => [n, inZip(zip, n)]));
  return withPictures({ text: odfXmlToText(await zip.file('content.xml')!.async('string')), pages: 0, ocrPages: 0, kind: 'odf' }, pictures, how);
}

/** An e-book: its chapters in reading order. */
async function readEpub(zip: Zip, how: How): Promise<Extracted> {
  const box = xmlDoc((await zip.file('META-INF/container.xml')!.async('string')));
  const opf = box.getElementsByTagNameNS('*', 'rootfile')[0]?.getAttribute('full-path') ?? '';
  const book = xmlDoc((await zip.file(opf)?.async('string')) ?? '<x/>');
  const at = (href: string) => decodeURIComponent(new URL(href, `file:///${opf}`).pathname.slice(1));
  const files = new Map(Array.from(book.getElementsByTagNameNS('*', 'item')).map((i) => [i.getAttribute('id'), at(i.getAttribute('href') ?? '')]));
  const parts: string[] = [];
  for (const ref of Array.from(book.getElementsByTagNameNS('*', 'itemref'))) {
    const text = htmlToText((await zip.file(files.get(ref.getAttribute('idref')) ?? '')?.async('string')) ?? '');
    if (text) parts.push(text);
  }
  if (zip.file('META-INF/encryption.xml') && parts.join('').length < 200) throw new Error('This e-book is protected against copying and cannot be read. Use a copy without protection.');
  const pictures: Pictures = new Map([...files.values()].filter((n) => PICTURE.test(n) && zip.file(n)).map((n) => [n, inZip(zip, n)]));
  return withPictures({ text: parts.join('\n\n'), pages: 0, ocrPages: 0, kind: 'text' }, pictures, how);
}

/** Office, OpenDocument, e-book, XPS and Apple files are all ZIP archives; what is in them tells which. */
async function readArchive(file: File, how: How): Promise<Extracted> {
  const zip = await loadZip(file);
  const names = Object.keys(zip.files);
  const has = (re: RegExp) => names.some((n) => re.test(n));
  if (has(/^xl\/workbook\.xml$/) || has(/^xl\/worksheets\/sheet\d+\.xml$/)) return readXlsx(file, zip, how);
  if (has(/^xl\/workbook\.bin$/)) throw new Error('This is an Excel “binary workbook” (.xlsb), which is not supported. Open it in Excel and save it as .xlsx.');
  if (typeof DOMParser === 'undefined') throw new NeedsPage();
  if (has(/^word\//)) return readDocx(zip, how);
  if (has(/^ppt\//)) return readPptx(zip, how);
  if (zip.file('META-INF/container.xml')) return readEpub(zip, how);
  if (zip.file('content.xml')) return readOdf(zip, how);
  const pages = names.filter((n) => /\.fpage$/i.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (pages.length) {
    const texts = await Promise.all(pages.map(async (n) => Array.from(xmlDoc(await zip.file(n)!.async('string')).getElementsByTagNameNS('*', 'Glyphs')).map((g) => (g.getAttribute('UnicodeString') ?? '').replace(/^\{\}/, '')).join(' ').replace(/ {2,}/g, ' ').trim()));
    const pictures: Pictures = new Map(names.filter((n) => PICTURE.test(n)).map((n) => [n, inZip(zip, n)]));
    return withPictures({ text: texts.map((t, i) => (t ? `[Page ${i + 1}]\n${t}` : '')).filter(Boolean).join('\n\n'), pages: pages.length, ocrPages: 0, kind: 'text' }, pictures, how);
  }
  // Pages, Keynote and Numbers keep a picture of the document for others to show.
  const preview = names.find((n) => /Preview\.pdf$/i.test(n));
  if (preview) return readPdf(new Blob([await zip.file(preview)!.async('arraybuffer')]), how.onProgress, true, how.signal);
  if (has(/\.iwa$/)) throw new Error('Pages, Keynote and Numbers files are not supported. In that app choose Export To › PDF or Word, and add that file.');
  if (/^(docx|docm|dotx|dotm)$/.test(extOf(file.name))) throw new Error('This Word file has no document body.');
  throw new Error('This is a packed folder (.zip), which is not supported. Unpack it, and add the folder or the files in it.');
}

/** Only the page can parse XML; the engine worker hands such a file back. */
export class NeedsPage extends Error {
  constructor() {
    super('NEEDS_PAGE');
  }
}

async function readOld(file: Blob, how: How): Promise<Extracted> {
  const { readOldOffice } = await import('./oldOffice');
  const old = readOldOffice(new Uint8Array(await file.arrayBuffer()));
  const kind = ({ doc: 'docx', ppt: 'pptx', xls: 'xlsx', msg: 'text' } as const)[old.kind];
  return withPictures({ text: old.text, pages: old.pages, ocrPages: 0, kind }, new Map(old.pictures.map((p, i) => [`p${i}`, async () => p])), how);
}

// ------------------------------------------------------------------ text --

export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript').forEach((n) => n.remove());
  doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
  doc.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,h6,tr,section,article').forEach((n) => n.append('\n'));
  return (doc.body?.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Groups of an RTF file that hold no text of the document. */
const NOT_TEXT = /^(fonttbl|colortbl|stylesheet|info|generator|themedata|colorschememapping|latentstyles|datastore|xmlnstbl|listtable|listoverridetable|rsidtbl|header[lrf]?|footer[lrf]?|pntext|fldinst|object|nonshppict|bkmkstart|bkmkend|mmathPr|filetbl|revtbl)$/;
export function readRtf(rtf: string): { text: string; pictures: Blob[] } {
  const pictures: Blob[] = [];
  const decoder = new TextDecoder('windows-1252');
  const stack: { skip: boolean; uc: number }[] = [];
  let now = { skip: false, uc: 1 };
  let out = '';
  let over = 0; // letters that stand in for a \u before them
  const say = (s: string) => {
    if (over) over -= 1;
    else if (!now.skip) out += s;
  };
  const tokens = /\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n])/gi;
  for (let m = tokens.exec(rtf); m; m = tokens.exec(rtf)) {
    const [, word, n, hex, sign, brace, letter] = m;
    if (brace === '{') {
      stack.push(now);
      now = { ...now };
      over = 0;
    } else if (brace) {
      now = stack.pop() ?? now;
      over = 0;
    } else if (hex) say(decoder.decode(new Uint8Array([parseInt(hex, 16)])));
    else if (letter) say(letter);
    else if (sign === '*') {
      // An addition older programs may leave out: text only when we know it.
      if (!/^\\\*\\(shppict|shpinst|shptxt)/.test(rtf.slice(m.index, m.index + 12))) now.skip = true;
    } else if (sign) say(sign === '~' ? ' ' : sign === '_' ? '-' : sign === '-' ? '' : sign);
    else if (word === 'pict' && !now.skip) {
      let depth = 1;
      let end = tokens.lastIndex;
      for (; end < rtf.length && depth; end += 1) depth += rtf[end] === '{' ? 1 : rtf[end] === '}' ? -1 : 0;
      const body = rtf.slice(tokens.lastIndex, end - 1);
      const type = /\\(png|jpeg)blip/.exec(body)?.[1];
      const digits = /([0-9a-f\s]{100,})$/i.exec(body.replace(/\{[^{}]*\}/g, ''))?.[1].replace(/\s+/g, '');
      if (type && digits) pictures.push(new Blob([Uint8Array.from({ length: digits.length >> 1 }, (_, i) => parseInt(digits.substr(i * 2, 2), 16))], { type: `image/${type}` }));
      tokens.lastIndex = end - 1;
    } else if (word && NOT_TEXT.test(word)) now.skip = true;
    else if (word === 'uc') now.uc = Number(n);
    else if (word === 'u') {
      over = 0;
      say(String.fromCharCode((Number(n) + 65536) % 65536));
      over = now.uc;
    } else if (word === 'par' || word === 'line' || word === 'sect' || word === 'page') say('\n');
    else if (word === 'row') say('\n');
    else if (word === 'cell') say(' | ');
    else if (word === 'tab') say('\t');
    else if (word && word in SIGNS) say(SIGNS[word]);
    else if (word === 'bin') tokens.lastIndex += Number(n) || 0;
  }
  return { text: out.replace(/ \| \n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), pictures };
}
const SIGNS: Record<string, string> = { lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', endash: '–', emdash: '—', bullet: '•' };
export const rtfToText = (rtf: string): string => readRtf(rtf).text;

/** An e-mail or a web page saved in one file: its text, without what is attached. */
export function mimeToText(raw: string): string {
  const parts = (s: string): string[] => {
    const [, head = '', body = ''] = /^([\s\S]*?)\r?\n\r?\n([\s\S]*)$/.exec(s) ?? [];
    const field = (name: string) => new RegExp(`^${name}:\\s*((?:.|\\r?\\n[ \\t])*)`, 'im').exec(head)?.[1] ?? '';
    const type = field('content-type') || 'text/plain';
    const boundary = /boundary="?([^";\r\n]+)/i.exec(type)?.[1];
    if (boundary) {
      const inner = body.split(new RegExp(`(?:^|\\r?\\n)--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*(?:\\r?\\n|$)`)).slice(1).flatMap(parts);
      return /alternative/i.test(type) ? inner.filter(Boolean).slice(-1) : inner;
    }
    if (!/^text\/(plain|html)/i.test(type) || /attachment/i.test(field('content-disposition'))) return [];
    const how = field('content-transfer-encoding').toLowerCase();
    const bytes = /base64/.test(how)
      ? atob(body.replace(/[^A-Za-z0-9+/=]/g, ''))
      : /quoted/.test(how) ? body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) : body;
    const text = decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0) & 255));
    return [(/html/i.test(type) ? htmlToText(text) : text).trim()];
  };
  const subject = /^subject:\s*(.*)/im.exec(raw.split(/\r?\n\r?\n/)[0])?.[1] ?? '';
  return [subject.trim(), ...parts(raw)].filter(Boolean).join('\n\n');
}

/** Text in the way it was written: UTF-8, UTF-16, or the older Western one. */
export function decode(bytes: Uint8Array<ArrayBuffer>): string {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : '';
  if (wide) return new TextDecoder(wide).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

type Sort = 'pdf' | 'zip' | 'old' | 'image' | 'rtf' | 'mail' | 'web' | 'drawing' | 'text';
/** What a file is, by its first bytes; its name decides only where these say nothing. */
export async function sortOf(file: File): Promise<Sort> {
  const head = new Uint8Array(await file.slice(0, 1100).arrayBuffer());
  const text = new TextDecoder('latin1').decode(head);
  if (text.includes('%PDF-')) return 'pdf';
  if (text.startsWith('PK\u0003\u0004') || text.startsWith('PK\u0005\u0006')) return 'zip';
  if (text.startsWith('\u00d0\u00cf\u0011\u00e0')) return 'old';
  if (text.startsWith('{\\rtf')) return 'rtf';
  if (/^(\u0089PNG|\u00ff\u00d8\u00ff|GIF8|BM[\s\S]{4}\u0000\u0000|II\*\u0000|MM\u0000\*|RIFF[\s\S]{4}WEBP|[\s\S]{4}ftyp(hei|hev|mif|avi))/.test(text)) return 'image';
  const ext = extOf(file.name);
  if (ext === 'svg' || /<svg[\s>]/i.test(text)) return 'drawing';
  if (ext === 'eml' || ext === 'mht' || ext === 'mhtml' || /^(MIME-Version|From|Return-Path|Received|Delivered-To): /im.test(text.slice(0, 200))) return 'mail';
  if (/^(html?|xhtml)$/.test(ext) || /<(!doctype html|html[\s>])/i.test(text)) return 'web';
  if (isImage(file)) return 'image';
  return 'text';
}

/** Office files and web pages are XML and HTML, which only the page can parse. */
export async function needsPage(file: File): Promise<boolean> {
  const sort = await sortOf(file);
  return sort === 'web' || sort === 'mail' || (sort === 'zip' && !/^xl[st][xm]$/.test(extOf(file.name)));
}

/** Read any supported file. Throws a readable error for unsupported formats. */
export async function extractFile(file: File, onProgress?: Progress, signal?: AbortSignal, own?: Partial<Environment>): Promise<Extracted> {
  const how: How = { onProgress, signal, environment: { ...environment, ...own } };
  onProgress?.(`Opening ${file.name}…`, 0);
  const plain = (text: string): Extracted => ({ text, pages: 0, ocrPages: 0, kind: 'text' });
  const sort = await sortOf(file);
  if (sort === 'pdf') return readPdf(file, onProgress, true, signal);
  if (sort === 'image') {
    const { text, score, byAi } = await ocrImage(file, onProgress).catch((err) => {
      if (/^(heic|heif|avif|tiff?)$/.test(extOf(file.name))) throw new Error('This device cannot open this kind of picture. Save it as JPG or PNG, or take a screenshot of it, and add that.');
      throw err;
    });
    const note = !text ? 'No readable text was found in the image.' : score !== undefined && score < UNSURE ? `${byAi ? 'Read by Google. ' : ''}Hard to read, check the text.` : byAi ? 'Read by Google.' : undefined;
    return { text, pages: 1, ocrPages: 1, kind: 'image', note };
  }
  if (sort === 'zip') return readArchive(file, how);
  if (sort === 'old') return readOld(file, how);
  const ext = extOf(file.name);
  const raw = decode(new Uint8Array(await file.arrayBuffer()));
  if (sort === 'rtf') {
    const { text, pictures } = readRtf(raw);
    return withPictures(plain(text), new Map(pictures.map((p, i) => [`p${i}`, async () => p])), how);
  }
  if (raw.includes('\u0000')) throw new Error(`${file.name} is not a document format Deep Tutor Pro can read. Save it as PDF, and add that.`);
  if (/^(doc|dot|docx|ppt|pps|pptx|xls|xlsx|pdf)$/.test(ext) && !/<|\t|\n/.test(raw) && raw.length < 200) throw new Error('This file is damaged and cannot be read. Open it in the program that made it, save it again, and add that copy.');
  if (sort === 'web') return plain(htmlToText(raw));
  if (sort === 'mail') return plain(mimeToText(new TextDecoder('latin1').decode(await file.arrayBuffer())));
  if (sort === 'drawing') return plain([...raw.matchAll(/<text[\s>][\s\S]*?<\/text>/gi)].map((m) => plainXml(m[0]).replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'));
  return plain(raw.replace(/^\ufeff/, '').trim());
}

/** Read an image file as a data URL (for sending photos to Deep Solve), downscaled. */
export async function imageToDataUrl(file: Blob, maxSide = 1600, quality = 0.85): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('This image could not be opened.'));
      el.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Pick the most relevant passages of a reference for a topic (simple keyword scoring). */
export function relevantExcerpt(text: string, query: string, maxChars = 12_000): string {
  if (text.length <= maxChars) return text;
  const words = [...new Set(query.toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? [])];
  if (!words.length) return text.slice(0, maxChars);
  const chunks = text.split(/\n{2,}/);
  const scored = chunks.map((c, i) => {
    const lower = c.toLowerCase();
    const score = words.reduce((s, w) => s + (lower.split(w).length - 1), 0);
    return { i, c, score };
  });
  const top = scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 60);
  const keep = new Set<number>();
  let size = 0;
  for (const x of top) {
    for (const j of [x.i - 1, x.i, x.i + 1]) {
      if (j < 0 || j >= chunks.length || keep.has(j)) continue;
      if (size + chunks[j].length > maxChars) continue;
      keep.add(j);
      size += chunks[j].length + 2;
    }
    if (size >= maxChars) break;
  }
  if (!keep.size) return text.slice(0, maxChars);
  return [...keep]
    .sort((a, b) => a - b)
    .map((j) => chunks[j])
    .join('\n\n');
}
