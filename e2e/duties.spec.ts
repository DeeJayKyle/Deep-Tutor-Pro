import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { seed, workspace } from './seed';

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

/** Fits the screen, can be used with a screen reader, and a picture of it when asked for. */
async function look(page: Page, name: string) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), { message: `${name} is wider than the screen` }).toBeLessThanOrEqual(1);
  // Something cut off at the side makes a phone zoom out, or hides a button, without a wider page.
  const cut = await page.evaluate((w) => [...document.querySelectorAll('header button, header a, nav[aria-label="Quick"] a')].filter((e) => e.getBoundingClientRect().width && e.getBoundingClientRect().right > w + 1).map((e) => e.getAttribute('aria-label') ?? e.textContent), page.viewportSize()!.width);
  expect(cut, name).toEqual([]);
  await page.waitForTimeout(250); // colours fade in
  const found = (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(found.map((v) => `${v.id}: ${v.nodes[0].html}`), name).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
}
const save = async (page: Page, name: string | RegExp) => {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name }).first().click();
  return download;
};
async function practise(page: Page) {
  await seed(page, workspace);
  await page.goto('/#/settings?tab=accounts');
  await page.getByRole('button', { name: 'Practise with a made-up class' }).click();
  await expect(page.getByText('Everybody here is made up.')).toBeVisible({ timeout: 20_000 });
}

test('practice mode opens a made-up class, and leaving it deletes that and nothing else', async ({ page }) => {
  await practise(page);
  await look(page, 'practice-home');
  await page.goto('/#/students');
  await expect(page.getByText('Amina Nakato')).toHaveCount(0);
  await page.goto('/#/assessments');
  await page.getByRole('link', { name: /Test 1|CAT 1|multiple/i }).first().click();
  await page.getByRole('link', { name: 'Answer sheets: print and read' }).click();
  await page.getByRole('button', { name: 'Read practice sheets' }).click();
  await expect(page.getByText('3. Check (3 sheets)')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/1 answer to check/)).toBeVisible();
  await page.getByRole('button', { name: 'Save 2 checked sheets' }).click();
  await expect(page.getByText('Marks of 2 sheets saved')).toBeVisible();
  await page.getByRole('button', { name: 'Leave practice' }).click();
  await page.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page.getByText('Everybody here is made up.')).toHaveCount(0);
  await page.goto('/#/students/class/c1');
  await expect(page.getByText('Amina Nakato').first()).toBeVisible();
  await page.goto('/#/settings?tab=accounts');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('dtp-profiles') ?? '')).not.toContain('Practice');
});

test('work is ticked as it comes in, and what is missing is asked for', async ({ page }) => {
  await practise(page);
  await expect(page.getByText(/students? did not hand in/)).toBeVisible();
  await page.getByRole('link', { name: /did not hand in/ }).click();
  await look(page, 'handins');
  await page.getByLabel('Only those who have not handed in').check();
  const missing = page.getByRole('checkbox', { checked: false });
  const n = await missing.count();
  await page.getByRole('button', { name: /^More for/ }).first().click();
  await page.getByRole('menuitem', { name: 'Excuse' }).click();
  await expect(missing).toHaveCount(n - 1);
  await missing.first().click();
  await expect(page.getByText(/\d+ late/).first()).toBeVisible();
  expect((await save(page, 'Excel')).suggestedFilename()).toMatch(/hand-ins\.xlsx$/);
});

test('an essay is marked by tapping levels, and a second marker sees no names', async ({ page }) => {
  await practise(page);
  await page.goto('/#/assessments/practice-essay');
  await page.getByRole('link', { name: 'Mark by guide' }).click();
  const total = page.getByTestId('guide-total');
  for (const group of await page.getByRole('radiogroup').all()) await group.getByRole('radio').first().click();
  await expect(total).toHaveText('20 of 20');
  await page.getByRole('radiogroup').first().getByRole('radio').nth(3).click();
  await expect(total).not.toHaveText('20 of 20');
  await look(page, 'guide');
  await page.reload();
  await expect(page.getByRole('radiogroup').first().getByRole('radio').nth(3)).toBeChecked({ timeout: 20_000 });
  await page.goto('/#/assessments/practice-essay/second');
  await look(page, 'second');
  const file = await (await save(page, 'File for the second marker')).path();
  const text = await readFile(file, 'utf8');
  expect(text).not.toContain('PRACTICE/');
  // The colleague opens it; here it is the same device.
  await page.goto('/#/share');
  await page.locator('input[type=file][accept=".json,application/json"]').last().setInputFiles({ name: 'second.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByText('You see neither the name nor the first marks')).toBeVisible();
  for (const group of await page.getByRole('radiogroup').all()) await group.getByRole('radio').first().click();
  await expect(page.getByText(/1 of \d scripts? marked/)).toBeVisible();
  await look(page, 'second-colleague');
  const reply = await readFile(await (await save(page, 'File with my marks')).path(), 'utf8');
  await page.goto('/#/assessments/practice-essay/second');
  await page.locator('input[type=file][accept=".json,application/json"]').first().setInputFiles({ name: 'reply.json', mimeType: 'application/json', buffer: Buffer.from(reply) });
  await expect(page.getByText(/^Marks from .* added$/)).toBeVisible();
  await page.getByRole('group', { name: /Script \d: what counts/ }).last().getByRole('button', { name: 'Middle' }).click();
  await expect(page.getByText(/the middle of both counts/)).toBeVisible();
});

test('a marking guide is written on a question', async ({ page }) => {
  await practise(page);
  await page.goto('/#/assessments/practice-essay');
  await page.getByRole('button', { name: 'Unlock to edit' }).click();
  await page.getByRole('button', { name: /^Describe the way/ }).click();
  await page.getByLabel('Criterion 1', { exact: true }).fill('Accuracy');
  await page.getByLabel('Criterion 1', { exact: true }).blur();
  await page.getByRole('button', { name: 'Add criterion' }).click();
  await expect(page.getByText(/best levels: 20 of 20 marks/)).toBeVisible();
  await look(page, 'rubric-editor');
});

test('exams get a day, a room and people, with a warning when they clash', async ({ page }) => {
  await practise(page);
  await page.goto('/#/timetable');
  await page.getByRole('tab', { name: 'Exams' }).click();
  await look(page, 'exams');
  const day = await page.evaluate(() => { const d = new Date(Date.now() + 40 * 864e5); return d.toISOString().slice(0, 10); });
  for (const room of ['Hall A', 'Hall B']) {
    await page.getByRole('button', { name: 'Add exam' }).click();
    const box = page.getByRole('dialog');
    await box.getByLabel('Course unit').selectOption({ index: 1 });
    await box.getByLabel('Day').fill(day);
    await box.getByLabel('Room').fill(room);
    await box.getByLabel('Starts').fill('09:00');
    await box.getByLabel('Ends').fill('11:00');
    await box.getByLabel('Invigilators').fill('A. Example, C. Example');
    if (room === 'Hall B') await expect(box.getByText('A. Example is also with SAMPLE 101')).toBeVisible();
    await box.getByRole('button', { name: 'Save exam' }).click();
  }
  await expect(page.getByRole('alert').getByText(/clash/)).toBeVisible();
  expect((await save(page, 'Exam timetable as PDF')).suggestedFilename()).toMatch(/\.pdf$/);
});

test('hours taught come from the record of work', async ({ page }) => {
  await practise(page);
  await page.goto('/#/timetable/hours');
  await expect(page.getByTestId('hours-taught')).toHaveText(/\d+ h/);
  await expect(page.getByText(/have no record/)).toBeVisible();
  await look(page, 'hours');
  expect((await save(page, 'Teaching hours as Excel')).suggestedFilename()).toMatch(/\.xlsx$/);
});

test('students are posted, hours written down and skills signed off', async ({ page }) => {
  await practise(page);
  await page.goto('/#/students/placements');
  await look(page, 'placements');
  const bar = page.getByRole('button', { name: /Amina Practice/ }).locator('[style*="width"]');
  await expect(bar).toHaveAttribute('style', /width: 60%/);
  await page.getByRole('button', { name: 'Post students' }).click();
  const post = page.getByRole('dialog');
  await post.getByLabel('All', { exact: true }).check();
  await post.getByLabel('Place').fill('City Pharmacy');
  await post.getByLabel('First day').fill('2027-03-01');
  await post.getByLabel('Last day').fill('2027-03-31');
  await post.getByLabel('Hours to complete').fill('8');
  await post.getByLabel(/Skills to sign off/).fill('1. Dispensing');
  await post.getByRole('button', { name: 'Post 12 students' }).click();
  await page.getByRole('button', { name: /City Pharmacy/ }).first().click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Hours', { exact: true }).fill('7:30');
  await box.getByRole('button', { name: 'Add hours' }).click();
  await expect(box.getByText('Hours: 7 h 30 min of 8 h')).toBeVisible();
  await box.getByLabel('Hours', { exact: true }).fill('0.5');
  await box.getByRole('button', { name: 'Add hours' }).click();
  await box.getByRole('checkbox', { name: /Dispensing/ }).click();
  await look(page, 'placement');
  await box.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: /City Pharmacy/ }).filter({ hasText: 'Complete' })).toHaveCount(1);
});

test('larger text fits the screen, and updates can be switched off', async ({ page }) => {
  await seed(page, workspace);
  await page.goto('/#/settings?tab=look');
  await page.getByLabel('Text size').selectOption('Largest');
  await expect.poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBeGreaterThan(21);
  await page.getByLabel('Update the app by itself').uncheck();
  await look(page, 'settings-large');
  for (const [path, name] of [['/', 'home-large'], ['/units/u1', 'unit-large'], ['/assessments/pp1', 'paper-large'], ['/students/class/c1', 'class-large'], ['/notes/n1', 'note-large'], ['/timetable/exams', 'exams-large'], ['/library', 'library-large']] as const) {
    await page.goto(`/#${path}`);
    await expect(page.locator('main h1').first()).toBeVisible();
    await look(page, name);
  }
  await page.goto('/#/settings?tab=look');
  await expect(page.getByLabel('Update the app by itself')).not.toBeChecked();
  await expect(page.getByLabel('Text size')).toHaveValue('140');
});
