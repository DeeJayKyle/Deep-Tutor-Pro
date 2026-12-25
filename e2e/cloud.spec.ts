import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { installFakeGemini } from './fake-gemini';
import { FakeSupabase } from './fake-supabase';
import { seed } from './seed';

async function connect(context: BrowserContext, server: FakeSupabase) {
  await context.route('https://cloud.example/**', async (route) => {
    const req = route.request();
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const { status, json } = server.handle(req.method(), req.url(), req.headers(), req.postData() ?? '');
    return route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: status === 204 ? '' : JSON.stringify(json) });
  });
}
const settled = (page: Page) => expect(page.getByText(/^Up to date at/)).toBeVisible({ timeout: 20_000 });

test('work follows the tutor to another device, students do not', async ({ page, browser }) => {
  const server = new FakeSupabase();
  await connect(page.context(), server);
  await seed(page);
  await page.goto('/#/settings?tab=accounts');
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.getByLabel('E-mail').fill('tutor@example.org');
  await page.getByLabel('Password', { exact: true }).fill('long enough');
  await page.getByRole('button', { name: 'Create cloud account' }).click();
  await settled(page);
  expect(server.sent.join('\n')).not.toMatch(/Nakato|DIP\/PHA\/2026|students\.example/);

  const other = await browser.newContext();
  await connect(other, server);
  const second = await other.newPage();
  await second.goto('/#/settings?tab=accounts');
  await second.getByLabel('E-mail').fill('tutor@example.org');
  await second.getByLabel('Password', { exact: true }).fill('long enough');
  await second.getByRole('button', { name: 'Sign in', exact: true }).click();
  await settled(second);
  await second.goto('/#/units');
  await expect(second.getByText('Clinical Pharmacy').first()).toBeVisible();
  await second.goto('/#/students');
  await expect(second.getByText('Nakato')).toHaveCount(0);
  // Still signed in after the app was closed and opened again.
  await second.goto('/#/settings?tab=accounts');
  await second.reload();
  await settled(second);
  await other.close();
});

test('a wrong password is explained', async ({ page }) => {
  await connect(page.context(), new FakeSupabase());
  await page.goto('/#/settings?tab=accounts');
  await page.getByLabel('E-mail').fill('tutor@example.org');
  await page.getByLabel('Password', { exact: true }).fill('nope');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('The e-mail address or the password is not right.')).toBeVisible();
});

test('Home: the assistant takes a task, semesters lead to their units, and the old account card is gone', async ({ page }) => {
  await installFakeGemini(page);
  await seed(page);
  await page.goto('/');
  const terms = page.getByRole('region', { name: 'Your semesters' });
  await expect(terms.getByRole('listitem')).toHaveCount(4);
  await terms.getByRole('link', { name: /Year 1 Semester 2/ }).click();
  await expect(page.locator('main').getByText('Pharmaceutical Chemistry I').first()).toBeVisible();
  await expect(page.locator('main').getByText('Dispensing Practice')).toHaveCount(0);
  await page.goto('/#/settings?tab=data');
  await expect(page.getByText('Backup file')).toBeVisible();
  await expect(page.getByText('Copy from your old account')).toHaveCount(0);
  await page.goto('/#/');
  await page.getByLabel('Tell the assistant what you need').fill('What is bioavailability?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.locator('main h1')).toHaveText('Assistant');
  await expect(page.locator('main').getByText('What is bioavailability?').last()).toBeVisible();
});
