import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { saveBackup, readFolder, writeFolder } = createRequire(import.meta.url)('../packaging/windows/backup.cjs') as { saveBackup: (f: string, n: string, t: string) => Promise<string>; readFolder: (f: string) => Promise<string>; writeFolder: (f: string, d: string) => Promise<void> };
const name = (account: string, day: number) => `deep-tutor-pro-auto-${account}-2026-12-${String(day).padStart(2, '0')}.json`;

describe('automatic backups on Windows', () => {
  it('keeps the last 14 of each account and nothing else is touched', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'dtp-'));
    await writeFile(path.join(dir, 'thesis.json'), 'mine');
    await saveBackup(dir, name('b', 1), 'other');
    for (let d = 1; d <= 16; d += 1) await saveBackup(dir, name('a', d), `day ${d}`);
    const files = await readdir(dir);
    expect(files.filter((f) => f.includes('-a-'))).toHaveLength(14);
    expect(files).toContain('thesis.json');
    expect(files).toContain(name('b', 1));
    expect(files).not.toContain(name('a', 2));
    expect(await readFile(path.join(dir, name('a', 16)), 'utf8')).toBe('day 16');
  });
  it('writes only backups, only into the folder', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'dtp-'));
    for (const bad of ['../evil.json', 'x.exe', `../${name('a', 1)}`, '']) await expect(saveBackup(dir, bad, 'x')).rejects.toThrow('Not a backup');
    await expect(saveBackup(path.join(dir, 'gone'), name('a', 1), 'x')).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });
  it('remembers the folder', async () => {
    const file = path.join(await mkdtemp(path.join(tmpdir(), 'dtp-')), 'f.json');
    expect(await readFolder(file)).toBe('');
    await writeFolder(file, 'D:\\Backups');
    expect(await readFolder(file)).toBe('D:\\Backups');
  });
});
