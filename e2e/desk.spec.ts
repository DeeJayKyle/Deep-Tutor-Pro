// The notes editor, the letterhead, samples of the tutor's writing, and where things are on the page.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { installFakeGemini } from './fake-gemini';
import { seed, workspace } from './seed';

const phone = () => test.info().project.name === 'mobile';
let errors: string[];
test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const LOGO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFElEQVR4nGOQ96s8QQxmGFVIX4UAH6Cn+ZuszGcAAAAASUVORK5CYII=', 'base64');

test('notes are typed as formatted text, and kept', async ({ page }) => {
  await seed(page);
  await page.goto('/#/notes/n1');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const note = page.getByRole('textbox', { name: 'Note text' });
  await expect(note).toContainText('Pharmacokinetics');
  await expect(note).not.toContainText('##');
  await note.getByText('Half-life sets the dosing interval').click();
  // Held as long as a quick typist holds a key: the editor hears of the moved cursor a few milliseconds later.
  await page.keyboard.press('End', { delay: 50 });
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Subheading' }).click();
  await page.keyboard.type('Typed by hand');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('Bold words');
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.locator('main').getByRole('heading', { name: 'Typed by hand' })).toBeVisible();
  await expect(page.locator('main strong', { hasText: 'Bold words' })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.locator('main').getByText('Bold words').first()).toBeVisible();
  // The text behind it stays within reach.
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit as plain text' }).click();
  await expect(page.getByLabel('Note text')).toHaveValue(/### Typed by hand\n\n\*\*Bold words\*\*/);
});

test('logo, address and signature lines go into a Word file', async ({ page }) => {
  await seed(page);
  await page.goto('/#/settings?tab=institution');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Add a logo' }).click()]);
  await chooser.setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: LOGO });
  await expect(page.getByAltText('Your logo')).toBeVisible();
  await page.getByLabel('Address, telephone or motto').fill('P.O. Box 1, Kampala');
  await page.getByLabel(/Signature lines/).fill('Prepared by\nChecked by');
  await page.getByLabel(/Signature lines/).blur();
  await page.goto('/#/notes/n1');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Word', exact: true }).click()]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const xml = await zip.file('word/document.xml')!.async('string');
  for (const t of ['P.O. Box 1, Kampala', 'Prepared by: ', 'Checked by: ', '<w:drawing>']) expect(xml).toContain(t);
});

test('a sample of the tutor’s writing guides new notes; one that names a student is refused', async ({ page }) => {
  const gemini = await installFakeGemini(page);
  await seed(page);
  await page.goto('/#/settings?tab=ai');
  const s = workspace.students[0];
  const box = page.getByLabel('Or paste some text');
  await box.fill(`${s.firstName} ${s.lastName} did well. ${'More words about it. '.repeat(20)}`);
  await page.getByRole('button', { name: 'Add this text' }).click();
  await expect(page.getByText(/seems to name students/).first()).toBeVisible();
  await box.fill(`My way of teaching\n${'We begin at the bedside and only then open the book. '.repeat(8)}`);
  await page.getByRole('button', { name: 'Add this text' }).click();
  await expect(page.getByRole('button', { name: 'Remove My way of teaching' })).toBeVisible();
  expect(gemini.calls).toEqual([]);
});

test('Home begins with the lessons and what needs attention; the menu has names', async ({ page }) => {
  await seed(page);
  await page.goto('/#/');
  const needs = await page.getByRole('heading', { name: 'What needs you' }).boundingBox();
  const setup = await page.getByText(/First steps: \d of 5 done/).boundingBox();
  expect(needs!.y).toBeLessThan(setup!.y);
  if (phone()) {
    await expect(page.locator('header').getByRole('button', { name: 'Take a photo' })).toBeVisible();
    await page.goto('/#/research');
    const ask = await page.getByText('What are you working on?').boundingBox();
    const options = await page.getByText('Use these sources').boundingBox();
    expect(ask!.y).toBeLessThan(options!.y);
  } else {
    const link = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Exams & coursework' });
    await expect(link).toContainText('Exams');
    expect((await link.boundingBox())!.width).toBeGreaterThan(80);
  }
});
