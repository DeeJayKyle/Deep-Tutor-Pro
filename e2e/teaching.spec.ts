import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { seed, workspace } from './seed';

const day = (n: number) => {
  const d = new Date(Date.now() + n * 864e5);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const weekday = (n: number) => new Date(`${day(n)}T12:00:00`).getDay() || 7;
const lesson = { id: 'l-e2e', unitId: 'u1', day: weekday(-1), start: '08:00', end: '10:00', room: 'Room 4', from: day(-1), until: day(90), off: [], createdAt: '' };

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await seed(page, { ...workspace, lessons: [lesson] });
});
test.afterEach(() => expect(errors).toEqual([]));

test('a lesson is recorded, and the record of work is saved', async ({ page }) => {
  await page.goto('/');
  const asked = page.getByRole('region', { name: 'How did these lessons go?' });
  await expect(asked).toBeVisible();
  await asked.getByRole('button', { name: 'Partly or not' }).click();
  await page.getByRole('button', { name: 'Not taught', exact: true }).click();
  await page.getByLabel('Remarks').fill('Public holiday');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(asked).toHaveCount(0);
  await page.goto(`/#/timetable?week=${day(-1)}`);
  await expect(page.getByText(/Not taught: its topics moved to the next lesson. Public holiday/)).toBeVisible();
  await page.goto('/#/units/u1?tab=scheme');
  await expect(page.getByRole('cell', { name: 'Public holiday' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Record of work as Word' }).click();
  expect((await download).suggestedFilename()).toMatch(/record-of-work.*docx$/i);
});

test('notes hold pictures and equations, and are shown to the class', async ({ page }) => {
  await page.goto('/#/notes/n1');
  const unlock = page.getByRole('button', { name: /^Unlock/ }).first();
  await expect(page.getByRole('link', { name: 'Teach' })).toBeVisible();
  if (await unlock.isVisible()) await unlock.click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const text = page.getByLabel('Note text');
  await text.click();
  await page.keyboard.press('Control+End');
  await page.getByRole('button', { name: 'Picture', exact: true }).click();
  await page.locator('input[type=file][accept^="image/*,.pdf"]').setInputFiles('tests/files/diagram.png');
  await page.getByLabel('Caption').fill('Chambers of the heart');
  const box = (await page.locator('[data-stage] canvas').boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByText('Only the marked part is inserted.')).toBeVisible();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(text.locator('figure img')).toHaveCount(1);
  await expect(text.locator('figcaption')).toHaveText('Chambers of the heart');
  await page.keyboard.press('Control+End');
  await page.getByRole('button', { name: 'Equation or formula' }).click();
  await page.getByRole('button', { name: 'Chemical formula' }).click();
  await page.getByLabel(/Formula or reaction/).fill('2H2 + O2 -> 2H2O');
  await expect(page.getByRole('img', { name: 'How it looks' }).locator('.katex')).toBeVisible();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(text.locator('.katex')).toHaveCount(1);
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.locator('figure img')).toHaveCount(1);
  await expect(page.locator('.katex').first()).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  expect((await readFile(await (await download).path())).length).toBeGreaterThan(20_000);
  await page.waitForTimeout(1500); // let the debounced save finish
  await page.reload();
  await expect(page.locator('figure')).toHaveCount(1);
  await expect(page.locator('figure img')).toHaveCount(1);

  await page.getByRole('link', { name: 'Teach' }).click();
  const teach = page.getByRole('dialog', { name: 'Teach' });
  await expect(teach).toBeVisible();
  await expect(teach.getByText(/^1 of /)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(teach.getByText(/^2 of /)).toBeVisible();
  await expect(teach.getByText(/Source: S/)).toHaveCount(0);
  await teach.getByRole('button', { name: 'Start the clock' }).click();
  await expect(teach.getByRole('button', { name: 'Stop the clock' })).toHaveText('0:01');
  await teach.getByRole('button', { name: 'Finish' }).click();
  await expect(teach).toHaveCount(0);
});

test('a question is written in the same editor as notes', async ({ page }) => {
  await page.goto('/#/assessments/new?unit=u1');
  await page.getByLabel(/Blank paper/).check();
  await page.getByRole('button', { name: 'Create paper' }).click();
  await page.getByRole('button', { name: 'Expand' }).first().click();
  const question = page.locator('[contenteditable][aria-label="Question"]');
  await question.click();
  await page.keyboard.type('Work out the dose.');
  await page.getByRole('button', { name: 'Equation or formula' }).first().click();
  await page.getByRole('textbox', { name: 'Equation' }).fill('\\frac{a}{b}');
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(question.locator('.katex')).toHaveCount(1);
  await question.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Show your work.');
  await expect(question.locator('p')).toHaveCount(2);
  await page.getByRole('button', { name: 'Collapse' }).first().click();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Work out the dose/ })).toBeVisible();
  await expect(page.locator('p', { hasText: 'Show your work.' })).toBeVisible();
});

test('a form of the institution is filled in', async ({ page }) => {
  await page.goto('/#/settings?tab=institution');
  const exams = page.getByRole('region', { name: 'Exam or test paper' });
  await exams.locator('input[type=file]').setInputFiles('tests/files/exam-form.docx');
  await expect(exams.getByText(/The app found \d+ places/)).toBeVisible();
  await page.goto('/#/assessments/new?unit=u1');
  await page.getByLabel(/Blank paper/).check();
  await page.getByRole('button', { name: 'Create paper' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /In our form: exam-form/ }).click();
  expect((await download).suggestedFilename()).toMatch(/\.docx$/);
});

test('reminders are switched on for this device', async ({ page, context }) => {
  await context.grantPermissions(['notifications']);
  await page.goto('/#/timetable');
  await page.getByRole('button', { name: 'Reminders' }).click();
  await page.getByLabel('Remind me of each lesson').selectOption('30');
  await expect(page.getByLabel('Remind me of each lesson')).toHaveValue('30');
});
