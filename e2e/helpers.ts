import { test, type Page } from '@playwright/test';

export function collectErrors(page: Page, { warnings = false } = {}): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || (warnings && message.type() === 'warning')) errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

export async function startWithCleanPlan(page: Page): Promise<void> {
  // Preserve changes when a test reloads the page.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e-cleared')) {
      localStorage.clear();
      sessionStorage.setItem('e2e-cleared', '1');
    }
  });
}

export async function capture(page: Page, name: string): Promise<void> {
  const info = test.info();
  const path = info.config.updateSnapshots === 'all' ? `e2e/screenshots/${name}` : info.outputPath(name);
  await page.screenshot({ path });
}
