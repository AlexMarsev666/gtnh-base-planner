import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

for (const fallback of [false, true])
  test(`Optimize completes the user (4) plan through ${fallback ? 'fallback' : 'worker'}`, async ({
    page,
  }) => {
    test.setTimeout(60000);
    const reference = JSON.parse(readFileSync('docs/fixtures/optimizer-regression-user-04.json', 'utf8'));
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(
      ({ reference, fallback }) => {
        if (fallback)
          window.Worker = class {
            constructor() {
              throw new Error('Worker blocked by test');
            }
          } as unknown as typeof Worker;
        localStorage.clear();
        localStorage.setItem('gtnh-planner:mode', 'site');
        localStorage.setItem('gtnh-planner:below', '0');
        localStorage.setItem('gtnh-planner:site:v1', JSON.stringify(reference));
      },
      { reference, fallback },
    );
    await page.goto('/');
    await page.getByTestId('site-panel-toggle').click();
    await page.getByTestId('site-optimize').click();
    await expect(page.getByRole('status')).toContainText(/Optimized: 661 → \d+ pipe and cable blocks/, {
      timeout: 45000,
    });
    await expect(page.getByTestId('site-stats')).toHaveAttribute('aria-busy', 'false');
    const result = await page.evaluate(() => JSON.parse(localStorage.getItem('gtnh-planner:site:v1')!));
    expect(result.groups.map((g: { origin: number[] }) => g.origin)).not.toEqual(
      reference.groups.map((g: { origin: number[] }) => g.origin),
    );
    expect(result.links).toEqual(reference.links);
    expect(result.resources).toEqual(reference.resources);
    expect(result.groups[8].resourceBindings).toEqual(reference.groups[8].resourceBindings);
    await expect(page.getByTestId('site-undo')).toBeEnabled();
    await page.getByTestId('site-undo').click();
    await expect
      .poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('gtnh-planner:site:v1')!).groups))
      .toEqual(reference.groups);
    expect(errors).toEqual([]);
  });
