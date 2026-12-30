import type { Release } from '../lib/updates';
import { isNewer } from '../lib/updates';
import { APP_VERSION } from '../lib/version';

// Updates of the Android app without installing anything: the pages of a new
// release are fetched, compared with its checksum and written into the app's own
// folder, and the installed app shows them instead of those it came with. All
// work stays where it is: the address of the pages does not change. A new
// version is only on trial until it has opened the workspace; if it does not,
// the app starts with the version before it, and that release is not tried again.

const READY = 'dtp-update-ready'; // { version, path }: fetched and checked
const TRIAL = 'dtp-update-trial'; // the version that is being started for the first time
const FAILED = 'dtp-update-failed'; // a version that did not start
const FOLDER = 'updates';
const PIECE = 3 * 512 * 1024; // of a multiple of 3 bytes, so that base64 can be joined

const get = (k: string): string => {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
};
const put = (k: string, v: string) => (v ? localStorage.setItem(k, v) : localStorage.removeItem(k));

/** The native part this app was installed with; 0 = from before it could update itself. */
export const shellVersion = (agent = navigator.userAgent): number => Number(/\bDeepTutorPro\/(\d+)/.exec(agent)?.[1] ?? 0);
export const failedVersion = (): string => get(FAILED);
export function readyUpdate(): { version: string; path: string } | null {
  try {
    const r = JSON.parse(get(READY) || 'null') as { version?: unknown; path?: unknown } | null;
    return r && typeof r.version === 'string' && typeof r.path === 'string' && isNewer(r.version, APP_VERSION) && r.version !== failedVersion() ? { version: r.version, path: r.path } : null;
  } catch {
    return null;
  }
}

const native = async () => {
  const [{ Filesystem, Directory }, { Capacitor, WebView }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/core')]);
  return { Filesystem, Directory, Capacitor, WebView };
};
type Native = Awaited<ReturnType<typeof native>>;

export function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** The checksum the release gives for a file; '' when it lists none. */
export const sumOf = (sums: string, name: string): string => sums.split('\n').map((l) => /^([0-9a-f]{64})\s+\*?(\S+)\s*$/i.exec(l)).find((m) => m?.[2] === name)?.[1].toLowerCase() ?? '';

async function bring(n: Native, url: string, path: string): Promise<ArrayBuffer> {
  // Fetched by the device: a page may not read files from GitHub's download server.
  await n.Filesystem.downloadFile({ url, path, directory: n.Directory.Data, recursive: true });
  const { uri } = await n.Filesystem.getUri({ path, directory: n.Directory.Data });
  const res = await fetch(n.Capacitor.convertFileSrc(uri));
  if (!res.ok) throw new Error('The update could not be read after the download.');
  return res.arrayBuffer();
}

/** Delete fetched versions other than the one in use and `keep`. */
async function tidy(n: Native, keep: string): Promise<void> {
  const used = (await n.WebView.getServerBasePath()).path;
  const { files } = await n.Filesystem.readdir({ path: FOLDER, directory: n.Directory.Data }).catch(() => ({ files: [] }));
  for (const f of files) {
    if (f.name === keep || used.endsWith(`/${FOLDER}/${f.name}`)) continue;
    const at = { path: `${FOLDER}/${f.name}`, directory: n.Directory.Data };
    await (f.type === 'directory' ? n.Filesystem.rmdir({ ...at, recursive: true }) : n.Filesystem.deleteFile(at)).catch(() => undefined);
  }
}

/** Fetch and check a release. 'apk' when its native part is newer than the installed one. */
export async function fetchUpdate(release: Release, onProgress: (percent: number) => void = () => undefined): Promise<'ready' | 'apk'> {
  const { web, version } = release;
  if (!web || !shellVersion()) return 'apk';
  put(FAILED, ''); // one that did not start is only fetched again when the tutor asks for it
  if (readyUpdate()?.version === version) return 'ready';
  const n = await native();
  await tidy(n, '');
  const wanted = sumOf(new TextDecoder().decode(await bring(n, web.sums, `${FOLDER}/sums.txt`)), web.name);
  const zipped = await bring(n, web.url, `${FOLDER}/web.zip`);
  const got = [...new Uint8Array(await crypto.subtle.digest('SHA-256', zipped))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (!wanted || got !== wanted) {
    await tidy(n, '');
    throw new Error('The update did not arrive whole (its checksum does not match). It is fetched again later.');
  }
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(zipped);
  const shell = JSON.parse((await zip.file('shell.json')?.async('string')) ?? '{}') as { shell?: number };
  if (!zip.file('index.html') || !Number.isInteger(shell.shell) || shell.shell! > shellVersion()) {
    await tidy(n, '');
    return 'apk';
  }
  const files = Object.values(zip.files).filter((f) => !f.dir);
  const folder = `${FOLDER}/${version}`;
  for (const [i, f] of files.entries()) {
    if (/(^|\/)\.\.(\/|$)|^\/|\\/.test(f.name)) throw new Error('The update holds a file with a name that is not allowed.');
    const bytes = await f.async('uint8array');
    const at = { path: `${folder}/${f.name}`, directory: n.Directory.Data };
    await n.Filesystem.writeFile({ ...at, data: base64(bytes.subarray(0, PIECE)), recursive: true });
    for (let p = PIECE; p < bytes.length; p += PIECE) await n.Filesystem.appendFile({ ...at, data: base64(bytes.subarray(p, p + PIECE)) });
    if ((await n.Filesystem.stat(at)).size !== bytes.length) throw new Error('The update could not be written: the device may be full.');
    onProgress(Math.round((100 * (i + 1)) / files.length));
  }
  const { uri } = await n.Filesystem.getUri({ path: folder, directory: n.Directory.Data });
  put(READY, JSON.stringify({ version, path: decodeURI(uri.replace(/^file:\/\//, '')) }));
  await tidy(n, version);
  return 'ready';
}

/** Start the fetched version. The page is loaded again; false when there is none. */
export async function useUpdate(): Promise<boolean> {
  const next = readyUpdate();
  if (!next || !shellVersion()) return false;
  put(TRIAL, next.version);
  await (await native()).WebView.setServerBasePath({ path: next.path });
  return true;
}

/** Before anything is shown: a version that did not start last time is given up; a fetched one is started. True when the page goes away. */
export async function beforeStart(auto: boolean): Promise<boolean> {
  const trial = get(TRIAL);
  if (trial && trial !== APP_VERSION) {
    // The app is back on the version before it, so the new one never got to say that it works.
    put(FAILED, trial);
    put(TRIAL, '');
    put(READY, '');
  }
  return !trial && auto && !!readyUpdate() && useUpdate().catch(() => false);
}

/** The workspace or its lock screen is open: this version works, so the app starts with it from now on. */
export async function confirmUpdate(): Promise<void> {
  if (get(TRIAL) !== APP_VERSION) return;
  const n = await native();
  await n.WebView.persistServerBasePath();
  put(TRIAL, '');
  put(READY, '');
  await tidy(n, '');
}
