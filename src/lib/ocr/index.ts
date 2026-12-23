import { extractFile, isImage, needsPage, type Extracted, type Progress } from '../extract';
import { runTask } from '../engine/client';
import { nativeOcr } from './native';

/** Which OCR reads photos and scanned pages on this device. */
export const ocrEngineName = (): string => (nativeOcr()?.first ? nativeOcr()!.name : 'PaddleOCR (built in)');

/**
 * Text of any supported document or photo. PDFs and images are read in the
 * engine worker, several documents and pages at a time (see createOcrEngine
 * in ../extract for which OCR reads what).
 */
export async function extractTextFromMedia(file: File, onProgress?: Progress, signal?: AbortSignal): Promise<Extracted> {
  // Word, PowerPoint and web pages need the page's XML parser.
  if (needsPage(file.name)) return extractFile(file, onProgress, signal);
  const native = nativeOcr();
  return runTask(
    'extract',
    { file, baseUrl: document.baseURI, nativeOcr: !!native && (isImage(file) || /\.pdf$/i.test(file.name) || file.type === 'application/pdf'), nativeFirst: !!native?.first },
    () => extractFile(file, onProgress, signal),
    { onProgress: (p) => onProgress?.(p.message, p.fraction), ocr: native?.read, signal },
  );
}
