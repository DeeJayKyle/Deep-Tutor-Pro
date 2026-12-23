import type { InferenceSession } from 'onnxruntime-web/wasm';
import { decode, findBoxes, inReadingOrder, type Box, type Line } from './layout';

// PaddleOCR (PP-OCRv6) on ONNX Runtime, inside a worker. Three models share
// each page: one finds the lines, a quick one reads them, and a careful one
// reads again the lines the quick one was not sure of. Everything stays on the
// device.

export interface PageText {
  text: string;
  /** How sure the model is, 0 to 1. */
  score: number;
}

const LINE_HEIGHT = 48;
const KEEP = 0.5;
/** Lines read with less certainty than this get a second reading. */
const SURE = 0.97;

type Canvas = OffscreenCanvas;
const canvasOf = (w: number, h: number) => {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
};

type Norm = [mean: number, spread: number][];
/** What each model was trained with, for blue, green and red (0 to 1). */
const FIND: Norm = [
  [0.485, 0.229],
  [0.456, 0.224],
  [0.406, 0.225],
];
const READ: Norm = Array.from({ length: 3 }, () => [0.5, 0.5]);

function planes(data: Uint8ClampedArray, norm: Norm): Float32Array {
  const n = data.length / 4;
  const out = new Float32Array(n * 3);
  norm.forEach(([mean, spread], c) => {
    for (let i = 0; i < n; i += 1) out[c * n + i] = (data[i * 4 + 2 - c] / 255 - mean) / spread;
  });
  return out;
}

/** Several readers ask for the same large file at once, which can make the browser's cache drop one of them: ask again past the cache. */
async function get(url: string): Promise<Response> {
  const ok = (res: Response) => {
    if (!res.ok) throw new Error(`The page reader could not be loaded (${res.status})`);
    return res;
  };
  return fetch(url)
    .then(ok)
    .then(async (res) => new Response(await res.arrayBuffer()))
    .catch(() => fetch(url, { cache: 'no-store' }).then(ok));
}

/** The careful model sometimes runs words together; then the quick one's text is the better one. */
const sameButSpaces = (a: string, b: string) => a.replace(/\s/g, '') === b.replace(/\s/g, '');

interface Reader {
  session: InferenceSession;
  characters: string[];
}

export class PageReader {
  private careful?: Promise<Reader>;
  private constructor(
    private ort: typeof import('onnxruntime-web/wasm'),
    private base: string,
    private finder: InferenceSession,
    private quick: Reader,
  ) {}

  /** `base`: the folder with the models (see scripts/vendor-assets.mjs). */
  static async open(base: string): Promise<PageReader> {
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.numThreads = 1; // several pages are read side by side instead
    ort.env.logLevel = 'error';
    return new PageReader(ort, base, await PageReader.load(ort, `${base}find.onnx`), await PageReader.reader(ort, base, 'quick'));
  }

  private static async load(ort: typeof import('onnxruntime-web/wasm'), url: string): Promise<InferenceSession> {
    return ort.InferenceSession.create(await (await get(url)).arrayBuffer(), { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableMemPattern: false });
  }

  private static async reader(ort: typeof import('onnxruntime-web/wasm'), base: string, name: 'quick' | 'careful'): Promise<Reader> {
    const [session, list] = await Promise.all([PageReader.load(ort, `${base}${name}.onnx`), get(`${base}${name}.json`).then((r) => r.json() as Promise<{ characters: string[] }>)]);
    return { session, characters: [...list.characters, ' '] };
  }

  private async find(page: Canvas): Promise<Box[]> {
    // Measured on clean, small-print, poor and photographed pages: a larger
    // picture takes longer without finding more, a smaller one reads worse.
    const scale = 1216 / Math.max(page.width, page.height);
    const w = Math.max(32, Math.round((page.width * scale) / 32) * 32);
    const h = Math.max(32, Math.round((page.height * scale) / 32) * 32);
    const { ctx } = canvasOf(w, h);
    ctx.drawImage(page, 0, 0, w, h);
    const out = await this.finder.run({ [this.finder.inputNames[0]]: new this.ort.Tensor('float32', planes(ctx.getImageData(0, 0, w, h).data, FIND), [1, 3, h, w]) });
    const map = out[this.finder.outputNames[0]];
    const [mh, mw] = map.dims.slice(-2);
    const [sx, sy] = [page.width / mw, page.height / mh];
    const boxes = findBoxes(map.data as Float32Array, mw, mh).map((b) => ({ ...b, cx: b.cx * sx, cy: b.cy * sy, w: b.w * sx, h: b.h * sy }));
    map.dispose();
    return boxes;
  }

  private async read(page: Canvas, box: Box, by = this.quick): Promise<Line> {
    const scale = LINE_HEIGHT / box.h;
    const w = Math.min(3200, Math.max(16, Math.ceil(box.w * scale)));
    const { ctx } = canvasOf(w, LINE_HEIGHT);
    ctx.translate(w / 2, LINE_HEIGHT / 2);
    ctx.scale(w / box.w, scale);
    ctx.rotate(-box.angle);
    ctx.translate(-box.cx, -box.cy);
    ctx.drawImage(page, 0, 0);
    const out = await by.session.run({ [by.session.inputNames[0]]: new this.ort.Tensor('float32', planes(ctx.getImageData(0, 0, w, LINE_HEIGHT).data, READ), [1, 3, LINE_HEIGHT, w]) });
    const odds = out[by.session.outputNames[0]];
    const line = { ...box, ...decode(odds.data as Float32Array, odds.dims[1], odds.dims[2], by.characters) };
    odds.dispose();
    return line;
  }

  private async readAgain(page: Canvas, box: Box): Promise<Line> {
    this.careful ??= PageReader.reader(this.ort, this.base, 'careful');
    try {
      return await this.read(page, box, await this.careful);
    } catch (err) {
      this.careful = undefined;
      throw err;
    }
  }

  /** How sure the model is of a few of the longest lines: tells whether the page is the right way up. */
  private async sample(page: Canvas, boxes: Box[]): Promise<number> {
    let sum = 0;
    const some = [...boxes].sort((a, b) => b.w / b.h - a.w / a.h).slice(0, 3);
    for (const b of some) sum += (await this.read(page, b)).score;
    return some.length ? sum / some.length : 0;
  }

  /** Text of a photo or page image, turned the right way up first when it is sideways or upside down. */
  async page(image: ImageBitmap): Promise<PageText> {
    const turned = (quarter: number) => {
      const { canvas, ctx } = quarter % 2 ? canvasOf(image.height, image.width) : canvasOf(image.width, image.height);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((quarter * Math.PI) / 2);
      ctx.drawImage(image, -image.width / 2, -image.height / 2);
      return canvas;
    };
    let page = turned(0);
    let boxes = await this.find(page);
    const sideways = boxes.filter((b) => b.h > b.w * 1.5).length > boxes.length / 2;
    let sure = await this.sample(page, boxes);
    if (boxes.length && (sideways || sure < 0.7))
      for (const quarter of sideways ? [1, 3] : [2]) {
        const other = turned(quarter);
        const found = await this.find(other);
        const score = await this.sample(other, found);
        if (score > sure + 0.1) [page, boxes, sure] = [other, found, score];
      }
    const lines: Line[] = [];
    let careful = true;
    for (const box of boxes) {
      let line = await this.read(page, box);
      if (line.score < SURE && careful) {
        const again = await this.readAgain(page, box).catch(() => null);
        if (!again) careful = false; // the next page tries again
        else if (again.text && again.score > line.score - 0.05 && !sameButSpaces(line.text, again.text)) line = again;
      }
      if (line.text && line.score >= KEEP) lines.push(line);
    }
    const letters = lines.reduce((n, l) => n + l.text.length, 0);
    return { text: inReadingOrder(lines), score: letters ? lines.reduce((n, l) => n + l.score * l.text.length, 0) / letters : 0 };
  }
}
