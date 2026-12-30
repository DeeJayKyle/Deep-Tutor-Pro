import type { Photo } from '../src/lib/sheetPhoto';
export { photo, type Photo } from '../src/lib/sheetPhoto';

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
