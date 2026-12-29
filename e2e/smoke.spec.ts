import { expect, test } from '@playwright/test';
import { collectErrors } from './helpers';

test('app loads without console errors', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await expect(page.getByTestId('scene')).toBeVisible();
  await expect(page.getByText('Coke Oven', { exact: false }).first()).toBeVisible();
  expect(errors).toEqual([]);
});
