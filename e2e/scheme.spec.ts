// The scheme of work, lesson plans, and finding more books.
import { expect, test } from '@playwright/test';
import { installFakeGemini } from './fake-gemini';
import { seed } from './seed';

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('dtp-device-prefs', JSON.stringify({ autoAi: 'off', autoAsked: true })));
});
test.afterEach(() => expect(errors).toEqual([]));

test('a scheme is made from the outline, planned by AI, edited, approved and exported', async ({ page }) => {
  const gemini = await installFakeGemini(page);
  await seed(page);
  await page.goto('/#/scheme');
  await page.getByRole('main').getByRole('link', { name: /Pharmacology I/ }).first().click();
  await expect(page.getByRole('tab', { name: 'Scheme & lesson plans' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: /^Write \d+ lesson plans?$/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Write', exact: true }).click();
  await expect(page.getByRole('button', { name: 'All lessons are planned' })).toBeVisible({ timeout: 30_000 });
  expect(gemini.calls.some((c) => c.task === 'plans')).toBe(true);

  for (const [button, name] of [['Scheme (Word)', /^scheme-of-work.*\.docx$/], ['Scheme (Excel)', /^scheme-of-work.*\.xlsx$/], ['Lesson plans (Word)', /^lesson-plans.*\.docx$/]] as const) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: button }).click();
    expect((await download).suggestedFilename()).toMatch(name);
  }

  await page.getByRole('button', { name: /^1\. / }).click();
  const lesson = page.getByRole('article', { name: 'Lesson 1' });
  // The fake steps took 47 minutes; they were made to fit.
  await expect(lesson.getByText(/^(\d+) of \1 minutes$/)).toBeVisible();
  const first = lesson.getByLabel('Minutes of step 1');
  expect((await lesson.getByLabel('Name of step 1').boundingBox())!.width).toBeGreaterThan(100);
  await first.fill('99');
  await first.blur();
  await lesson.getByRole('button', { name: 'Fit the steps to the lesson' }).click();
  await expect(lesson.getByText(/^(\d+) of \1 minutes$/)).toBeVisible();
  await lesson.getByRole('button', { name: 'Approve' }).click();
  await expect(lesson.getByText('Approved')).toBeVisible();
  await expect(lesson.getByLabel('Minutes of step 1')).toHaveCount(0);
  await expect(lesson.getByRole('button', { name: 'Write again' })).toHaveCount(0);
  const pdf = page.waitForEvent('download');
  await lesson.getByRole('button', { name: 'PDF' }).click();
  expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/);
  await lesson.getByRole('button', { name: 'Unlock to edit' }).click();
  await expect(lesson.getByLabel('Minutes of step 1')).toBeVisible();
});

test('more books: only those in the catalogue are shown, with where to get them', async ({ page }) => {
  await installFakeGemini(page);
  const headers = { 'access-control-allow-origin': '*' };
  await page.route('https://api.openalex.org/**', (r) => r.fulfill({ json: { results: [] }, headers }));
  await page.route('https://archive.org/**', (r) => r.fulfill({ json: { response: { docs: [] } }, headers }));
  await page.route('https://openlibrary.org/**', (r) =>
    r.fulfill({ json: { docs: /nurses/i.test(decodeURIComponent(r.request().url())) ? [{ key: '/works/OL1W', title: 'Pharmacology for Nurses', author_name: ['Taylor Barbour-Taylor'], first_publish_year: 2023 }] : [] }, headers }),
  );
  await seed(page);
  await page.goto('/#/units/u1?tab=references');
  await page.getByRole('button', { name: 'Suggest more books' }).click();
  await expect(page.getByRole('link', { name: 'Pharmacology for Nurses' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('A Book That Does Not Exist')).toHaveCount(0);
  await expect(page.getByText(/1 left out: not found/)).toBeVisible();
  await page.getByRole('button', { name: 'Add to the list' }).click();
  await expect(page.getByText('On the list')).toBeVisible();
  await page.getByText('Where to get it').first().click();
  await expect(page.getByRole('link', { name: /WorldCat/ }).first()).toHaveAttribute('href', /^https:\/\/search\.worldcat\.org\/search\?q=/);
});
