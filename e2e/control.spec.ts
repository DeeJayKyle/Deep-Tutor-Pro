// Accounts on one device, the upload queue, copies in the library, links, pausing, and typed commands.
import { expect, test, type Page } from '@playwright/test';
import { installFakeGemini } from './fake-gemini';
import { seed, workspace } from './seed';

const prefs = (page: Page, p: object = {}) => page.addInitScript((v) => localStorage.getItem('dtp-device-prefs') ?? localStorage.setItem('dtp-device-prefs', v), JSON.stringify({ autoAi: 'off', ...p }));
const text = (name: string, body: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(body) });
let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await prefs(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test('two people keep their work apart on one device', async ({ page }) => {
  await seed(page);
  await page.goto('/#/units');
  await expect(page.getByRole('main').getByText('Pharmacology I').first()).toBeVisible();
  await page.goto('/#/settings?tab=accounts');
  await page.getByLabel('Name of the new person').fill('Second tutor');
  await page.getByRole('button', { name: 'Add account' }).click();
  await page.getByRole('main').getByRole('button', { name: 'Open', exact: true }).click();
  // An empty workspace of their own: nothing of the first person, old copies included.
  await expect(page.getByRole('button', { name: 'Account: Second tutor' })).toBeVisible();
  await page.goto('/#/units');
  await expect(page.locator('main h1')).toHaveText(/Classes & course units/);
  await expect(page.getByText('Pharmacology I')).toHaveCount(0);
  await page.goto('/#/library');
  await page.locator('main input[type=file]').first().setInputFiles(text('Mine only.txt', 'Counselling of patients who take warfarin.'));
  await expect(page.getByRole('main').getByRole('link', { name: 'Mine only.txt' })).toBeVisible();
  // Back to the first: everything is there, and nothing of the second.
  await page.getByRole('button', { name: 'Account: Second tutor' }).click();
  await page.getByRole('button', { name: 'First account' }).or(page.getByRole('button', { name: 'Mr. Kyle' })).last().click();
  await expect(page.getByRole('button', { name: 'Account: Mr. Kyle' })).toBeVisible();
  await page.goto('/#/library');
  await expect(page.getByRole('main').getByText('Diploma-in-Pharmacy-Curriculum.pdf').first()).toBeVisible();
  await expect(page.getByText('Mine only.txt')).toHaveCount(0);
  // And the second person's work is still there afterwards.
  await page.getByRole('button', { name: 'Account: Mr. Kyle' }).click();
  await page.getByRole('button', { name: 'Second tutor' }).click();
  await expect(page.getByRole('button', { name: 'Account: Second tutor' })).toBeVisible();
  await page.goto('/#/library');
  await expect(page.getByRole('link', { name: 'Mine only.txt' })).toBeVisible();
});

test('documents can be paused, edited and removed while they are added; copies are not added again', async ({ page }) => {
  await installFakeGemini(page);
  await seed(page);
  // A link that is slow to answer, so that there is time to act on it.
  let release = () => undefined as void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('https://books.example.org/**', async (route) => {
    await held;
    await route.fulfill({ body: 'Suppositories melt at body temperature and release the drug.', contentType: 'text/plain', headers: { 'Access-Control-Allow-Origin': '*' } }).catch(() => undefined);
  });
  await page.goto('/#/library');
  await page.getByRole('button', { name: 'Google Drive or link' }).click();
  await page.getByRole('dialog').getByLabel(/Link to a folder or file/).fill('https://books.example.org/one.txt\nhttps://books.example.org/two.txt');
  await page.getByRole('dialog').getByRole('button', { name: 'Find documents' }).click();
  await page.getByRole('button', { name: 'Pause one.txt' }).click();
  await expect(page.getByRole('button', { name: 'Continue: one.txt' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit one.txt' }).click();
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Suppositories.txt');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Remove two.txt' }).click();
  await expect(page.getByText('two.txt')).toHaveCount(0);
  release();
  await page.getByRole('button', { name: 'Continue: Suppositories.txt' }).click();
  await expect(page.getByRole('main').getByRole('link', { name: 'Suppositories.txt' })).toBeVisible();
  await expect(page.getByText('two.txt')).toHaveCount(0);
  // The same words under another name.
  await page.locator('main input[type=file]').first().setInputFiles(text('Copy of it.txt', 'Suppositories melt at body temperature and release the drug.'));
  await page.locator('main input[type=file]').first().setInputFiles(text('Suppositories.txt', 'Suppositories melt at body temperature and release the drug.'));
  await expect(page.getByText('Already in the library').first()).toBeVisible();
});

test('a failed link says where the problem is and what to do', async ({ page }) => {
  await seed(page);
  await page.goto('/#/library');
  await page.getByRole('button', { name: 'Google Drive or link' }).click();
  await page.getByRole('dialog').getByLabel(/Link to a folder or file/).fill('https://mail.google.com/mail/u/0/#inbox/abc');
  await page.getByRole('dialog').getByRole('button', { name: 'Find documents' }).click();
  await expect(page.getByRole('dialog').getByText(/open only for the person who received it/)).toBeVisible();
});

test('typed commands: a curriculum is looked up, and work is paused and continued', async ({ page }) => {
  const gemini = await installFakeGemini(page);
  await seed(page, workspace);
  await page.goto('/#/research');
  const say = async (words: string, actions: object[]) => {
    gemini.actions = actions;
    await page.getByRole('main').getByRole('textbox').last().fill(words);
    await page.getByRole('main').getByRole('button', { name: 'Send' }).click();
    await page.getByRole('button', { name: 'Yes, do it' }).click();
  };
  await say('Look out for the Diploma in Pharmacy curriculum', [{ do: 'find_curriculum', query: 'Diploma in Pharmacy' }]);
  await page.getByRole('main').getByRole('link', { name: 'Open', exact: true }).click();
  await expect(page.getByText('Find the curriculum: Diploma in Pharmacy')).toBeVisible();
  expect(gemini.calls.some((c) => c.web && c.prompt.includes('Find the official curriculum'))).toBe(true);
  await page.goto('/#/research');
  await say('Pause everything', [{ do: 'tasks', state: 'pause' }]);
  await expect(page.getByText('Nothing was running.')).toBeVisible();
});
