import { expect, test } from '@playwright/test';

for (const kind of ['error', 'rejection']) {
  test(`production global ${kind} shows a sanitized error and retry remounts startup`, async ({ page }) => {
    await page.goto('/sign-in');
    await expect(page.getByRole('textbox', { name: 'Email', exact: true })).toBeVisible();
    await page.evaluate((kind) => {
      if (kind === 'error') setTimeout(() => { throw new Error('private-runtime-canary'); }, 0);
      else void Promise.reject(new Error('private-runtime-canary'));
    }, kind);
    await expect(page.getByRole('heading', { name: 'Unable to open the app' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('private-runtime-canary');
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Email', exact: true })).toBeVisible();
  });
}
