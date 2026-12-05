import { join } from 'node:path';

import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1040, height: 540 }, colorScheme: 'light' });

test('a profile load failure shows plain copy and Try again reloads the profile', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('oat-theme', 'light'));
  await page.route('**/api/profile', (route) =>
    route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service Unavailable' }),
  );
  await page.goto('/settings/profile');

  const content = page.getByTestId('settings-content');
  const alert = content.getByRole('alert');
  await expect(alert).toBeVisible();
  const evidence = process.env.E2E_SETTINGS_LOAD_ERROR_EVIDENCE_DIR;
  if (evidence) {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: join(evidence, 'settings-load-error.png'),
      style: 'nextjs-portal { display: none !important; }',
    });
  }
  await expect(alert).toContainText('Couldn’t load these settings.');
  await expect(alert).not.toContainText('Oat request failed (503).');

  await page.unroute('**/api/profile');
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(content.getByLabel('Name', { exact: true })).toBeVisible();
  await expect(alert).toHaveCount(0);
});
