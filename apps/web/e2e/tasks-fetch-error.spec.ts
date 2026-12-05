import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';

test.use({ storageState: SIGNED_OUT, viewport: { width: 1280, height: 800 } });

test('failed workspace task request shows an error, and retry recovers', async ({
  page,
  baseURL,
}) => {
  const evidence = process.env.E2E_TASKS_ERROR_EVIDENCE_DIR;
  const capture = async (name: string) => {
    if (!evidence) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: join(evidence, `tasks-${name}.png`),
      style: 'nextjs-portal { display: none !important; }',
    });
  };

  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('e2e-tasks-error'), baseURL!);
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { name: 'Nothing assigned to you' })).toBeVisible({
    timeout: 30_000,
  });
  const tasks = (url: URL) =>
    url.pathname === '/api/tasks' && url.searchParams.get('view') === 'all';
  await page.route(
    tasks,
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { code: 'unavailable', message: 'Tasks are temporarily unavailable.' } },
      }),
    { times: 1 },
  );
  const failed = page.waitForResponse((res) => tasks(new URL(res.url())));
  await page.getByRole('tab', { name: 'All in workspace' }).click();
  expect((await failed).status()).toBe(503);
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('alert')).toContainText('Tasks are temporarily unavailable.');
  await expect(panel.getByTestId('tasks-empty')).toHaveCount(0);
  await capture('after');
  const recovered = page.waitForResponse((res) => tasks(new URL(res.url())));
  await panel.getByRole('button', { name: 'Try again' }).click();
  expect((await recovered).status()).toBe(200);
  await expect(panel.getByRole('heading', { name: 'No action items yet' })).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await capture('retry');
});
