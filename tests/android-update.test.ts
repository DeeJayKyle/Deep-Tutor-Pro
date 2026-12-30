import { beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { webcrypto } from 'node:crypto';

const disk = new Map<string, Uint8Array>();
const server = { path: '', saved: '' };
let remote: Record<string, Uint8Array> = {};
const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'));
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Filesystem: {
    downloadFile: async ({ url, path }: { url: string; path: string }) => {
      if (!remote[url]) throw new Error('offline');
      disk.set(path, remote[url]);
    },
    getUri: async ({ path }: { path: string }) => ({ uri: `file:///data/app/files/${path}` }),
    readdir: async () => ({ files: [...new Set([...disk.keys()].map((k) => k.split('/')[1]))].map((name) => ({ name, type: disk.has(`updates/${name}`) ? 'file' : 'directory' })) }),
    rmdir: async ({ path }: { path: string }) => { for (const k of [...disk.keys()]) if (k.startsWith(`${path}/`)) disk.delete(k); },
    deleteFile: async ({ path }: { path: string }) => void disk.delete(path),
    writeFile: async ({ path, data }: { path: string; data: string }) => void disk.set(path, bytes(data)),
    appendFile: async ({ path, data }: { path: string; data: string }) => void disk.set(path, new Uint8Array(Buffer.concat([disk.get(path)!, bytes(data)]))),
    stat: async ({ path }: { path: string }) => ({ size: disk.get(path)!.length }),
  },
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { convertFileSrc: (u: string) => u, isNativePlatform: () => true },
  WebView: {
    getServerBasePath: async () => ({ path: server.path }),
    setServerBasePath: async ({ path }: { path: string }) => void (server.path = path),
    persistServerBasePath: async () => void (server.saved = server.path),
  },
}));
const start = async (version: string) => {
  vi.resetModules();
  vi.doMock('../src/lib/version', () => ({ APP_VERSION: version }));
  return import('../src/state/androidUpdate');
};
const BIG = new Uint8Array(4_000_000).map((_, i) => (i * 7) & 255);
async function release(version: string, shell: number | null = 1, sum?: string) {
  const zip = new JSZip().file('index.html', `<p>${version}</p>`).file('assets/big.wasm', BIG);
  if (shell !== null) zip.file('shell.json', JSON.stringify({ shell }));
  const data = await zip.generateAsync({ type: 'uint8array' });
  const hash = Buffer.from(await webcrypto.subtle.digest('SHA-256', data)).toString('hex');
  const name = `deep-tutor-pro-web-${version}.zip`;
  remote = { zip: data, sums: new TextEncoder().encode(`${'0'.repeat(64)}  other.exe\n${sum ?? hash}  ${name}\n`) };
  return { version, page: '', web: { url: 'zip', name, size: data.length, sums: 'sums' } };
}

beforeEach(() => {
  disk.clear();
  localStorage.clear();
  Object.assign(server, { path: '', saved: '' });
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Android) DeepTutorPro/1' });
  vi.stubGlobal('fetch', async (u: string) => new Response(disk.get(u.replace('file:///data/app/files/', '')) as BodyInit));
});

describe('updating the Android app without installing', () => {
  it('fetches, checks, tries and then keeps a new version', async () => {
    const old = await start('3.8.0');
    const seen: number[] = [];
    expect(await old.fetchUpdate(await release('3.9.0'), (p) => seen.push(p))).toBe('ready');
    expect(seen.at(-1)).toBe(100);
    expect(Buffer.compare(Buffer.from(disk.get('updates/3.9.0/assets/big.wasm')!), Buffer.from(BIG))).toBe(0);
    expect([...disk.keys()].every((k) => k.startsWith('updates/3.9.0/'))).toBe(true); // the zip is gone
    expect(server.path).toBe('');
    expect(await old.beforeStart(false)).toBe(false); // switched off: nothing happens by itself
    expect(await old.beforeStart(true)).toBe(true);
    expect(server).toEqual({ path: '/data/app/files/updates/3.9.0', saved: '' });
    const fresh = await start('3.9.0');
    expect(await fresh.beforeStart(true)).toBe(false);
    expect(server.saved).toBe(''); // only after the work was opened
    await fresh.confirmUpdate();
    expect(server.saved).toBe('/data/app/files/updates/3.9.0');
    expect(disk.has('updates/3.9.0/index.html')).toBe(true);
    expect(fresh.readyUpdate()).toBeNull();
  });
  it('goes back to the version before when the new one does not start, and does not try it again', async () => {
    const old = await start('3.8.0');
    await old.fetchUpdate(await release('3.9.0'));
    await old.useUpdate();
    server.path = ''; // the app was closed and starts with what it had saved
    const again = await start('3.8.0');
    expect(await again.beforeStart(true)).toBe(false);
    expect(again.failedVersion()).toBe('3.9.0');
    expect(await again.beforeStart(true)).toBe(false);
    expect(server.path).toBe('');
    // Unless the tutor asks for it.
    await again.fetchUpdate(await release('3.9.0'));
    expect(again.readyUpdate()?.version).toBe('3.9.0');
  });
  it('uses nothing that arrived damaged or without a checksum', async () => {
    const a = await start('3.8.0');
    await expect(a.fetchUpdate(await release('3.9.0', 1, 'f'.repeat(64)))).rejects.toThrow('checksum');
    await expect(a.fetchUpdate(await release('3.9.0', 1, 'none'))).rejects.toThrow('checksum');
    expect(disk.size).toBe(0);
    expect(a.readyUpdate()).toBeNull();
  });
  it('asks for an installation when the native part has to be newer', async () => {
    const a = await start('3.8.0');
    expect(await a.fetchUpdate(await release('4.0.0', 2))).toBe('apk');
    expect(await a.fetchUpdate(await release('4.0.0', null))).toBe('apk');
    expect(disk.size).toBe(0);
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Android)' });
    expect(await a.fetchUpdate(await release('3.9.0'))).toBe('apk');
  });
});
