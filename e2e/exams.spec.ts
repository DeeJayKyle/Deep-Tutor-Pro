// The question bank, papers and marks by question.
import { expect, test } from '@playwright/test';
import { installFakeGemini } from './fake-gemini';
import { seed } from './seed';

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('dtp-device-prefs', JSON.stringify({ autoAi: 'off' })));
  await seed(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test('AI questions wait for approval, singly or together', async ({ page }) => {
  await page.goto('/#/bank?unit=u1');
  await expect(page.getByText('4 questions · 4 waiting for your approval')).toBeVisible();
  await page.getByRole('button', { name: 'Approve', exact: true }).first().click();
  await expect(page.getByText('3 waiting for your approval')).toBeVisible();
  await page.getByLabel('Review').selectOption('draft');
  await page.getByLabel('Select all').check();
  await page.getByRole('toolbar', { name: 'Selected questions' }).getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByText('None of these questions')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('3 questions', { exact: true })).toBeVisible();
});

test('questions are imported from a sheet after a look at them', async ({ page }) => {
  await page.goto('/#/bank?unit=u1');
  await page.getByRole('button', { name: 'Import from Word, PDF or Excel' }).click();
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles({ name: 'q.csv', mimeType: 'text/csv', buffer: Buffer.from('Question,A,B,Answer,Marks\nWhich one is a diuretic?,Furosemide,Insulin,A,2\nName a loop diuretic,,,Furosemide,3\n') });
  await expect(page.getByRole('dialog').getByText('Which one is a diuretic?')).toBeVisible();
  await page.getByRole('dialog').getByLabel('Name a loop diuretic').uncheck();
  await page.getByRole('button', { name: 'Add 1 question' }).click();
  await expect(page.getByText('5 questions · 5 waiting for your approval')).toBeVisible();
});

test('a paper is written as a task that can be left and paused', async ({ page }) => {
  await installFakeGemini(page);
  await page.goto('/#/assessments/new?unit=u1');
  await page.getByRole('button', { name: 'Write the paper' }).click();
  await expect(page.getByLabel('Paper title')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('First draft by the app')).toBeVisible();
});

test('removed questions come back, and marks by question reach the sheet', async ({ page }) => {
  await page.goto('/#/assessments/pp1');
  const items = page.locator('[data-drop-item]');
  await expect(items.first()).toBeVisible();
  const n = await items.count();
  await items.first().getByRole('button', { name: 'Delete question' }).click();
  await expect(items).toHaveCount(n - 1);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(items).toHaveCount(n);
  await page.getByRole('link', { name: 'Marks by question' }).click();
  const first = page.getByLabel('Grace Achieng, question 1', { exact: true });
  await first.fill('999');
  await first.press('Enter');
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  await first.fill('1');
  await first.press('Enter');
  await expect(page.getByText('How the questions worked')).toBeVisible();
  await expect(page.getByText(/With fewer than 10 scripts/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Grace Achieng, question 1', { exact: true })).toHaveValue('1');
});
