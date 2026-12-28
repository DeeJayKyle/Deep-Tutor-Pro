// What AI does by itself once there is a programme (src/state/steward.ts).
import { expect, test } from '@playwright/test';
import { installFakeGemini } from './fake-gemini';

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url).pathname;

test('from one document to outlines, linked references, notes and questions, when the tutor chose everything', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.getItem('dtp-device-prefs') ?? localStorage.setItem('dtp-device-prefs', JSON.stringify({ autoAi: 'all', autoAsked: true })));
  const gemini = await installFakeGemini(page);
  gemini.noTopics = true; // the curriculum lists none, so they are suggested
  const count = (task: string) => gemini.calls.filter((c) => c.task === task).length;
  await page.goto('/#/');
  await page.locator('main input[type=file]').first().setInputFiles(fixture('curriculum.pdf'));
  await expect(page.getByText('Outlines: 3 of 3 units')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('AI has prepared your programmes')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('Notes: 8 of 8 topics')).toBeVisible();
  await expect(page.getByText('Questions: 8 of 8 topics')).toBeVisible();
  expect([count('suggest'), count('notes'), count('questions')]).toEqual([3, 8, 8]);
  // Each lecture knows its place in the unit.
  expect(gemini.calls.find((c) => c.task === 'notes' && c.prompt.includes('Topic: Pharmacokinetics'))?.prompt).toMatch(/Already taught in this unit: Principles of pharmacology\.[\s\S]*Taught later in this unit: Pharmacodynamics\./);
  await expect(page.getByText('Check 3 suggested outlines')).toBeVisible();

  // Nobody touched them, so undoing the run takes everything back.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('Undone', { exact: true })).toBeVisible();
  await page.goto('/#/notes');
  await expect(page.getByText('Pharmacokinetics')).toHaveCount(0);
  expect(errors).toEqual([]);
});
