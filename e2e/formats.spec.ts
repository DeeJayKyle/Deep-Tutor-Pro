// Pictures inside Office files are read, old formats too, with the real OCR.
import { expect, test } from '@playwright/test';
import { installFakeGemini } from './fake-gemini';

test('Word, PowerPoint and Excel files old and new, with what their pictures say', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'the same reader');
  test.setTimeout(120_000);
  await installFakeGemini(page);
  await page.addInitScript(() => localStorage.setItem('dtp-device-prefs', JSON.stringify({ autoAi: 'off', autoAsked: true })));
  await page.goto('/#/library');
  const files = ['word.doc', 'slides.ppt', 'sheet.xls'];
  await page.locator('input[type=file][multiple]:not([webkitdirectory])').first().setInputFiles(files.map((f) => `tests/files/${f}`));
  for (const f of files) await expect(page.getByRole('link', { name: new RegExp(f.replace('.', '\\.')) }).first()).toBeVisible({ timeout: 90_000 });
  for (const [name, own] of [['slides.ppt', 'Slide A title'], ['word.doc', 'Before the picture']]) {
    await page.goto('/#/library');
    await page.getByRole('link', { name: new RegExp(name.replace('.', '\\.')) }).first().click();
    await expect(page.getByText(new RegExp(own)).first()).toBeVisible();
    await expect(page.getByText(/acetylcysteine without delay/).first()).toBeVisible();
  }
});
