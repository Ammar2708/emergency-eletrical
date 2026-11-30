import { expect, test } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cameraFixtures, cameraPhoto } from '../helpers/cameraFixtures';
import { taskFixtures, TASK_ID } from '../helpers/taskFixtures';

test('exported web build captures live JPEG under CSP and never creates a file input', async ({ page }) => {
  for (const bundle of readdirSync('dist/_expo/static/js/web').filter((name) => name.endsWith('.js'))) {
    const source = readFileSync(join('dist/_expo/static/js/web', bundle), 'utf8');
    expect(source, bundle).not.toMatch(/launchImageLibraryAsync|expo-image-picker|type\s*:\s*["']file["']/);
  }
  await cameraFixtures(page);
  await page.addInitScript(() => {
    const probe = { fileInputSeen: false }; Object.assign(window, { photoBuildProbe: probe });
    const scan = () => { if (document.querySelector('input[type="file"]')) probe.fileInputSeen = true; };
    new MutationObserver(scan).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['type'] });
  });
  const fixture = await taskFixtures(page, 'employee'); fixture.state.tasks[0].status = 'in_progress';
  await fixture.signIn(); await page.goto(`/my-tasks/${TASK_ID}`);
  await cameraPhoto(page, 'BEFORE');
  await expect(page.getByText('BEFORE photo saved.', { exact: true })).toBeVisible();
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { photoBuildProbe: { fileInputSeen: boolean } }).photoBuildProbe.fileInputSeen)).toBe(false);
  expect(fixture.calls('upload')[0].headers['content-type']).toBe('image/jpeg');
});
