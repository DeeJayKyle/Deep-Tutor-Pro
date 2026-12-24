// Design-review screenshots (run with SHOTS=<dir>); skipped in normal test runs.
import { test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { writeFileSync } from 'node:fs';
import { seed, workspace } from './seed';

const OUT = process.env.SHOTS;
test.skip(!OUT, 'Set SHOTS=<dir> to capture design-review screenshots');

const SCREENS: [string, string][] = [
  ['home', '/'],
  ['curriculum', '/curriculum'],
  ['programme', '/programmes/p1'],
  ['units', '/units'],
  ['unit-outline', '/units/u1'],
  ['unit-notes', '/units/u1?tab=notes'],
  ['library', '/library'],
  ['notes', '/notes'],
  ['note-editor', '/notes/n1'],
  ['assessments', '/assessments'],
  ['assessment-new', '/assessments/new?unit=u1'],
  ['paper', '/assessments/pp1'],
  ['bank', '/bank?unit=u1'],
  ['students', '/students'],
  ['class', '/students/class/c1'],
  ['marks', '/students/class/c1/marks?unit=u1'],
  ['student', '/students/s0'],
  ['solve', '/solve/ch1'],
  ['research', '/research'],
  ['settings', '/settings?tab=grading'],
  ['settings-ai', '/settings?tab=ai'],
];

for (const theme of ['dark', 'light'] as const) {
  test(`screens ${theme}`, async ({ page }, info) => {
    test.setTimeout(180_000);
    await seed(page, { ...workspace, settings: { ...workspace.settings, theme } });
    const report: Record<string, unknown> = {};
    for (const [name, path] of SCREENS) {
      await page.goto(`/#${path}`);
      await page.reload();
      await page.getByRole('main').getByRole('heading', { level: 1 }).first().waitFor();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/${info.project.name}-${theme}-${name}.png`, fullPage: info.project.name === 'desktop' });
      const overflow = await page.evaluate(() => {
        const w = document.documentElement.clientWidth;
        return [...document.querySelectorAll('body *')]
          .filter((el) => { const r = el.getBoundingClientRect(); return r.right > w + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed'; })
          .filter((el) => !el.closest('.overflow-x-auto, .overflow-auto'))
          .slice(0, 5)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`);
      });
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      report[name] = { overflow, violations: axe.violations.map((v) => ({ id: v.id, impact: v.impact, count: v.nodes.length, sample: v.nodes.slice(0, 2).map((n) => n.target.join(' ') + ' :: ' + n.failureSummary?.split('\n')[1]) })) };
    }
    writeFileSync(`${OUT}/audit-${info.project.name}-${theme}.json`, JSON.stringify(report, null, 1));
  });
}
