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
  await page.getByLabel('Repeat it').fill('4829');
  await page.getByRole('button', { name: 'Protect this account' }).click();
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

test('deleted things come back from the recycle bin', async ({ page }) => {
  await page.goto('/#/units/u1');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete unit' }).click();
  await expect(page.getByText(/lecture notes.*marks go with it/)).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.goto('/#/units/u1');
  await expect(page.getByText('This unit was deleted')).toBeVisible();
  await page.goto('/#/bin');
  await page.getByRole('button', { name: 'Put back' }).click();
  await expect(page.getByText('Nothing was deleted lately')).toBeVisible();
  await page.goto('/#/units/u1?tab=notes');
  await expect(page.getByRole('link', { name: 'Open', exact: true }).first()).toBeVisible();
});

test('a class list shows what it would do first, and can be undone', async ({ page }) => {
  await page.goto('/#/students/class/c2');
  await expect(page.getByRole('button', { name: 'Import list (Excel/CSV)' })).toBeVisible();
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'list.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Reg No,Name,Date of birth,Status\nDIP/PHA/2026/001,Amina Nakato,3/4/2004,Active\nNEW/1,OPIO JANE,5/6/2005,On hold\nNEW/1,OTHER PERSON,,Active\n'),
  });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Moves here from Diploma in Pharmacy — Year 1')).toBeVisible();
  await expect(dialog.getByText('This registration number is in the list twice')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Import/ })).toBeDisabled();
  await dialog.getByLabel('Status “On hold” means').selectOption('Deferred');
  await dialog.getByLabel('Whole names are written').selectOption('last');
  await dialog.getByRole('button', { name: 'Import 1' }).click();
  await expect(page.getByText('1 added, 0 updated, 0 moved')).toBeVisible();
  await expect(page.getByText('JANE OPIO').first()).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('No students in this class')).toBeVisible();
});

test('promoting shows who moves and can be undone', async ({ page }) => {
  await page.goto('/#/students/class/c1');
  await page.getByRole('tab', { name: 'Class details' }).click();
  await page.getByRole('button', { name: /Promote active students/ }).click();
  await page.getByRole('dialog').getByText('Amina Nakato').click();
  await page.getByRole('button', { name: /^Promote \d+ students$/ }).click();
  await expect(page.getByText(/promoted to Diploma in Pharmacy — Year 2/)).toBeVisible();
  await expect(page.getByText('Amina Nakato')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('tab', { name: 'Students 12' }).or(page.getByRole('tab', { name: 'Students12' })).click();
  await expect(page.getByText('Grace Achieng').first()).toBeVisible();
});

test('an earlier version of a note comes back', async ({ page }) => {
  await page.goto('/#/notes/n1');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Note text').fill('# Something else');
  await expect(page.getByRole('button', { name: /^Until/ })).toBeVisible();
  await page.getByRole('button', { name: /^Until/ }).click();
  await expect(page.getByRole('dialog').getByText('Something else')).toBeVisible();
  await page.getByRole('button', { name: 'Bring this version back' }).click();
  await expect(page.getByLabel('Note text')).toContainText(/Pharmacokinetics/);
});
