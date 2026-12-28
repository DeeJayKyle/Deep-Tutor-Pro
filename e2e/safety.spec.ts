import { expect, test } from '@playwright/test';
import { seed } from './seed';

test.beforeEach(async ({ page }) => seed(page));

test('restoring a backup can be cancelled, combined and undone', async ({ page }) => {
  await page.goto('/#/settings?tab=data');
  const download = page.waitForEvent('download');
  await page.getByLabel('Password (optional)').fill('correct horse');
  await page.getByRole('button', { name: 'Save backup' }).click();
  const file = (await (await download).path())!;
  await page.goto('/#/students');
  await expect(page.getByRole('link', { name: 'Marks', exact: true })).toHaveCount(3);
  await page.goto('/#/settings?tab=data');
  const pick = async () => {
    await page.locator('input[type=file][accept*=json]').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: (await import('node:fs')).readFileSync(file) });
    await page.getByRole('dialog').getByLabel('Password').fill('correct horse');
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'How should the backup be restored?' })).toBeVisible();
  };
  await pick();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Undo the restore')).toHaveCount(0); // Escape changed nothing
  await pick();
  await page.getByRole('button', { name: 'Replace everything' }).click();
  await expect(page.getByText('Backup restored')).toBeVisible();
  await page.getByRole('button', { name: 'Undo the restore' }).click();
  await page.getByRole('button', { name: 'Go back', exact: true }).click();
  await expect(page.getByText('Everything is as it was before the restore')).toBeVisible();
  await page.goto('/#/students');
  await expect(page.getByRole('link', { name: 'Marks', exact: true })).toHaveCount(3);
});

const readableIn = (page: import('@playwright/test').Page) =>
  page.evaluate(async () => {
    const texts: string[] = [];
    const walk = async (dir: FileSystemDirectoryHandle) => {
      for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle);
        else texts.push(new TextDecoder('latin1').decode(await (await (h as FileSystemFileHandle).getFile()).arrayBuffer()));
      }
    };
    await walk(await navigator.storage.getDirectory());
    const all = texts.join('');
    return { size: all.length, name: all.includes('Achieng') };
  });

test('with a PIN, students are not readable in the storage, and come back after unlocking', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/#/settings?tab=accounts');
  await expect(page.getByLabel('New PIN')).toBeVisible();
  await page.waitForTimeout(800);
  expect((await readableIn(page)).name).toBe(true); // the search itself works
  await page.getByLabel('New PIN').fill('4829');
  await page.getByLabel('Repeat the PIN').fill('4829');
  await page.getByRole('button', { name: 'Set PIN' }).click();
  await expect(page.getByText(/only this code opens the account/)).toBeVisible();
  await page.waitForTimeout(1500);
  const readable = await readableIn(page);
  expect(readable.size).toBeGreaterThan(1000);
  expect(readable.name).toBe(false);
  await page.reload();
  await page.getByLabel('PIN', { exact: true }).fill('4829');
  await page.keyboard.press('Enter');
  await page.goto('/#/students');
  await page.getByLabel('Find a student').fill('Achieng');
  await expect(page.getByText(/Grace Achieng/).first()).toBeVisible();
});
