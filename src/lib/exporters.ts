// Document export: files are built by the engine worker (or here, where workers
// are not available), then saved with the device's own dialog.

import { exportDocx, exportPdf, exportPptx, exportXlsx, fileName, isNativeApp, MIME, type DocMeta, type SheetDef } from './exportFormats';
import type { Picture } from './model';
import { picturesFor } from './pictures';
import { runTask } from './engine/client';

export * from './exportFormats';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export interface SaveResult {
  saved: boolean;
  method: string;
  name: string;
}

/** Android app: write to Documents/Deep Tutor Pro, then offer to open or share. */
async function saveNative(blob: Blob, filename: string): Promise<SaveResult> {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const { Share } = await import('@capacitor/share');
  const data = await blobToBase64(blob);
  let uri: string;
  let where = 'Documents › Deep Tutor Pro';
  try {
    uri = (await Filesystem.writeFile({ path: `Deep Tutor Pro/${filename}`, data, directory: Directory.Documents, recursive: true })).uri;
  } catch {
    // Some devices refuse shared storage; keep a private copy and share it.
    uri = (await Filesystem.writeFile({ path: filename, data, directory: Directory.Cache })).uri;
    where = 'the share sheet';
  }
  try {
    await Share.share({ title: filename, url: uri, dialogTitle: 'Open or send the file' });
  } catch {
    // Closing the share sheet is fine — the file is already saved.
  }
  return { saved: true, method: where, name: filename };
}

type SavePicker = (opts: unknown) => Promise<{ name: string; createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }> }>;

export async function saveBlob(blob: Blob, filename: string): Promise<SaveResult> {
  if (!blob || !blob.size) throw new Error('The generated file is empty, so nothing was saved.');
  if (isNativeApp()) return saveNative(blob, filename);
  const ext = filename.split('.').pop() ?? '';
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (typeof picker === 'function' && window.isSecureContext && !navigator.webdriver) {
    try {
      const handle = await picker({
        suggestedName: filename,
        types: [{ description: ext.toUpperCase(), accept: { [MIME[ext] || blob.type || 'application/octet-stream']: [`.${ext}`] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { saved: true, method: 'the chosen folder', name: handle.name };
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return { saved: false, method: 'cancelled', name: filename };
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { saved: true, method: 'Downloads', name: filename };
}

export type DocFormat = 'docx' | 'pptx' | 'pdf' | 'md';

/** Build a file off the main thread. */
export function buildDocument(format: 'docx' | 'pptx' | 'pdf', markdown: string, given: DocMeta = {}): Promise<Blob> {
  const meta = { ...given, pictures: given.pictures ?? picturesFor(picturesOf(), markdown) };
  return runTask('export', { job: { format, markdown, meta } }, () => ({ docx: exportDocx, pptx: exportPptx, pdf: exportPdf })[format](markdown, meta));
}

export function buildXlsx(sheets: SheetDef[], meta: DocMeta = {}): Promise<Blob> {
  return runTask('export', { job: { format: 'xlsx', sheets, meta } }, () => exportXlsx(sheets, meta));
}

/** The text with the pictures it shows, wherever it is exported from. */
let picturesOf: () => Picture[] = () => [];
export const setPictures = (fn: () => Picture[]) => void (picturesOf = fn);

/** A Markdown file holds its pictures itself. */
const withData = (markdown: string) => {
  const all = picturesFor(picturesOf(), markdown);
  return all.length ? markdown.replace(/\]\(pic:([\w-]+)(?:\?w=\d+)?\)/g, (whole, id) => (all.some((p) => p.id === id) ? `](${all.find((p) => p.id === id)!.data})` : whole)) : markdown;
};

export async function exportDocument(format: DocFormat, markdown: string, meta: DocMeta = {}): Promise<SaveResult> {
  const blob = format === 'md' ? new Blob([withData(markdown)], { type: MIME.md }) : await buildDocument(format, markdown, meta);
  return saveBlob(blob, fileName(meta.title, format));
}
