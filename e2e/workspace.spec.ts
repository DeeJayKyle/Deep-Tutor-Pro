// The workspace itself: keyboard, drag and drop, menus, panes and approval, on a filled workspace.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { seed, workspace } from './seed';

const phone = () => test.info().project.name === 'mobile';
const cell = (page: Page, component: string, student: string) => page.getByLabel(`${component} for ${student}`);

async function paste(target: Locator, text: string) {
  await target.evaluate((el, data) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', data);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

async function drag(page: Page, from: Locator, to: Locator, where: 'above' | 'below' = 'above') {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 20, a.y + 20);
  const b = (await to.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + (where === 'above' ? 4 : b.height - 4), { steps: 5 });
  await page.mouse.up();
}

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.getItem('dtp-device-prefs') ?? localStorage.setItem('dtp-device-prefs', JSON.stringify({ autoAi: 'off' })));
  await seed(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test('marks sheet: arrow keys, Enter, Escape, Excel paste, undo and redo', async ({ page }) => {
  test.skip(phone(), 'Covered on desktop');
  await page.goto('/#/students/class/c1/marks?unit=u0');
  await expect(page.getByText('Saved on this device')).toBeVisible();
  // Alphabetical by surname: Achieng, Akello, Atim, …
  const first = cell(page, 'CAT 1', 'Grace Achieng');
  await first.click();
  await page.keyboard.type('61');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'CAT 1', 'Joan Akello')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(cell(page, 'CAT 2', 'Joan Akello')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(cell(page, 'CAT 2', 'Grace Achieng')).toBeFocused();
  await page.keyboard.type('99');
  await page.keyboard.press('Escape');
  await expect(cell(page, 'CAT 2', 'Grace Achieng')).toHaveValue('');

  await first.focus();
  await paste(first, '70\t80\r\n\t65\r\n120\tabc\r\n');
  await expect(first).toHaveValue('70');
  await expect(cell(page, 'CAT 1', 'Joan Akello')).toHaveValue('');
  await expect(cell(page, 'CAT 2', 'Joan Akello')).toHaveValue('65');
  await expect(cell(page, 'CAT 1', 'Hope Atim')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('3 marks pasted · 2 cells refused (shown in red)')).toBeVisible();

  await page.keyboard.press('Control+z');
  await expect(first).toHaveValue('61');
  await expect(cell(page, 'CAT 2', 'Joan Akello')).toHaveValue('');
  await page.keyboard.press('Control+y');
  await expect(first).toHaveValue('70');

  // Missing marks are listed (one of the twelve students has left) before anything leaves the app.
  await page.getByRole('button', { name: 'Export Excel' }).click();
  await expect(page.getByRole('dialog', { name: 'Check the marks first' })).toContainText('Missing marks (11 students)');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Continue anyway' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);

  await page.waitForTimeout(600);
  await page.reload();
  await expect(cell(page, 'CAT 1', 'Grace Achieng')).toHaveValue('70');
});

test('dragging a topic recalculates the contact hours', async ({ page }) => {
  test.skip(phone(), 'Covered on desktop');
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto('/#/units/u1');
  await expect(page.getByText('Hours 1–10', { exact: true })).toBeVisible();
  await drag(page, page.getByTestId('drag-topic-3'), page.getByLabel('Topic 1 title').locator('xpath=ancestor::li'));
  await expect(page.getByLabel('Topic 1 title')).toHaveValue('Pharmacodynamics');
  await expect(page.getByText('Hours 1–25', { exact: true })).toBeVisible();
  await expect(page.getByText('Hours 26–35', { exact: true })).toBeVisible();
  // The notes of the moved topics follow.
  await page.goto('/#/units/u1?tab=notes');
  await page.getByRole('link', { name: 'Open' }).first().click();
  await expect(page.locator('main').getByText('Hours 1–25')).toBeVisible();
});

test('papers: bank questions are dragged in, versions A and B keep their schemes right, approval locks', async ({ page }) => {
  test.skip(phone(), 'Covered on desktop');
  await page.goto('/#/assessments/pp1');
  const sections = page.locator('[data-drop-zone]');
  await expect(sections.first().locator('[data-drop-item]').first()).toBeVisible();
  const count = await sections.first().locator('[data-drop-item]').count();
  const bank = page.locator('section', { has: page.getByRole('heading', { name: 'Drag from the question bank' }) });
  await drag(page, bank.getByTestId('drag-question').first(), sections.first().locator('[data-drop-item]').first());
  await expect(sections.first().locator('[data-drop-item]')).toHaveCount(count + 1);

  // Right-click menu of a question.
  await sections.first().locator('[data-drop-item]').first().click({ button: 'right', position: { x: 200, y: 8 } });
  await page.getByRole('menuitem', { name: 'Delete question' }).click();
  await expect(sections.first().locator('[data-drop-item]')).toHaveCount(count);

  await page.getByRole('button', { name: 'Versions A & B' }).click();
  await expect(page.getByLabel('Paper title')).toHaveValue(/\(Version B\)$/);
  await expect(page.getByRole('link', { name: /\(Version A\)$/ }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Approve as final' }).click();
  const anyway = page.getByRole('button', { name: 'Approve anyway' });
  if (await anyway.isVisible()) await anyway.click();
  await expect(page.getByText('Lecturer Approved')).toBeVisible();
  await expect(page.getByLabel('Paper title')).toHaveCount(0);
  await expect(page.getByLabel('Time allowed')).toBeDisabled();
  await page.getByRole('button', { name: 'Unlock to edit' }).click();
  await expect(page.getByLabel('Time allowed')).toBeEnabled();
});

test('approved notes are locked, and source tags preview the passage', async ({ page }) => {
  test.skip(phone(), 'Covered on desktop');
  await page.goto('/#/notes/n1');
  const bar = page.locator('nav[aria-label="Breadcrumb"]').locator('..');
  await expect(bar.getByText('Draft to check')).toBeVisible();
  await page.locator('main .src-tag a').first().hover();
  await expect(page.getByRole('tooltip')).toContainText(workspace.references[0].name);
  await page.mouse.move(0, 0);
  await page.getByRole('button', { name: 'Approve as final' }).click();
  const anyway = page.getByRole('button', { name: 'Approve anyway' });
  if (await anyway.isVisible()) await anyway.click();
  await expect(bar.getByText('Lecturer Approved')).toBeVisible();
  await expect(page.getByLabel('Note text')).toHaveCount(0);
  await page.getByRole('button', { name: 'Unlock to edit' }).click();
  await expect(page.getByLabel('Note text')).toBeVisible();
});

test('unit tree, breadcrumbs, Alt+arrows, the palette and the questions pane', async ({ page }) => {
  test.skip(phone(), 'Covered on desktop');
  await page.goto('/#/units/u1');
  const tree = page.getByRole('complementary', { name: 'Curriculum tree' });
  await tree.getByRole('link', { name: /Pharmacokinetics/ }).click();
  await expect(page).toHaveURL(/#\/notes\/n1$/);
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'PHA 112 · Pharmacology I' }).click();
  await expect(page).toHaveURL(/#\/units\/u1$/);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page).toHaveURL(/#\/notes\/n1$/);
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page).toHaveURL(/#\/units\/u1$/);

  await tree.getByRole('link', { name: 'PHA 112 · Pharmacology I' }).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'PHA 112 · Pharmacology I' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/tab=notes/);

  const palette = async (text: string) => {
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Search everything' }).fill(text);
    await page.keyboard.press('Enter');
  };
  await palette('PHA/2026/005');
  await expect(page.locator('main h1')).toHaveText('Esther Namuli');
  await palette('light look');
  await expect(page.locator('html')).toHaveClass(/light/);
  await palette('compact');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await page.goto('/#/units/u1');
  await palette('sources and questions');
  const inspector = page.getByRole('complementary', { name: 'Sources and questions' });
  await inspector.getByLabel('Search inside these documents').fill('drug');
  await expect(inspector.locator('mark').first()).toBeVisible();
});

test('phones get tabs and a camera button instead of panes', async ({ page }) => {
  test.skip(!phone(), 'Phone layout');
  await page.goto('/#/units/u1');
  await expect(page.getByRole('navigation', { name: 'Quick' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Curriculum tree' })).toHaveCount(0);
  await page.locator('input[capture="environment"]').setInputFiles({ name: 'q.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await page.getByRole('button', { name: 'Solve or mark it' }).click();
  await expect(page).toHaveURL(/#\/solve/);
  await expect(page.locator('main').getByRole('img', { name: 'q.png' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take a photo' })).toHaveCount(1); // Deep Solve’s own, not two
});
