import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { Paper } from '../src/lib/model';
import { bmp, photo } from '../tests/sheetPhoto';
import { installFakeGemini } from './fake-gemini';
import { seed, workspace } from './seed';

const question = (i: number) => ({ id: `mq${i}`, type: 'mcq', prompt: `Which describes bioavailability, case ${i}?`, options: ['Rate', 'Fraction', 'Half-life', 'Potency'], answerIndex: 1, answer: '', solution: '', markingPoints: [], marks: 1, topic: i < 6 ? 'Pharmacokinetics' : 'Pharmacodynamics', difficulty: 'moderate', outcome: '' });
const quiz = { ...workspace.papers[0], id: 'quiz1', kind: 'test', title: 'PHA 112 Test 1', academicYear: '2026/2027', topicIds: workspace.units[1].topics.map((t) => t.id), sections: [{ id: 'qs', title: 'Section A', type: 'mcq', instructions: '', choose: 0, questions: Array.from({ length: 10 }, (_, i) => question(i)) }] };
/** Six students: the first topic went well, the second badly. */
const items = (i: number) => Object.fromEntries(Array.from({ length: 10 }, (_, k) => [`mq${k}`, k < 6 ? 1 : k === 6 && i % 2 ? 1 : 0]));
const marked = (list: { studentId: string; componentId: string }[]) => list.map((m, i) => (m.componentId === 'cat1' && i < 24 ? { ...m, paperId: 'quiz1', items: items(i / 4) } : m));
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const lesson = { id: 'l-old', unitId: 'u1', day: 2, start: '08:00', end: '10:00', room: 'Room 4', from: day(-120), until: day(-15), off: [], createdAt: '' };

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));
const save = async (page: Page, name: string | RegExp) => {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name }).first().click();
  return download;
};
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png` });
};

test('answer sheets are printed, read from a photo, checked and counted', async ({ page }) => {
  await seed(page, { ...workspace, papers: [quiz], marks: [] });
  await page.goto('/#/assessments/quiz1');
  await page.getByRole('link', { name: 'Answer sheets: print and read' }).click();
  expect((await save(page, 'Sheets for the class (PDF)')).suggestedFilename()).toMatch(/answer-sheets.*\.pdf$/i);
  // Student 3 fills eight right and one wrong; the last has two circles filled.
  const marks = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i, i === 9 ? [[1, 0.8], [2, 0.8]] : [[i === 8 ? 0 : 1, 0.8]]])) as Record<number, [number, number][]>;
  const files = [
    { name: 'sheet.bmp', mimeType: 'image/bmp', buffer: bmp(photo(quiz as unknown as Paper, 's3', marks)) },
    { name: 'desk.png', mimeType: 'image/png', buffer: await readFile('tests/files/diagram.png') },
  ];
  await page.locator('input[type=file][multiple]').setInputFiles(files);
  await expect(page.getByText(/8 of 10 right/)).toBeVisible();
  await expect(page.getByLabel('Student for sheet.bmp')).toHaveValue('s3');
  await expect(page.getByText(/1 answer to check/)).toBeVisible();
  await expect(page.getByText(/four black squares/).last()).toBeVisible();
  await expect(page.getByRole('button', { name: /Save.*checked sheet/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Check', exact: true }).first().click();
  await shot(page, 'sheets');
  await page.getByLabel('Answer to question 10').selectOption('1');
  await expect(page.getByText(/9 of 10 right/)).toBeVisible();
  await page.getByRole('button', { name: 'Save 1 checked sheet' }).click();
  await expect(page.getByText('Marks of 1 sheet saved')).toBeVisible();
  await page.getByRole('button', { name: /Put 1 total into/ }).click();
  await page.goto('/#/students/s3');
  await expect(page.getByText(/13\.5/).first()).toBeVisible();
});

test('a practical is made from a list of steps and marked by ticking', async ({ page }) => {
  await seed(page, { ...workspace, marks: [] });
  await page.goto('/#/assessments');
  await page.getByRole('button', { name: 'New checklist' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Course unit').selectOption('u1');
  await dialog.getByLabel('Procedure').fill('Giving an injection');
  await dialog.getByLabel('Steps, one on each line').fill('1. Washes hands\n2. Checks the dose (2)\n3. Records it');
  await expect(dialog.getByText('3 steps, 4 marks')).toBeVisible();
  await dialog.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('link', { name: 'Mark by checklist' }).click();
  await page.getByRole('checkbox', { name: /Washes hands/ }).click();
  await page.getByRole('checkbox', { name: /Checks the dose/ }).click();
  await expect(page.getByTestId('checklist-total')).toHaveText('3 of 4');
  await shot(page, 'checklist');
  await page.getByRole('button', { name: 'Next student' }).first().click();
  await expect(page.getByTestId('checklist-total')).toHaveText('0 of 4');
  await page.getByRole('button', { name: 'No step done' }).click();
  await page.getByRole('button', { name: 'Student before' }).click();
  await expect(page.getByRole('checkbox', { name: /Washes hands/ })).toBeChecked();
  await expect(page.getByRole('button', { name: /Put 2 totals into/ })).toBeEnabled();
});

test('weak topics of a class lead to a revision lesson, without a name in the request', async ({ page }) => {
  const ai = await installFakeGemini(page);
  await seed(page, { ...workspace, papers: [quiz], marks: marked(workspace.marks) });
  await page.goto('/#/students/class/c1');
  await page.getByRole('tab', { name: 'Topics' }).click();
  await expect(page.getByText('1 topic where the class earned less than half', { exact: false })).toBeVisible();
  await shot(page, 'topics');
  const weak = page.getByRole('listitem').filter({ hasText: 'Pharmacodynamics' });
  await weak.getByRole('button', { name: 'Practice questions' }).click();
  await weak.getByRole('button', { name: 'Write a revision lesson' }).click();
  await expect.poll(() => ai.calls.filter((c) => c.prompt.includes('In the last papers a class earned')).length).toBe(2);
  for (const c of ai.calls) expect(c.prompt).not.toMatch(/Nakato|Okello|DIP\/PHA/);
  await page.goto('/#/units/u1?tab=notes');
  await expect(page.getByText('Revision: Pharmacodynamics').first()).toBeVisible();
});

test('students who may need support, and a result slip with a comment', async ({ page }) => {
  await seed(page, { ...workspace, papers: [quiz], marks: marked(workspace.marks) });
  await page.goto('/');
  await page.getByRole('link', { name: 'See the reasons' }).click();
  await expect(page.getByRole('heading', { name: 'Students who may need support' })).toBeVisible();
  await expect(page.getByText(/after \d+% before|below the pass mark/).first()).toBeVisible();
  await shot(page, 'support');
  await page.goto('/#/students/class/c1');
  await page.getByRole('tab', { name: 'Results' }).click();
  await page.getByRole('button', { name: 'Result slips' }).click();
  await page.getByLabel('Course unit').selectOption('u1');
  await page.getByLabel('Comment for Amina Nakato').fill('Keep practising calculations.');
  await shot(page, 'slips');
  await page.getByRole('button', { name: 'Slip of Amina Nakato (PDF)' }).click();
  const anyway = page.getByRole('button', { name: /anyway|Continue|Save/i });
  const download = page.waitForEvent('download');
  await Promise.race([download, anyway.first().waitFor().then(() => anyway.first().click()).catch(() => {})]);
  expect((await download).suggestedFilename()).toMatch(/result-slip.*Nakato.*\.pdf$/i);
  await page.reload();
  await page.getByRole('tab', { name: 'Results' }).click();
  await page.getByRole('button', { name: 'Result slips' }).click();
  await page.getByLabel('Course unit').selectOption('u1');
  await expect(page.getByLabel('Comment for Amina Nakato')).toHaveValue('Keep practising calculations.');
});

test('a colleague checks a paper and the comments come back', async ({ page, browser }) => {
  await seed(page);
  await page.goto('/#/assessments/pp1');
  const request = await (await save(page, 'File to check')).path();
  const other = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await other.goto('http://127.0.0.1:3000/#/share');
  const card = other.locator('section,div').filter({ has: other.getByRole('heading', { name: 'Papers to check' }) }).last();
  await card.locator('input[type=file]').setInputFiles({ name: 'check.json', mimeType: 'application/json', buffer: await readFile(request) });
  await other.getByLabel('Comment on question 1', { exact: true }).fill('Two options are right.');
  await other.getByLabel('Your name').fill('Ruth');
  await other.getByLabel('The paper').selectOption('changes');
  await shot(other, 'check');
  // Read now: the file goes with the browser window that saved it.
  const reply = await readFile(await (await save(other, 'Save the reply')).path());
  await other.reload();
  await expect(other.getByLabel('Comment on question 1', { exact: true })).toHaveValue('Two options are right.');
  await other.context().close();
  const mine = page.locator('section,div').filter({ has: page.getByRole('heading', { name: 'Checked by a colleague' }) }).last();
  await mine.locator('input[type=file]').setInputFiles({ name: 'reply.json', mimeType: 'application/json', buffer: reply });
  await expect(page.getByText('Needs changes')).toBeVisible();
  await expect(page.getByText('Two options are right.')).toBeVisible();
  await page.getByText('Two options are right.').scrollIntoViewIfNeeded();
  await shot(page, 'review');
  await page.getByRole('checkbox', { name: /Two options are right/ }).click();
  await expect(page.getByText(/0 comments still open/)).toBeVisible();
});

test('a new semester uses the lessons again, and can be undone', async ({ page }) => {
  await seed(page, { ...workspace, lessons: [lesson] });
  await page.goto('/');
  await page.getByRole('link', { name: 'Start it' }).or(page.getByRole('button', { name: 'Start it' })).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Semester that begins').selectOption('1');
  await expect(dialog.getByText('1 weekly lesson')).toBeVisible();
  await shot(page, 'semester');
  const first = await dialog.getByLabel('First day').inputValue();
  await dialog.getByRole('button', { name: 'Start the semester' }).click();
  await expect(page.getByText('Semester started with 1 weekly lesson')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`week=${first}`));
  await expect(page.getByText('Introduction to pharmaceutics').or(page.getByText('Principles of pharmacology')).first()).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Principles of pharmacology')).toHaveCount(0);
});

test('an account is protected with a password', async ({ page }) => {
  await seed(page);
  await page.goto('/#/settings?tab=accounts');
  await page.getByLabel('New PIN or password').fill('blue kettle 7');
  await page.getByLabel('Repeat it').fill('blue kettle 7');
  await page.getByRole('button', { name: 'Protect this account' }).click();
  await expect(page.getByText('It is shown once', { exact: false })).toBeVisible();
  await page.reload();
  await page.getByLabel('Password', { exact: true }).fill('Blue kettle 7');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await shot(page, 'lock');
  await page.getByLabel('Password', { exact: true }).fill('blue kettle 7');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('PIN or password for this account')).toBeVisible();
});
