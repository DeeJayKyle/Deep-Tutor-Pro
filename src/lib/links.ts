import { download, named } from './download';
import { parseDriveLink, type DriveLink } from './drive';
import type { Incoming } from './folders';

// Links a tutor pastes to bring documents into the library: files on any
// website, web pages, and what is shared from Google Drive, Dropbox, OneDrive
// and GitHub. Their share links show a page about the file, so they are
// rewritten to the file itself.

export type Link = { kind: 'drive'; url: string; drive: DriveLink } | { kind: 'web'; url: string } | { kind: 'problem'; url: string; problem: string };

/** Every address in what was typed or pasted, once. */
export function findLinks(text: string): string[] {
  const found = text.match(/(?:https?:\/\/|www\.)[^\s<>"]+|\b(?:drive|docs)\.google\.com\/[^\s<>"]+/gi) ?? [];
  return [...new Set(found.map((s) => s.replace(/[),.;\]]+$/, '')).map((s) => (/^https?:/i.test(s) ? s.replace(/^http:/i, 'https:') : `https://${s}`)))];
}

export function readLink(address: string): Link {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return { kind: 'problem', url: address, problem: 'This is not a web address.' };
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const problem = (text: string): Link => ({ kind: 'problem', url: address, problem: text });
  if (host === 'mail.google.com' || host === 'outlook.live.com' || host === 'outlook.office.com')
    return problem('Links to an e-mail open only for the person who received it. In the e-mail, download the attachment and add the file here, or save it to Google Drive, share it, and paste that link.');
  if (host === 'photos.google.com' || host === 'photos.app.goo.gl') return problem('Google Photos does not hand out the pictures behind a link. Download them and add the files.');
  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const drive = parseDriveLink(address);
    return drive ? { kind: 'drive', url: address, drive } : problem('This Google Drive link does not lead to a file or folder. In Drive choose Share › Copy link.');
  }
  if (host === 'dropbox.com') {
    if (/^\/(sh|scl\/fo)\//.test(url.pathname)) return problem('This is a whole Dropbox folder. Share its files one by one, or download the folder and choose “Add a folder”.');
    url.searchParams.set('dl', '1');
  } else if (host === '1drv.ms' || host === 'onedrive.live.com' || host.endsWith('.sharepoint.com')) url.searchParams.set('download', '1');
  else if (host === 'github.com' && /^\/[^/]+\/[^/]+\/blob\//.test(url.pathname)) {
    url.hostname = 'raw.githubusercontent.com';
    url.pathname = url.pathname.replace('/blob/', '/');
  } else if (host === 'arxiv.org' && url.pathname.startsWith('/abs/')) url.pathname = url.pathname.replace('/abs/', '/pdf/');
  return { kind: 'web', url: url.href };
}

const SIGN_IN = /accounts\.google\.com|<title>[^<]*(?:sign in|log ?in|access denied|request access|just a moment)/i;
const isHtml = async (blob: Blob) => /html/.test(blob.type) || /^\s*<(?:!doctype html|html)/i.test(await blob.slice(0, 200).text());
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const meta = (html: string, name: string) => {
  const tag = html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, 'i'))?.[0];
  return tag ? decode(/content=["']([^"']+)["']/i.exec(tag)?.[1] ?? '') : '';
};

/** The document at an address: the file, or the text of a web page. */
export async function fetchLink(url: string, signal?: AbortSignal, follow = true): Promise<File> {
  const blob = await download(url, { signal });
  if (!blob.size) throw new Error('This link led to an empty file.');
  if (!(await isHtml(blob))) return named(blob, url);
  const html = await blob.text();
  if (SIGN_IN.test(html.slice(0, 20_000))) throw new Error('This link leads to a sign-in page, so the document is not public. Share it with “Anyone with the link”, or download it and add the file.');
  // The page of an article names its PDF.
  const pdf = follow ? meta(html, 'citation_pdf_url') : '';
  if (/^https:\/\//.test(pdf)) return fetchLink(pdf, signal, false).catch(() => page());
  return page();

  function page(): File {
    const title = meta(html, 'og:title') || decode(/<title[^>]*>([^<]+)/i.exec(html)?.[1] ?? '').trim();
    return named(new Blob([blob], { type: 'text/html' }), url, title);
  }
}

/** A web link as something the autopilot can read when it is its turn. */
export function fromLink(url: string): Incoming {
  const { hostname, pathname } = new URL(url);
  let last = pathname.split('/').filter(Boolean).pop() ?? '';
  try {
    last = decodeURIComponent(last);
  } catch {
    // Keep it as it is.
  }
  return { name: last || hostname, size: 0, folder: '', url, open: (signal) => fetchLink(url, signal) };
}
