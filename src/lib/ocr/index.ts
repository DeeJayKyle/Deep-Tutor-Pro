import { extractFile, isImage, needsPage, type Extracted, type Progress } from '../extract';
import { runTask } from '../engine/client';
import { nativeOcr } from './native';

/** Which OCR reads photos and scanned pages on this device. */
export const ocrEngineName = (): string => nativeOcr()?.name ?? 'Tesseract (built in)';

/**
 * Text of any supported document or photo. PDFs and images are read in the
 * engine worker; photos and scanned pages go to the device's own OCR (Android
 * ML Kit, Windows OCR) where there is one, and to Tesseract otherwise.
 */
export async function extractTextFromMedia(file: File, onProgress?: Progress): Promise<Extracted> {
  // Word, PowerPoint and web pages need the page's XML parser.
  if (needsPage(file.name)) return extractFile(file, onProgress);
  const native = nativeOcr();
  return runTask(
    'extract',
    { file, baseUrl: document.baseURI, nativeOcr: !!native && (isImage(file) || /\.pdf$/i.test(file.name) || file.type === 'application/pdf') },
    () => extractFile(file, onProgress),
    { onProgress: (p) => onProgress?.(p.message, p.fraction), ocr: native?.read },
  );
}
