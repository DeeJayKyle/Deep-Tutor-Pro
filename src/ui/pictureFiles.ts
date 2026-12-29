import type { Picture } from '../lib/model';
import { isPictureData } from '../lib/pictures';
import { now, uid } from '../lib/workspace';
import { upsert } from '../state/store';

// Pictures out of files: a photo as it is, a page of a PDF, or the pictures
// inside a Word, PowerPoint or Excel file. Everything happens on the device.

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface PictureSource {
  name: string;
  /** "Page" or "Picture", for the numbers beside it. */
  unit: 'Page' | 'Picture';
  count: number;
  open: (index: number) => Promise<HTMLCanvasElement>;
  close: () => void;
}
export const PICTURE_FILES = 'image/*,.pdf,.docx,.pptx,.xlsx,.odt,.odp,.epub';
const SIDE = 2400;

function canvasOf(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  draw(c);
  return canvas;
}
async function drawn(blob: Blob): Promise<HTMLCanvasElement> {
  const image = await createImageBitmap(blob).catch(() => {
    throw new Error('This picture could not be opened. Save it as JPG or PNG and add that file.');
  });
  const scale = Math.min(1, SIDE / Math.max(image.width, image.height));
  const canvas = canvasOf(image.width * scale, image.height * scale, (c) => c.drawImage(image, 0, 0, image.width * scale, image.height * scale));
  image.close();
  return canvas;
}

export async function openPictures(file: File): Promise<PictureSource> {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const starts = (s: string) => [...s].every((c, i) => head[i] === c.charCodeAt(0));
  if (starts('%PDF')) {
    const { openPdf } = await import('../lib/extract');
    const doc = await openPdf(file);
    return {
      name: file.name,
      unit: 'Page',
      count: doc.numPages,
      open: async (i) => {
        const page = await doc.getPage(i + 1);
        const { width, height } = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(4, SIDE / Math.max(width, height)) });
        const canvas = canvasOf(viewport.width, viewport.height, () => undefined);
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport, canvas }).promise;
        page.cleanup();
        return canvas;
      },
      close: () => void doc.loadingTask.destroy(),
    };
  }
  if (starts('PK')) {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await file.arrayBuffer()).catch(() => {
      throw new Error('This file is damaged and cannot be read.');
    });
    const found: Blob[] = [];
    for (const entry of Object.values(zip.files)) {
      if (entry.dir || !/\.(png|jpe?g|jfif|gif|bmp|webp)$/i.test(entry.name)) continue;
      const blob = await entry.async('blob');
      if (blob.size > 2500) found.push(blob); // smaller ones are bullets and lines
    }
    if (!found.length) throw new Error('There are no pictures in this file. Drawings made in Word or PowerPoint can be used from a PDF of it.');
    return { name: file.name, unit: 'Picture', count: found.length, open: (i) => drawn(found[i]), close: () => undefined };
  }
  const canvas = await drawn(file);
  return { name: file.name, unit: 'Picture', count: 1, open: async () => canvas, close: () => undefined };
}

/** The chosen part, small enough to be kept with the notes. */
export function pictureFrom(source: HTMLCanvasElement, part: Rect | null, name: string): Picture {
  const r = part ?? { x: 0, y: 0, width: source.width, height: source.height };
  for (let side = 1500; side >= 300; side = Math.round(side * 0.75)) {
    const scale = Math.min(1, side / Math.max(r.width, r.height));
    const canvas = canvasOf(r.width * scale, r.height * scale, (c) => c.drawImage(source, r.x, r.y, r.width, r.height, 0, 0, r.width * scale, r.height * scale));
    // Drawings stay sharp as PNG; photos are much smaller as JPEG.
    const png = canvas.toDataURL('image/png');
    const data = png.length < 260_000 ? png : canvas.toDataURL('image/jpeg', 0.86);
    if (data.length < 900_000 && isPictureData(data)) return { id: uid('pi-'), name: name.slice(0, 200), data, width: canvas.width, height: canvas.height, createdAt: now() };
  }
  throw new Error('This picture could not be made small enough.');
}

/** A picture that was pasted or dropped into a text. */
export async function keepPicture(file: File): Promise<Picture> {
  const picture = pictureFrom(await drawn(file), null, file.name);
  upsert('pictures', picture);
  return picture;
}
