import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { installFakeGemini } from './fake-gemini';

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url).pathname;

// Newer Chromium returns a Promise from scrollIntoView(); emulate it everywhere so
// code that leaks such return values (e.g. from an effect) fails on any browser.
test.beforeEach(async ({ page }) => {
  // What AI does by itself has tests of its own (steward.spec.ts).
  await page.addInitScript(() => localStorage.getItem('dtp-device-prefs') ?? localStorage.setItem('dtp-device-prefs', JSON.stringify({ autoAi: 'off' })));
  await page.addInitScript(() => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (...args: Parameters<typeof original>) {
      original.apply(this, args);
      return Promise.resolve() as unknown as void;
    };
  });
});

const SCREENS: [string, RegExp][] = [
  ['/', /Welcome/],
  ['/curriculum', /Curriculum/],
  ['/units', /Classes & course units/],
  ['/library', /Reference library/],
  ['/notes', /Lecture notes/],
  ['/assessments', /Exams, coursework & assignments/],
  ['/bank', /Question bank/],
  ['/students', /Students & marks/],
  ['/solve', /Deep Solve/],
  ['/research', /Tutor chat & research/],
  ['/settings', /Settings/],
];

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function importCurriculum(page: Page) {
  page.on('console', (m) => process.env.DEBUG_E2E && console.log('console:', m.text()));
  await page.goto('/#/curriculum?import=1');
  await page.locator('main input[type=file]').first().setInputFiles(fixture('curriculum.pdf'));
  await expect(page.getByText(/curriculum\.pdf — [\d,]+ characters/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Analyse with AI' }).click();
  await expect(page.getByText('Review the analysis')).toBeVisible();
  await page.getByRole('button', { name: /Create programme, classes & units/ }).click();
  await expect(page.getByRole('heading', { name: 'Year 1 Semester 1' })).toBeVisible();
}

test('every screen opens without errors on a fresh install (offline-capable)', async ({ page }) => {
  const errors = collectErrors(page);
  for (const [path, heading] of SCREENS) {
    await page.goto(`/#${path}`);
    await expect(page.locator('main h1').first()).toHaveText(heading);
  }
  expect(errors).toEqual([]);
});

test('curriculum import reads the PDF on the device and builds classes, units and contact-hour outlines', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'Covered on desktop');
  const server = await installFakeGemini(page);
  const errors = collectErrors(page);
  await importCurriculum(page);

  // The analysed text sent to the AI came from the real PDF text layer.
  const outline = server.calls.find((c) => c.task === 'outline');
  expect(outline?.prompt).toContain('CP 112 Pharmacology I');

  // Per-unit details run in the background, with each unit's own section of the document.
  await expect(page.getByText('3 topics').first()).toBeVisible({ timeout: 30_000 });
  const findCall = () => server.calls.find((c) => c.task === 'unit' && c.prompt.startsWith('Course unit: CP 211 Dispensing Practice'));
  await expect.poll(() => !!findCall()).toBe(true); // several units are read at a time
  const unitCall = findCall();
  expect(unitCall?.prompt).toContain('Labelling and counselling');

  // Classes per year are created and linked.
  await page.goto('/#/students');
  await expect(page.getByRole('heading', { name: 'Year 2 Semester 1' })).toBeVisible();

  // Outline: topics are numbered by contact hours.
  await page.goto('/#/units');
  await page.getByText('Pharmacology I', { exact: true }).click();
  await expect(page.getByText('Hours 11–35')).toBeVisible();
  expect(errors).toEqual([]);
});

test('library reads Word documents and scanned pages (OCR) offline', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'Covered on desktop');
  test.setTimeout(120_000);
  await page.goto('/#/library');
  await page.locator('input[type=file]').first().setInputFiles([fixture('pharmacokinetics-chapter.docx'), fixture('scanned-page.pdf')]);
  await expect(page.getByText('2 documents added to the library')).toBeVisible({ timeout: 100_000 });
  await page.getByRole('link', { name: 'pharmacokinetics-chapter.docx' }).click();
  await expect(page.getByLabel(/Extracted text/)).toHaveValue(/first-pass metabolism/);
  await expect(page.getByLabel(/Extracted text/)).toHaveValue(/Half-life \| Time for plasma/);
  await page.getByRole('button', { name: 'Close', exact: true }).first().click();
  await page.getByRole('link', { name: 'scanned-page.pdf' }).click();
  await expect(page.getByLabel(/Extracted text/)).toHaveValue(/vaccines/i);
});

test('Autopilot: documents dropped on any screen are read, sorted and organised', async ({ page }) => {
  test.setTimeout(90_000);
  const server = await installFakeGemini(page);
  const errors = collectErrors(page);
  await page.goto('/#/bank');
  await expect(page.getByRole('heading', { name: 'Question bank', exact: true })).toBeVisible();
  const names = ['curriculum.pdf', 'past-paper.pdf', 'pharmacokinetics-chapter.docx', 'scanned-page.pdf'];
  const data = await page.evaluateHandle((files) => {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name));
    return dt;
  }, names.map((name) => ({ name, data: readFileSync(fixture(name)).toString('base64') })));
  await page.dispatchEvent('main', 'dragenter', { dataTransfer: data });
  await expect(page.getByText('Drop for Autopilot')).toBeVisible();
  await page.dispatchEvent('main', 'drop', { dataTransfer: data });

  await expect(page.getByRole('heading', { name: /Autopilot finished/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Certificate in Pharmacy: 3 course units/)).toBeVisible();
  await expect(page.getByText(/Exam format saved/)).toBeVisible();
  // The scan was read by the built-in reader, not the reserve.
  expect(await page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('/vendor/tesseract/')))).toBe(false);

  // One tap goes on to draft notes for every topic.
  await page.getByRole('button', { name: /Write draft notes for 8 topics/ }).click();
  await page.getByRole('button', { name: 'Write notes', exact: true }).click();
  await expect.poll(() => server.calls.filter((c) => c.task === 'notes').length, { timeout: 30_000 }).toBe(8);

  // Undo keeps the programme that now has notes, and says so.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText(/Undone, except Certificate in Pharmacy/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('lecture notes are generated per topic, edited, and exported to Word, PDF and PowerPoint', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'Covered on desktop');
  await installFakeGemini(page);
  await importCurriculum(page);
  await expect(page.getByText('3 topics').first()).toBeVisible({ timeout: 30_000 });
  await page.goto('/#/units');
  await page.getByText('Pharmacology I', { exact: true }).click();
  await page.getByRole('tab', { name: /Lecture notes/ }).click();
  await page.getByRole('button', { name: /Generate missing \(3\)/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open' })).toHaveCount(3, { timeout: 30_000 });
  await page.getByRole('link', { name: 'Open' }).nth(1).click();
  await expect(page.locator('#sec-pharmacokinetics')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Contact hour 11: Introduction' })).toBeVisible();

  for (const [button, ext, magic] of [
    ['Word', 'docx', 'PK'],
    ['PDF', 'pdf', '%PDF'],
    ['PowerPoint', 'pptx', 'PK'],
  ] as const) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: button, exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${ext}$`));
    if (process.env.SAVE_EXPORTS) await file.saveAs(`${process.env.SAVE_EXPORTS}/notes.${ext}`);
    const bytes = readFileSync((await file.path())!);
    expect(bytes.subarray(0, magic.length).toString('latin1')).toBe(magic);
  }

  // AI edit with undo.
  await page.getByLabel('AI instruction').fill('Add an example');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('heading', { name: 'Added by AI' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo AI edit' }).click();
  await expect(page.getByRole('heading', { name: 'Added by AI' })).toHaveCount(0);
});

test('exams follow a reference paper format and export with a marking scheme', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile', 'Covered on desktop');
  const server = await installFakeGemini(page);
  await importCurriculum(page);
  await expect(page.getByText('3 topics').first()).toBeVisible({ timeout: 30_000 });
  await page.goto('/#/assessments/new');
  await page.getByLabel('Course unit').selectOption({ label: 'CP 112 · Pharmacology I' });
  await page.locator('input[type=file]').first().setInputFiles(fixture('past-paper.pdf'));
  await expect(page.getByText(/Format saved: 2 sections, 42 marks/)).toBeVisible({ timeout: 30_000 });
  // Untick one topic: only the chosen topics are sent.
  await page.getByLabel('Principles of pharmacology (10 h, hours 1–10)').uncheck();
  await page.getByRole('button', { name: 'Write the paper' }).click();
  await expect(page.getByText('42 marks', { exact: true })).toBeVisible({ timeout: 30_000 });
  const call = server.calls.find((c) => c.task === 'assessment')!.prompt;
  expect(call).toContain('- Pharmacokinetics (25 h)');
  expect(call).toContain('- Pharmacodynamics (25 h)');
  expect(call).not.toContain('- Principles of pharmacology (10 h)');
  expect(call).toContain('Follow this reference style: Formal wording');

  const download = page.waitForEvent('download');
  await page.locator('aside').getByRole('button', { name: 'Word' }).nth(1).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/marking-scheme\.docx$/);
  if (process.env.SAVE_EXPORTS) await file.saveAs(`${process.env.SAVE_EXPORTS}/scheme.docx`);

  // Questions went to the bank too.
  await page.goto('/#/bank');
  await expect(page.getByText('5 questions', { exact: true })).toBeVisible();
});

test('students: biodata, marks with weighted grades, persistence after reload', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/#/students');
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.getByRole('button', { name: 'Add student' }).first().click();
  await page.getByLabel('Registration number').fill('CP/2026/001');
  await page.getByLabel('First name').fill('Amina');
  await page.getByLabel('Last name / surname').fill('Nakato');
  await page.getByLabel('Last name / surname').press('Tab');
  await page.getByLabel('Gender').selectOption('Female');
  await expect(page.locator('main h1')).toHaveText('Amina Nakato');

  // A course unit for Year 1 so marks can be entered.
  await page.goto('/#/units?add=1');
  await expect(page.locator('main h1')).toHaveText('New course unit');
  await page.goto('/#/students');
  await page.getByRole('link', { name: 'Marks', exact: true }).first().click();
  await page.getByLabel('CAT 1 for Amina Nakato').fill('80');
  await page.getByLabel('CAT 2 for Amina Nakato').fill('70');
  await page.getByLabel('Assignment for Amina Nakato').fill('90');
  await page.getByLabel('End of semester exam for Amina Nakato').fill('60');
  await page.getByLabel('End of semester exam for Amina Nakato').press('Tab');
  // 80*.15 + 70*.15 + 90*.10 + 60*.60 = 67.5 → B
  await expect(page.getByRole('cell', { name: '67.5' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'B', exact: true })).toBeVisible();
  // Validation: above the maximum is refused.
  await page.getByLabel('CAT 1 for Amina Nakato').fill('120');
  await page.getByLabel('CAT 1 for Amina Nakato').press('Tab');
  await expect(page.getByText('Maximum is 100')).toBeVisible();

  await page.waitForTimeout(600); // let the debounced save finish
  await page.reload();
  await expect(page.getByLabel('CAT 1 for Amina Nakato')).toHaveValue('80');
  await expect(page.getByRole('cell', { name: '67.5' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Deep Solve answers typed questions and keeps the conversation', async ({ page }) => {
  const server = await installFakeGemini(page);
  await page.goto('/#/solve');
  await page.getByLabel('Your question').fill('Calculate the dose for a 14 kg child');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('116.7 mg per dose.')).toBeVisible();
  expect(server.calls).toMatchObject([{ task: 'solve', key: 'e2e-key' }]);
  await page.reload();
  await expect(page.getByText('116.7 mg per dose.')).toBeVisible();
  await expect(page.getByText('Calculate the dose for a 14 kg child').filter({ visible: true }).first()).toBeVisible();
});

test('AI works on first start with nothing to set up, and moves on when a model is used up', async ({ page }) => {
  const gemini = await installFakeGemini(page);
  gemini.usedUp = ['gemini-3.8-flash'];
  await page.goto('/#/');
  await expect(page.getByRole('link', { name: 'AI ready' })).toBeVisible();
  await expect(page.getByText(/Sign in|account|Gemini key/)).toHaveCount(0);
  await page.goto('/#/solve');
  await page.getByLabel('Your question').fill('Explain pharmacokinetics');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('116.7 mg per dose.')).toBeVisible();
  expect(gemini.calls[0].model).toBe('gemini-3.6-flash');
});

test('a tutor can use their own Gemini key, kept after a restart, and go back', async ({ page }) => {
  const gemini = await installFakeGemini(page);
  await page.goto('/#/settings');
  await expect(page.getByText('Built in', { exact: true })).toBeVisible();
  const field = page.getByLabel(/Use your own Gemini key/);
  await field.fill('wrong');
  await page.getByRole('button', { name: 'Check and use' }).click();
  await expect(page.getByText(/Google does not accept this key/)).toBeVisible();
  await field.fill('my-key');
  await page.getByRole('button', { name: 'Check and use' }).click();
  await expect(page.getByText('Your own key', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Your own key', { exact: true })).toBeVisible();
  await page.goto('/#/solve');
  await page.getByLabel('Your question').fill('Explain pharmacokinetics');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('116.7 mg per dose.')).toBeVisible();
  expect(gemini.calls[0].key).toBe('my-key');
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Remove my key' }).click();
  await expect(page.getByText('Built in', { exact: true })).toBeVisible();
});

test('the next model answers when one does not reply', async ({ page }) => {
  const gemini = await installFakeGemini(page);
  gemini.silent = ['gemini-3.8-flash'];
  await page.clock.install();
  await page.goto('/#/solve');
  await page.getByLabel('Your question').fill('Explain pharmacokinetics');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => gemini.calls.length).toBe(1);
  await page.clock.fastForward(21_000);
  await expect(page.getByText('116.7 mg per dose.')).toBeVisible();
  expect(gemini.calls.map((c) => c.model)).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash']);
});

test('Deep Research searches the web and shows its sources', async ({ page }) => {
  const gemini = await installFakeGemini(page);
  await page.goto('/#/research/research');
  await page.getByLabel('Message').fill('Antimicrobial resistance in East Africa');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('116.7 mg per dose.')).toBeVisible();
  expect(gemini.calls[0].web).toBe(true);
  await page.getByText('Sources (1)').click();
  await expect(page.getByRole('link', { name: '1. Pharmacokinetics review' })).toHaveAttribute('href', 'https://example.org/pk');
});

test('the cloud copy of an old account is brought over once', async ({ page }) => {
  await page.route('https://tutor-companion.djrileykyle.workers.dev/api/tutorpro/**', (route) => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (route.request().url().endsWith('/auth/login')) return route.fulfill({ headers, json: { token: 't' } });
    return route.fulfill({ headers, json: { data: JSON.stringify({ units: [{ id: 'old1', code: 'OLD 101', title: 'From the cloud', year: 1 }] }) } });
  });
  await page.goto('/#/units?add=1'); // something of this device's own
  await expect(page.locator('main h1')).toHaveText('New course unit');
  await page.goto('/#/settings?tab=data');
  await page.getByLabel('Username').fill('tutor');
  await page.getByLabel('Password').fill('secret');
  await page.getByRole('button', { name: 'Bring over the copy' }).click();
  await expect(page.getByText(/^Done: 1 units/)).toBeVisible();
  await page.goto('/#/units');
  await expect(page.getByText('From the cloud', { exact: true })).toBeVisible();
  await expect(page.getByText('New course unit', { exact: true }).first()).toBeVisible();
});

test('search (Ctrl+K) jumps to a student and stays out of the way of open dialogs', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/#/students');
  await page.getByRole('button', { name: 'Add class' }).click();
  await page.getByRole('button', { name: 'Add student' }).first().click();
  await page.getByLabel('First name').fill('Amina');
  await page.getByLabel('Last name / surname').fill('Nakato');
  await page.getByLabel('Last name / surname').press('Tab');
  await expect(page.locator('main h1')).toHaveText('Amina Nakato');

  // A confirmation dialog keeps the keyboard: Ctrl+K does not open search over it.
  await page.goto('/#/students');
  await page.getByRole('link', { name: /Year 1/ }).first().click();
  await page.getByRole('tab', { name: 'Class details' }).click();
  await page.getByRole('button', { name: 'Delete class' }).click();
  const confirmDialog = page.getByRole('dialog', { name: /Delete/ });
  await expect(confirmDialog).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Search everything' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(confirmDialog).toHaveCount(0);

  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search everything' });
  await expect(search).toBeFocused();
  await search.fill('nakato');
  await expect(page.getByRole('option', { name: /Amina Nakato/ })).toBeVisible();
  await search.press('Enter');
  await expect(page.locator('main h1')).toHaveText('Amina Nakato');
  await expect(page.getByRole('dialog', { name: 'Search everything' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the Android app offers a newer release from GitHub', async ({ page }) => {
  const errors = collectErrors(page);
  await page.addInitScript(() => {
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    // Capacitor's own code, once loaded, looks for this.
    (globalThis as { androidBridge?: unknown }).androidBridge = { postMessage: () => undefined };
  });
  await page.route('https://api.github.com/repos/DeeJayKyle/Deep-Tutor-Pro/releases/latest', (route) =>
    route.fulfill({
      json: {
        tag_name: 'v99.0.0',
        html_url: 'https://github.com/DeeJayKyle/Deep-Tutor-Pro/releases/tag/v99.0.0',
        assets: [{ name: 'Deep-Tutor-Pro-99.0.0-Android.apk', browser_download_url: 'https://github.com/DeeJayKyle/Deep-Tutor-Pro/releases/download/v99.0.0/Deep-Tutor-Pro-99.0.0-Android.apk' }],
      },
    }),
  );
  await page.goto('/#/');
  await expect(page.getByText('Deep Tutor Pro 99.0.0 is available.', { exact: false })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download update' })).toHaveAttribute('href', /Deep-Tutor-Pro-99\.0\.0-Android\.apk$/);
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByText('is available.', { exact: false })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('units without topics stay pending, and can get an outline suggested by AI', async ({ page }) => {
  const server = await installFakeGemini(page);
  server.noTopics = true;
  const errors = collectErrors(page);
  await importCurriculum(page);
  await expect(page.getByText(/Finished with 3 problem/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('outline pending')).toHaveCount(3);
  await expect(page.getByText(/lists no topics for this unit/).first()).toBeVisible();

  // One unit, from its own page.
  await page.locator('main').getByRole('link', { name: /Pharmacology I/ }).click();
  await page.getByRole('button', { name: 'Suggest an outline' }).click();
  await expect(page.getByText(/suggested by AI. They are not from your curriculum/)).toBeVisible();
  await expect(page.getByRole('heading', { name: /3 topics, 60 of 60 contact hours/ })).toBeVisible();
  await page.getByRole('button', { name: 'I have checked them' }).click();
  await expect(page.getByText(/suggested by AI. They are not from your curriculum/)).toHaveCount(0);

  // The rest of the programme together.
  await page.goBack();
  await page.getByRole('button', { name: 'Suggest outlines' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Suggest outlines' }).click();
  await expect(page.getByText('suggested by AI', { exact: true })).toHaveCount(2);
  await expect(page.getByText('outline pending')).toHaveCount(0);
  expect(server.calls.filter((c) => c.task === 'suggest')).toHaveLength(3);
  expect(errors).toEqual([]);
});
