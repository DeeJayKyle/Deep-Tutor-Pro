// Folders, Google Drive, one-click creation, the assistant, completion, books and note updates.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { installFakeGemini } from './fake-gemini';
import { seed, workspace } from './seed';

const prefs = (page: Page, p: object) => page.addInitScript((v) => localStorage.getItem('dtp-device-prefs') ?? localStorage.setItem('dtp-device-prefs', v), JSON.stringify({ autoAi: 'off', ...p }));
let errors: string[];
test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test('a folder with subfolders is added, and its names say where things belong', async ({ page }, info) => {
  await prefs(page, {});
  await installFakeGemini(page);
  await seed(page);
  const dir = info.outputPath('Teaching');
  mkdirSync(`${dir}/Year 1/PHA 113/Textbooks`, { recursive: true });
  writeFileSync(`${dir}/Year 1/PHA 113/Textbooks/Stability.txt`, 'Drug stability depends on temperature, light and moisture.');
  writeFileSync(`${dir}/Reading list.txt`, 'Some general advice on reading for students.');
  writeFileSync(`${dir}/film.mp4`, 'x');
  await page.goto('/#/');
  await page.locator('input[webkitdirectory]').first().setInputFiles(dir);
  await expect(page.getByText('2 documents found; 1 file of other kinds left out')).toBeVisible();
  await expect(page.getByText('Teaching/Year 1/PHA 113/Textbooks/')).toBeVisible();
  await page.goto('/#/library');
  await expect(page.getByText('Teaching/Year 1/PHA 113/Textbooks', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear list' }).click();
  await page.locator('main').getByLabel('Course unit', { exact: true }).selectOption({ label: 'PHA 113 · Pharmaceutical Chemistry I' });
  await expect(page.locator('main').getByText('Stability', { exact: false }).first()).toBeVisible();
  await expect(page.locator('main').getByText('Reading list')).toHaveCount(0);
});

test('a shared Google Drive folder is brought into the library', async ({ page }) => {
  await prefs(page, {});
  await installFakeGemini(page);
  await seed(page);
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  let allowed = false;
  await page.route('https://www.googleapis.com/drive/v3/files**', (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body, headers: cors });
    if (!allowed) return json({ error: { message: 'Requests are blocked.', details: [{ reason: 'API_KEY_SERVICE_BLOCKED' }] } }, 403);
    if (url.searchParams.get('alt') === 'media') return route.fulfill({ body: 'Tonicity of eye drops matters.', contentType: 'text/plain', headers: cors });
    if (url.pathname.endsWith('/files')) return json({ files: [{ id: 'file11111111', name: 'Eye drops.txt', mimeType: 'text/plain', size: '30' }] });
    return json({ id: 'folder111111', name: 'Shared books', mimeType: 'application/vnd.google-apps.folder' });
  });
  await page.goto('/#/library');
  await page.getByRole('button', { name: 'Google Drive' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Link to a folder or file/).fill('https://drive.google.com/drive/folders/folder111111?usp=sharing');
  await dialog.getByRole('button', { name: 'Find documents' }).click();
  await expect(dialog.getByLabel(/Google API key with the Google Drive API/)).toBeVisible();
  allowed = true;
  await dialog.getByLabel(/Google API key with the Google Drive API/).fill('drive-key');
  await dialog.getByRole('button', { name: 'Find documents' }).click();
  await expect(page.getByText('1 document found')).toBeVisible();
  await page.goto('/#/library');
  await expect(page.getByText('Shared books', { exact: true })).toBeVisible();
});

for (const matchLibrary of ['auto', 'ask'] as const)
 test(`one click makes what is missing for a semester; suitable library documents are ${matchLibrary === 'auto' ? 'used' : 'offered first'}`, async ({ page }) => {
  await prefs(page, { matchLibrary });
  const gemini = await installFakeGemini(page);
  const text = 'Prescription writing and the prescription form. Labelling of medicines and counselling of patients.';
  await seed(page, { ...workspace, references: [...workspace.references, { ...workspace.references[1], id: 'r9', name: 'Dispensing-handbook.pdf', text, unitIds: [] }] });
  await page.goto('/#/units');
  await page.getByRole('main').getByLabel('Year', { exact: true }).selectOption('2');
  await page.getByRole('main').getByLabel('Semester', { exact: true }).selectOption('1');
  await expect(page.getByRole('heading', { name: /Semester 1 · \d+% complete/ })).toBeVisible();
  await page.getByRole('button', { name: 'Create everything' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create for Year 2 · Semester 1' });
  await dialog.getByLabel(/Reference books/).uncheck();
  await dialog.getByRole('button', { name: 'Create 8 items' }).click();
  if (matchLibrary === 'ask') {
    const question = page.getByRole('dialog', { name: 'Use these documents from your library?' });
    await expect(question.getByText('Dispensing-handbook.pdf')).toBeVisible();
    await question.getByRole('button', { name: 'Use 1 document' }).click();
  } else await expect(page.getByText('From your library: Dispensing-handbook.pdf')).toBeVisible();
  await expect.poll(() => ['plans', 'notes', 'questions', 'assessment'].map((t) => gemini.calls.filter((c) => c.task === t).length), { timeout: 20_000 }).toEqual([5, 2, 2, 3]);
  expect(gemini.calls.find((c) => c.task === 'notes')?.prompt).toContain('Dispensing-handbook.pdf');
  await page.goto('/#/units/u4');
  await page.getByText(/^\d+% complete$/).click();
  await expect(page.getByText('Lecture notes: 100% (2 of 2 topics)')).toBeVisible();
  await expect(page.getByText('Exams: 100%')).toBeVisible();
  await expect(page.getByText('Lesson plans: 100%')).toBeVisible();
});

test('the assistant shows its plan, and works in the app after a yes', async ({ page }) => {
  await prefs(page, {});
  const gemini = await installFakeGemini(page);
  await seed(page);
  await page.goto('/#/research');
  gemini.actions = [{ do: 'edit_unit', unit: 'U2', semester: 2 }, { do: 'revise_paper', paper: 'X1', instruction: 'Make it harder' }];
  const box = page.getByRole('main').getByRole('textbox').last();
  await box.fill('Move Pharmacology I to semester 2 and make its exam harder');
  await page.getByRole('main').getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Change PHA 112 · Pharmacology I: semester 2')).toBeVisible();
  expect(gemini.calls.some((c) => c.task === 'revisePaper')).toBe(false);
  expect(gemini.calls.find((c) => c.task === 'command')?.prompt).not.toContain('Nakato');
  await page.getByRole('button', { name: 'Yes, do it' }).click();
  await expect(page.getByText('Done in the app')).toBeVisible();
  await expect.poll(() => gemini.calls.filter((c) => c.task === 'revisePaper').length).toBe(1);
  await page.goto('/#/assessments/pp1');
  await expect(page.getByText(/Harder: Explain first-pass/).filter({ visible: true }).first()).toBeVisible();
  // A question is answered as before.
  await page.goto('/#/research');
  await page.getByRole('main').getByRole('textbox').last().fill('What is bioavailability?');
  await page.getByRole('main').getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('116.7 mg per dose.')).toBeVisible();
});

test('books of the curriculum: a free copy is added, for others the details', async ({ page }) => {
  await prefs(page, {});
  await installFakeGemini(page);
  await seed(page);
  const cors = { 'Access-Control-Allow-Origin': '*' };
  await page.route('https://api.openalex.org/**', (r) => r.fulfill({ json: { results: [{ display_name: 'Pharmaceutics', publication_year: 2019, authorships: [{ author: { display_name: 'M. Aulton' } }], best_oa_location: { pdf_url: 'https://books.example.org/p.txt', landing_page_url: 'https://books.example.org/p', license: 'cc-by' } }] }, headers: cors }));
  await page.route('https://archive.org/**', (r) => r.fulfill({ json: { response: { docs: [] } }, headers: cors }));
  await page.route('https://openlibrary.org/**', (r) => r.fulfill({ json: { docs: [] }, headers: cors }));
  await page.route('https://books.example.org/**', (r) => r.fulfill({ body: 'Pharmaceutics is the science of dosage form design.', contentType: 'text/plain', headers: cors }));
  await page.goto('/#/units/u0?tab=references');
  await page.getByRole('button', { name: 'Find and download' }).click();
  await expect(page.getByRole('link', { name: 'In your library' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('link', { name: 'In your library' }).click();
  await expect(page.getByRole('dialog').getByText(/CC BY/)).toBeVisible();
});

test('notes: a new reference is worked in as a proposal the tutor accepts', async ({ page }) => {
  await prefs(page, {});
  await installFakeGemini(page);
  await seed(page, { ...workspace, references: [...workspace.references, { ...workspace.references[1], id: 'r9', name: 'New-PK-review.pdf', addedAt: '2026-11-01T00:00:00.000Z' }] });
  await page.goto('/#/notes/n1');
  if (test.info().project.name === 'mobile') await page.getByText('Keep up to date').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Look for updates' }).click();
  await expect(page.getByText('New references add to these notes')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Added what is new.')).toBeVisible();
  await page.getByRole('button', { name: 'Accept the update' }).click();
  await expect(page.getByText('New references add to these notes')).toHaveCount(0);
  await expect(page.getByRole('main').getByText(/New dose advice, 2026/).first()).toBeVisible();
});

test('home shows how complete everything is, down to each unit', async ({ page }) => {
  await prefs(page, {});
  await installFakeGemini(page);
  await seed(page);
  await page.goto('/#/');
  await expect(page.getByText(/^How complete everything is: \d+%$/)).toBeVisible();
  await expect(page.getByText('Course outlines: 100% (6 of 6 units)')).toBeVisible();
  await page.getByTestId('completion-p1-1').click();
  await page.getByTestId('completion-p1-1-1').waitFor();
  await page.locator('main').getByRole('link', { name: /PHA 112 · Pharmacology I/ }).first().click();
  await expect(page).toHaveURL(/#\/units\/u1/);
});
