// First steps, conversations, attendance, the calendar file, kept files and searching inside notes.
import { expect, test, type Page } from '@playwright/test';
import { installFakeGemini } from './fake-gemini';
import { seed } from './seed';

const phone = () => test.info().project.name === 'mobile';
const prefs = (page: Page, p: object) => page.addInitScript((v) => localStorage.getItem('dtp-device-prefs') ?? localStorage.setItem('dtp-device-prefs', v), JSON.stringify(p));
let errors: string[];
test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test('first steps, and a sample course that goes away again', async ({ page }) => {
  await prefs(page, { autoAi: 'off' });
  await page.goto('/#/');
  await expect(page.getByText(/First steps: \d of 5 done/)).toBeVisible();
  await page.getByRole('button', { name: 'Try it with a sample course' }).click();
  await expect(page.getByRole('link', { name: /Year 1 Semester 1/ })).toBeVisible();
  await page.getByRole('button', { name: 'Remove the sample course' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('link', { name: /Year 1 Semester 1/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Put the first steps away' }).click();
  await expect(page.getByText(/First steps/)).toHaveCount(0);
});

test('AI asks before it drafts anything by itself', async ({ page }) => {
  const gemini = await installFakeGemini(page);
  await seed(page);
  await page.goto('/#/');
  await expect(page.getByText('Shall the app draft notes and questions for you?')).toBeVisible();
  await page.waitForTimeout(5000);
  expect(gemini.calls.filter((c) => c.task === 'notes' || c.task === 'questions')).toEqual([]);
  await page.getByLabel(/Year 1 Semester 1/).check();
  await page.getByRole('button', { name: 'Yes, draft them' }).click();
  await expect(page.getByText('Preparing your programmes')).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('dtp-device-prefs')!));
  expect(saved).toMatchObject({ autoAi: 'all', autoAsked: true, autoTerms: ['p1|1|1'] });
});

test('conversations are found, renamed and deleted, and a dose is worked out again', async ({ page }) => {
  await prefs(page, { autoAi: 'off' });
  await seed(page);
  await page.goto('/#/solve/ch1');
  await expect(page.getByText(/Calculated separately as a check: in a day 350 mg, each of 3 doses 116.7 mg, volume of each dose 4.667 mL/)).toBeVisible();
  await expect(page.getByText(/Check it by hand/)).toHaveCount(0);
  if (phone()) await page.getByRole('button', { name: 'History' }).click();
  await page.getByRole('button', { name: 'More for Paediatric amoxicillin dose' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('Name of the conversation').fill('Dose for a child');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'More for Dose for a child' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: 'More for Dose for a child' })).toHaveCount(0);
});

test('a follow-up question still has the photo', async ({ page }) => {
  await prefs(page, { autoAi: 'off' });
  const gemini = await installFakeGemini(page);
  await page.goto('/#/solve');
  await page.locator('main input[type=file][multiple]').setInputFiles({ name: 'q.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await expect(page.getByRole('img', { name: 'q.png' })).toBeVisible();
  const ask = async (q: string) => {
    await page.getByLabel('Your question').fill(q);
    await page.getByRole('button', { name: 'Send' }).click();
  };
  await ask('Solve this');
  await expect(page.getByText(/Still using q.png/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Still using q.png/)).toBeVisible();
  await ask('And the second part?');
  await expect.poll(() => gemini.calls.length).toBe(2);
  await page.getByRole('button', { name: 'Leave out' }).click();
  await expect(page.getByText(/Still using/)).toHaveCount(0);
});

test('register, holidays and the calendar file', async ({ page }) => {
  await prefs(page, { autoAi: 'off' });
  await page.clock.setFixedTime(new Date('2026-08-03T07:00:00'));
  await seed(page);
  await page.goto('/#/timetable');
  await page.getByRole('button', { name: 'Add lesson' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Course unit').selectOption('u1');
  await form.getByLabel('Semester starts').fill('2026-08-03');
  await form.getByLabel('Semester ends').fill('2026-08-31');
  await form.getByRole('button', { name: 'Save lesson' }).click();
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await form.getByRole('radiogroup', { name: 'Amina Nakato' }).getByText('Absent').click();
  await form.getByRole('button', { name: 'Save register' }).click();
  await expect(page.getByRole('button', { name: 'Register taken' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Calendar file' }).click();
  expect((await download).suggestedFilename()).toBe('Timetable.ics');
  await page.getByRole('button', { name: 'Holidays' }).click();
  await form.getByLabel('First day').fill('2026-08-03');
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await form.getByRole('button', { name: 'Close' }).last().click();
  await expect(page.getByText('Holiday: no lessons')).toBeVisible();
  await page.goto('/#/students/class/c1');
  await page.getByRole('tab', { name: 'Attendance' }).click();
  await expect(page.getByRole('row', { name: /Amina Nakato/ })).toContainText('0% (low)');
  await expect(page.getByRole('row', { name: /Brian Okello/ })).toContainText('100%');
});

test('search looks inside notes, and an outline opens one topic at a time', async ({ page }) => {
  test.skip(phone(), 'The same code as on desktop');
  await prefs(page, { autoAi: 'off' });
  await seed(page);
  await page.goto('/#/units/u1');
  await page.getByRole('button', { name: /2 objectives/ }).first().click();
  await expect(page.getByLabel('Learning objectives')).toHaveCount(1);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search everything' }).fill('doxycycline');
  await page.getByRole('option', { name: /In these notes/ }).click();
  await expect(page).toHaveURL(/#\/notes\/n1/);
});

test('a kept file can be looked at page by page', async ({ page }) => {
  test.skip(phone(), 'The same code as on desktop');
  await prefs(page, { autoAi: 'off', keepFiles: true });
  await page.goto('/#/library');
  // A one-page PDF, small enough to write here.
  const body = 'BT /F1 18 Tf 40 700 Td (Suspensions are shaken before each dose is measured and taken.) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const pdf = `%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer << /Root 1 0 R /Size 6 >>\n%%EOF`;
  await page.locator('main input[type=file]').first().setInputFiles({ name: 'Dosage forms.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
  await page.getByRole('link', { name: 'Dosage forms.pdf' }).first().click();
  await page.getByRole('button', { name: 'Show the original pages' }).click();
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible();
  await expect(page.getByText('of 1', { exact: true })).toBeVisible();
});
