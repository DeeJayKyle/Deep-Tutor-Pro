import { extractFile, needsPage, sortOf, type Extracted, type Progress } from '../extract';
import { runTask } from '../engine/client';
import { canReadPages, readPage } from './ai';
import { nativeOcr } from './native';

/** Which OCR reads photos and scanned pages on this device. */
export const ocrEngineName = (): string => (nativeOcr()?.first ? nativeOcr()!.name : 'PaddleOCR (built in)');

/**
 * Text of any supported document or photo. PDFs and images are read in the
 * engine worker, several documents and pages at a time (see createOcrEngine
 * in ../extract for which OCR reads what). Pages they cannot read with
 * certainty, such as handwriting, are read by AI.
 */
export async function extractTextFromMedia(file: File, onProgress?: Progress, signal?: AbortSignal, aiPages: 'hard' | 'all' = 'hard'): Promise<Extracted> {
  const native = nativeOcr();
  const byAi = (image: Blob, said?: string) => readPage(image, signal, aiPages === 'all' ? undefined : { name: file.name, said });
  // Office files hold pictures as well.
  const pictures = !['text', 'web', 'mail', 'drawing'].includes(await sortOf(file));
  const expert = pictures && canReadPages() ? aiPages : undefined;
  const onPage = () => extractFile(file, onProgress, signal, { nativeOcr: native ? (image) => native.read(image) : undefined, nativeFirst: !!native?.first, expert: expert && { read: byAi, pages: expert } });
  // Word, PowerPoint and web pages need the page's XML parser.
  if (await needsPage(file)) return onPage();
  return runTask(
    'extract',
    { file, baseUrl: document.baseURI, nativeOcr: !!native && pictures, nativeFirst: !!native?.first, expert },
    onPage,
    { onProgress: (p) => onProgress?.(p.message, p.fraction), ocr: (image, by, said) => (by === 'ai' ? byAi(image, said) : native ? native.read(image) : Promise.reject(new Error('Device OCR is not available.'))), signal },
  ).catch((err: Error) => {
    if (err.message === 'NEEDS_PAGE') return onPage(); // named as one kind of file and really another
    throw err;
  });
}
