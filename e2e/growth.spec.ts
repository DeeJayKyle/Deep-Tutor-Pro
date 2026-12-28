// The exam blueprint, the department overview and the page for students.
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { seed } from './seed';

const phone = () => test.info().project.name === 'mobile';
let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('dtp-device-prefs', JSON.stringify({ autoAi: 'off' })));
  await seed(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test('a paper shows its blueprint, and a long one goes question by question on a phone', async ({ page }) => {
  await page.goto('/#/assessments/new?unit=u1');
  await page.getByLabel(/Blank paper/).check();
  await page.getByRole('button', { name: 'Create paper' }).click();
  await expect(page.getByRole('heading', { name: 'Exam blueprint' })).toBeVisible();
  await expect(page.getByText(/Not examined:/)).toBeVisible();
  const next = page.getByRole('button', { name: 'Next question' });
  if (!phone()) return expect(next).toHaveCount(0);
  await next.click();
  await expect(page.getByLabel('Question', { exact: true })).toHaveValue('1');
  await expect(page.getByRole('spinbutton', { name: 'Marks' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Show all' }).click();
  expect(await page.getByRole('spinbutton', { name: 'Marks' }).count()).toBeGreaterThan(8);
});

test('the department overview lists units, papers and results', async ({ page }) => {
  await page.goto('/#/department');
  const units = page.getByRole('table').first();
  await expect(units.getByRole('link', { name: /Pharmacology I/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Papers waiting for approval/ })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Excel' }).click();
  expect((await download).suggestedFilename()).toBe('department-overview.xlsx');
});

test('students get a page that opens without the app', async ({ page, context }) => {
  await page.goto('/#/notes/n1');
  const approve = page.getByRole('button', { name: /^Approve/ }).first();
  const unlock = page.getByRole('button', { name: /^Unlock/ }).first();
  await expect(approve.or(unlock).first()).toBeVisible();
  if (await approve.isVisible()) await approve.click();
  await expect(unlock).toBeVisible();
  await page.goto('/#/share');
  await expect(page.getByRole('heading', { name: 'Give to students' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save for students' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/for-students\.html$/);
  const html = await readFile(await file.path(), 'utf8');
  const student = await context.newPage();
  await student.setContent(html);
  await expect(student.getByRole('heading', { level: 1 })).toContainText('Pharmacology I');
  expect(html).not.toMatch(/Nakato|Okello/);
  expect(await student.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
