import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { collectErrors } from './helpers';

async function open(page: Page, name = 'site') {
  const data = JSON.parse(readFileSync('src/share/fixtures/' + name + '.json', 'utf8'));
  await page.addInitScript((s) => {
    if (sessionStorage.seeded) return;
    sessionStorage.seeded = '1';
    localStorage.setItem('gtnh-planner:mode', 'site');
    localStorage.setItem('gtnh-planner:site:v1', JSON.stringify(s));
  }, data);
  await page.goto('/');
  await expect(page.getByTestId('site-stats')).toContainText('connected');
}
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('gtnh-planner:site:v1')!));
test('protects the tower, restores it, and tracks installed layers independently', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page);
  await page.getByTestId('site-outline').getByTestId('site-group').first().click();
  await page.getByTestId('site-group-tabs-placement').click();
  const menu = page.getByTestId('group-lock');
  await menu.selectOption('built');
  await expect.poll(async () => (await saved(page)).groups[0].lock?.mode).toBe('built');
  await expect(page.getByTestId('site-group-rotate')).toBeDisabled();
  await page.getByTestId('site-undo').click();
  await expect(menu).toHaveValue('free');
  await page.getByTestId('site-redo').click();
  await expect(menu).toHaveValue('built');
  await page.getByTestId('blocks-toggle').click();
  await page.getByTestId('build-layers').click();
  await page.getByTestId('install-layer').click();
  await expect(page.getByTestId('installed')).toHaveText(/([1-9]\d*) \/ \1 installed/);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('review-dialog')).toHaveCount(0);
  await expect.poll(async () => (await saved(page)).v).toBe(2);
  await page.reload();
  await page.getByTestId('blocks-toggle').click();
  await page.getByTestId('build-layers').click();
  await expect(page.getByTestId('installed')).toHaveText(/([1-9]\d*) \/ \1 installed/);
  await page.setViewportSize({ width: 390, height: 790 });
  await page.getByTestId('build-y').selectOption({ index: 1 });
  await expect(page.getByTestId('installed')).toHaveText(/^0 /);
  expect(errors).toEqual([]);
});
test('Smart Fix proposes an oil template repair and Undo restores all assignments', async ({ page }) => {
  test.setTimeout(65000);
  const errors = collectErrors(page);
  await open(page, 'user-oil-2crackers');
  const before = await saved(page);
  await page.getByTestId('site-panel-toggle').click();
  const fix = page.getByRole('button', { name: 'Smart Fix' }).first();
  await fix.click();
  await expect(page.getByTestId('review-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('review-dialog')).toHaveCount(0);
  await fix.click();
  await page.getByTestId('apply-fix').first().click({ timeout: 30000 });
  await expect.poll(async () => (await saved(page)).groups).not.toEqual(before.groups);
  await page.getByTestId('site-undo').click();
  await expect.poll(async () => (await saved(page)).groups).toEqual(before.groups);
  expect(errors).toEqual([]);
});
test('failed Optimize leaves the furnace where the user placed it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('gtnh-planner:mode', 'site');
    localStorage.setItem(
      'gtnh-planner:site:v1',
      JSON.stringify({
        kind: 'site',
        v: 1,
        size: [8, 8],
        corridor: 2,
        groups: [
          {
            id: 'g1',
            multiblockId: 'electric-blast-furnace',
            count: 1,
            limits: { x: null, y: 1, z: null },
            origin: [1, 1],
            rotation: 0,
            enabledHatches: ['maintenance', 'energy', 'muffler'],
          },
        ],
        resources: {},
        colors: {},
        links: [],
        ports: [],
      }),
    );
  });
  await page.goto('/');
  await page.getByTestId('site-optimize').click();
  await expect(page.getByText(/needs 9 × 7/)).toBeVisible();
  await expect(page.getByTestId('site-undo')).toBeDisabled();
  expect((await saved(page)).groups[0].origin).toEqual([1, 1]);
});
