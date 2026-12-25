import { isNativeApp } from './exportFormats';
import { ApiError, isOnline, send } from './net';

// Fetching a document from the web. A web page may only read what the other
// site allows it to; the Windows and Android apps are not held to that, so
// there the app's own shell takes over when the page is refused.

const MAX = 120 * 1024 * 1024;

interface Shell {
  /** Windows: packaging/windows/preload.cjs */
  download?: (url: string) => Promise<{ status: number; type: string; data: ArrayBuffer; disposition?: string }>;
}
const desktop = (): Shell['download'] => (globalThis as { dtpDesktop?: Shell }).dtpDesktop?.download;

export const canFetchAnything = (): boolean => !!desktop() || isNativeApp();

/** The name a site gives a file: Content-Disposition, in both of its spellings. */
export function sentName(disposition: string | null | undefined): string {
  if (!disposition) return '';
  const star = /filename\*\s*=\s*(?:UTF-8|ISO-8859-1)?''([^;]+)/i.exec(disposition)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim());
    } catch {
      // Badly written: the plain name may still be there.
    }
  }
  return (/filename\s*=\s*"([^"]+)"/i.exec(disposition) ?? /filename\s*=\s*([^;]+)/i.exec(disposition))?.[1]?.trim() ?? '';
}
const withName = (parts: BlobPart[], type: string, disposition?: string | null): Blob => {
  const name = sentName(disposition);
  return name ? new File(parts, name, { type }) : new Blob(parts, { type });
};

async function byShell(url: string): Promise<Blob> {
  const get = desktop();
  if (get) {
    const res = await get(url);
    if (res.status >= 400) throw new ApiError(`The site answered with an error (${res.status}).`, res.status);
    return withName([res.data], res.type, res.disposition);
  }
  const { CapacitorHttp } = await import('@capacitor/core');
  const res = await CapacitorHttp.get({ url, responseType: 'blob', connectTimeout: 20_000, readTimeout: 120_000 });
  if (res.status >= 400) throw new ApiError(`The site answered with an error (${res.status}).`, res.status);
  const header = (name: string) => Object.entries(res.headers).find(([k]) => k.toLowerCase() === name)?.[1] ?? '';
  const bytes = Uint8Array.from(atob(String(res.data)), (c) => c.charCodeAt(0));
  return withName([bytes], header('content-type'), header('content-disposition'));
}

export interface DownloadOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** The document at an address, read to the end. */
export async function download(url: string, { headers, signal, onProgress }: DownloadOptions = {}): Promise<Blob> {
  if (!/^https:\/\//i.test(url)) throw new Error('Only secure web addresses (https://) can be opened.');
  if (!isOnline()) throw new ApiError('You are offline. This needs an internet connection; everything else keeps working.', 0, undefined, 'offline');
  let res: Response;
  try {
    res = await fetch(url, { headers, signal, credentials: 'omit' });
  } catch (err) {
    signal?.throwIfAborted();
    if (!headers && canFetchAnything()) return byShell(url);
    throw new ApiError('This site does not let the web version fetch its files. Download the file yourself and drop it here, or use the Windows or Android app.', 0, err, undefined);
  }
  if (!res.ok) throw new ApiError(`The site answered with an error (${res.status}).`, res.status, await res.text().catch(() => ''));
  const total = Number(res.headers.get('content-length')) || 0;
  if (total > MAX) throw new Error('This file is too large to fetch (over 120 MB).');
  const type = res.headers.get('content-type') ?? '';
  if (!res.body) return res.blob();
  const parts: BlobPart[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    parts.push(part.value);
    size += part.value.byteLength;
    if (size > MAX) {
      await reader.cancel();
      throw new Error('This file is too large to fetch (over 120 MB).');
    }
    if (total) onProgress?.(size / total);
  }
  return withName(parts, type, res.headers.get('content-disposition'));
}

/** Data from an open index. */
export async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  let json: unknown;
  try {
    const res = await send(url, { timeout: 30_000, signal });
    if (!res.ok) throw new ApiError(`${new URL(url).host} answered with an error (${res.status}).`, res.status);
    json = res.json;
  } catch (err) {
    if (!(err instanceof ApiError && err.reason === 'unreachable') || !canFetchAnything()) throw err;
    json = JSON.parse(await (await byShell(url)).text());
  }
  if (json === null) throw new Error(`${new URL(url).host} sent something that is not data.`);
  return json as T;
}

const EXTENSION: [RegExp, string][] = [[/pdf/, 'pdf'], [/wordprocessingml/, 'docx'], [/presentationml/, 'pptx'], [/spreadsheetml/, 'xlsx'], [/html/, 'html'], [/plain/, 'txt'], [/markdown/, 'md'], [/csv/, 'csv'], [/jpe?g/, 'jpg'], [/png/, 'png']];

/** A file with a name that says what it is. */
export function named(blob: Blob, url: string, title = ''): File {
  let name = title || (blob instanceof File ? blob.name : '');
  try {
    name ||= decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
  } catch {
    // Not an address that can be decoded: the title or a plain name has to do.
  }
  name = name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'Document';
  const ext = EXTENSION.find(([re]) => re.test(blob.type))?.[1];
  if (!/\.(pdf|docx|pptx|xlsx|od[tps]|txt|md|csv|html?|rtf|png|jpe?g|webp)$/i.test(name) && ext) name += `.${ext}`;
  return new File([blob], name, { type: blob.type });
}
