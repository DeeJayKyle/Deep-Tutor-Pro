import { extractFile, isImage, needsPage, type Extracted, type Progress } from '../extract';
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
  // Word, PowerPoint and web pages need the page's XML parser.
  if (needsPage(file.name)) return extractFile(file, onProgress, signal);
  const native = nativeOcr();
  const pictures = isImage(file) || /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const expert = pictures && canReadPages() ? aiPages : undefined;
  return runTask(
    'extract',
    { file, baseUrl: document.baseURI, nativeOcr: !!native && pictures, nativeFirst: !!native?.first, expert },
    () => extractFile(file, onProgress, signal),
    { onProgress: (p) => onProgress?.(p.message, p.fraction), ocr: (image, by, said) => (by === 'ai' ? readPage(image, signal, aiPages === 'all' ? undefined : { name: file.name, said }) : native ? native.read(image) : Promise.reject(new Error('Device OCR is not available.'))), signal },
  );
}
