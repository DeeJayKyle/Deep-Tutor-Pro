import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { seed, workspace } from './seed';

const accessible = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);

test('timetable: a weekly lesson shows its topics, moves on after a holiday, and is on Home', async ({ page }) => {
  await seed(page);
  await page.goto('/#/timetable');
  await page.getByRole('button', { name: 'Add lesson' }).click();
  const form = page.getByRole('dialog');
  await form.getByRole('button', { name: 'Save lesson' }).click();
  await expect(form.getByRole('alert')).toHaveText('Choose the course unit.');
  await form.getByLabel('Course unit').selectOption({ label: 'PHA 112 · Pharmacology I' });
  // Today, so that it is among the next lessons whatever day the test runs.
  const [day, date] = await page.evaluate(() => {
    const d = new Date();
    return [String(d.getDay() || 7), `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`];
  });
  await form.getByLabel('Day').selectOption(day);
  await form.getByLabel('Room').fill('Lab 2');
  await form.getByLabel('Semester starts').fill(date);
  await form.getByRole('button', { name: 'Save lesson' }).click();
  const main = page.locator('main');
  await expect(main.getByText('Lab 2')).toBeVisible();
  await expect(main.getByRole('link', { name: 'Principles of pharmacology' })).toBeVisible();
  await expect(main.getByText('Notes ready')).toBeVisible();
  await accessible(page);
  await page.goto('/#/');
  await expect(page.getByRole('region', { name: 'Your next lessons' }).getByText(/Today, 08:00–10:00 · Lab 2/)).toBeVisible();
  await page.goto('/#/timetable');
  await main.getByRole('button', { name: 'No lesson on this day' }).click();
  await expect(main.getByText('no lesson', { exact: false }).first()).toBeVisible();
  await main.getByRole('button', { name: 'Week after' }).click();
  await expect(main.getByRole('link', { name: 'Principles of pharmacology' })).toBeVisible();
  await page.reload();
  await page.goto('/#/timetable');
  await expect(main.getByRole('button', { name: 'Give it after all' })).toBeVisible();
});

test('PIN: locks the account at the start, and the recovery code opens it', async ({ page }) => {
  await seed(page);
  await page.goto('/#/settings?tab=accounts');
  await page.getByLabel('New PIN').fill('4821');
  await page.getByLabel('Repeat it').fill('4821');
  await page.getByRole('button', { name: 'Protect this account' }).click();
  const code = (await page.getByTestId('recovery-code').textContent())!;
  await page.getByRole('button', { name: 'I have written it down' }).click();
  await page.getByRole('button', { name: 'Lock now' }).click();
  await expect(page.getByLabel('PIN', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeHidden();
  await page.getByLabel('PIN', { exact: true }).fill('4821');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

  await page.goto('/#/students');
  await page.reload();
  const pin = page.getByLabel('PIN', { exact: true });
  await expect(pin).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Nakato');
  await expect(page.locator('#splash')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await accessible(page);
  await pin.fill('0000');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('This is not the PIN of this account.');
  await page.getByRole('button', { name: 'Forgotten PIN' }).click();
  await page.getByLabel('PIN or recovery code').fill(code);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('main h1')).toBeVisible();
  await page.goto('/#/settings?tab=accounts');
  await expect(page.getByRole('button', { name: 'Protect this account' })).toBeVisible();
});

test('PIN: an open question cannot be seen or answered while the account is locked', async ({ page }) => {
  await seed(page);
  await page.clock.install();
  await page.goto('/#/settings?tab=accounts');
  await page.getByLabel('New PIN').fill('4821');
  await page.getByLabel('Repeat it').fill('4821');
  await page.getByRole('button', { name: 'Protect this account' }).click();
  await page.getByRole('button', { name: 'I have written it down' }).click();
  await page.goto('/#/timetable');
  await page.getByRole('button', { name: 'Add lesson' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.clock.fastForward('16:00');
  await expect(page.getByLabel('PIN', { exact: true })).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByLabel('PIN', { exact: true }).fill('4821');
  await page.keyboard.press('Enter');
  // What was open is still there.
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('a course goes to a colleague as a file, without students', async ({ page, browser }) => {
  await seed(page);
  await page.goto('/#/share');
  await page.getByLabel('Year', { exact: true }).selectOption('1');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save as a file' }).click();
  const path = await (await download).path();
  expect(readFileSync(path, 'utf8')).not.toMatch(/Nakato|DIP\/PHA\/2026|Clearance is the volume/);
  await accessible(page);
  const other = await (await browser.newContext()).newPage();
  await other.goto('/#/share');
  await other.locator('input[type=file][accept*=json]').first().setInputFiles({ name: 'course.json', mimeType: 'application/json', buffer: readFileSync(path) });
  await expect(other.getByRole('dialog').getByText('from Mr. Kyle')).toBeVisible();
  await other.getByRole('button', { name: 'Add to my courses' }).click();
  await expect(other.getByText(/items added/)).toBeVisible();
  await other.goto('/#/units');
  await expect(other.getByText('Pharmacology I').first()).toBeVisible();
  await expect(other.getByText('Dispensing Practice')).toHaveCount(0);
  await other.context().close();
});

test('Home asks for a backup, and stops once there is one', async ({ page }) => {
  await seed(page, workspace);
  await page.goto('/');
  await page.getByRole('link', { name: /Save a backup/ }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save backup' }).click();
  await download;
  await expect(page.getByText(/^Last backup on/)).toBeVisible();
  await page.goto('/#/');
  await expect(page.locator('main h1')).toHaveText(/Welcome back/);
  await expect(page.getByRole('link', { name: /Save a backup/ })).toHaveCount(0);
});
