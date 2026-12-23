import { describe, expect, it, vi } from 'vitest';
import { eachOf } from '../src/lib/extract';
import { decode, findBoxes, inReadingOrder, smallestBox, tidy, type Line } from '../src/lib/ocr/layout';
import { poolSize, ReaderPool, ReaderUnusable, type PageReply } from '../src/lib/ocr/pool';

const line = (text: string, x: number, y: number, w: number, h = 20, angle = 0): Line => ({ text, score: 0.99, cx: x + w / 2, cy: y, w, h, angle });

describe('page layout', () => {
  it('finds a slanted line of text and grows it to its full size', () => {
    const [w, h] = [200, 100];
    const map = new Float32Array(w * h);
    const slant = 0.1;
    for (let y = 0; y < h; y += 1)
      for (let x = 0; x < w; x += 1) {
        const [dx, dy] = [x - 100, y - 50];
        if (Math.abs(dx * Math.cos(slant) + dy * Math.sin(slant)) < 60 && Math.abs(dy * Math.cos(slant) - dx * Math.sin(slant)) < 5) map[y * w + x] = 0.9;
      }
    map[5] = 0.9; // a speck
    const boxes = findBoxes(map, w, h);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].angle).toBeCloseTo(slant, 1);
    expect(boxes[0].cx).toBeCloseTo(100.5, 1); // pixel 100 reaches from 100 to 101
    expect(boxes[0].w).toBeGreaterThan(125);
    expect(boxes[0].h).toBeGreaterThan(18);
  });

  it('takes the long side of an upright box as its height, so sideways pages are noticed', () => {
    expect(smallestBox([[0, 0], [10, 0], [10, 100], [0, 100]])).toMatchObject({ w: 10, h: 100 });
  });

  it('reads rows from left to right, with a blank line between paragraphs', () => {
    expect(inReadingOrder([line('45', 400, 101, 30), line('CP 112 Pharmacology', 50, 100, 220), line('Hours', 400, 71, 60), line('Unit', 50, 70, 60), line('Next part', 50, 180, 120), line('Next line', 50, 210, 120)])).toBe('Unit   Hours\nCP 112 Pharmacology   45\n\nNext part\nNext line');
  });

  it('reads two columns of running text one after the other, but a table row by row', () => {
    const page = Array.from({ length: 6 }, (_, i) => [line(`left ${i}`, 50, 100 + i * 30, 300), line(`right ${i}`, 400, 100 + i * 30, 300)]).flat();
    const text = inReadingOrder([line('Title over both columns', 50, 60, 650), ...page]);
    expect(text.indexOf('left 5')).toBeLessThan(text.indexOf('right 0'));
    expect(text.startsWith('Title')).toBe(true);
    const table = Array.from({ length: 6 }, (_, i) => [line(`Drug ${i}`, 50, 100 + i * 30, 300), line(`${i} mg`, 400, 100 + i * 30, 50)]).flat();
    expect(inReadingOrder(table)).toContain('Drug 3   3 mg');
  });

  it('keeps the rows of a slanted page together', () => {
    const a = 0.03;
    const at = (text: string, x: number, y: number) => ({ ...line(text, 0, 0, 200), cx: x * Math.cos(a) - y * Math.sin(a), cy: x * Math.sin(a) + y * Math.cos(a), angle: a });
    expect(inReadingOrder([at('right', 900, 100), at('left', 150, 100), at('below', 150, 130)])).toBe('left   right\nbelow');
  });

  it('merges repeats, drops blanks, and keeps units readable', () => {
    const odds = (path: number[]) => Float32Array.from(path.flatMap((k) => [0, 1, 2].map((c) => (c === k ? 0.9 : 0.05))));
    expect(decode(odds([1, 1, 0, 1, 2, 2]), 6, 3, ['a', 'b'])).toEqual({ text: 'aab', score: expect.closeTo(0.9) });
    expect(tidy('2℃ to 8°℃, 5 μg, hoμrs, ha|f')).toBe('2°C to 8°C, 5 μg, hours, half');
  });
});

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: PageReply }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  terminate = vi.fn();
  posted: unknown[] = [];
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: unknown) {
    this.posted.push(m);
  }
  answer(reply: PageReply) {
    this.onmessage!({ data: reply });
  }
}
const image = () => ({ close: vi.fn() }) as unknown as ImageBitmap;

describe('page readers', () => {
  it('leaves a core for the app and respects small memories', () => {
    expect([poolSize(1, 8), poolSize(4, 8), poolSize(16, 8), poolSize(8, 4), poolSize(8, 2)]).toEqual([1, 3, 8, 3, 1]);
  });

  it('reads several pages at once, reuses the readers, and replaces one that fails', async () => {
    FakeWorker.all = [];
    const pool = new ReaderPool(2, () => new FakeWorker() as unknown as Worker);
    const pages = [1, 2, 3].map(() => pool.read('base/', image()));
    expect(FakeWorker.all).toHaveLength(2);
    const [a, b] = FakeWorker.all;
    a.answer({ ok: true, page: { text: 'one', score: 1 } });
    expect(a.posted).toHaveLength(2);
    b.answer({ ok: false, error: 'bad page', unusable: false });
    a.answer({ ok: true, page: { text: 'three', score: 1 } });
    expect(await Promise.allSettled(pages)).toMatchObject([{ value: { text: 'one' } }, { reason: { message: 'bad page' } }, { value: { text: 'three' } }]);
    expect(b.terminate).toHaveBeenCalled();
    const next = pool.read('base/', image());
    expect(FakeWorker.all).toHaveLength(2);
    a.onerror!({ message: 'no memory' });
    await expect(next).rejects.toBeInstanceOf(ReaderUnusable);
  });

  it('works through a list a few at a time', async () => {
    let now = 0;
    let most = 0;
    const seen: number[] = [];
    await eachOf([0, 1, 2, 3, 4], 2, async (n) => {
      most = Math.max(most, ++now);
      await Promise.resolve();
      seen.push(n);
      now -= 1;
    });
    expect([seen.length, most]).toEqual([5, 2]);
  });
});
