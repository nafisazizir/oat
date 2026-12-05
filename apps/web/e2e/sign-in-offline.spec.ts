import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { SIGNED_OUT } from './auth-helpers';
import { expect, test } from './fixtures';

test.use({ allowConsoleErrors: true, viewport: { width: 1440, height: 900 } });

async function attemptOffline(page: Page, button: Locator, endpoint: string) {
  await expect(button).toBeEnabled();
  await page.context().setOffline(true);
  const [failure] = await Promise.all([
    page.waitForEvent('requestfailed', (request) => new URL(request.url()).pathname === endpoint),
    button.click(),
  ]);
  expect(failure.failure()?.errorText).toBe('net::ERR_INTERNET_DISCONNECTED');
  await page.context().setOffline(false);
}

async function captureEvidence(page: Page, name: string) {
  const dir = process.env.E2E_SIGN_IN_EVIDENCE_DIR;
  if (dir) {
    await page.screenshot({
      path: join(dir, `${name}.png`),
      style: 'nextjs-portal { display: none !important; }',
    });
  }
}

test.describe('Google sign-in', () => {
  test.use({ storageState: SIGNED_OUT });

  test('restores sign-in options after reconnecting', async ({ page }) => {
    await page.goto('/sign-in');
    const google = page.getByRole('button', { name: 'Continue with Google' });
    const email = page.getByRole('button', { name: 'Email me a sign-in link' });
    await attemptOffline(page, google, '/api/auth/sign-in/social');
    try {
      await expect(google).toBeEnabled();
      await expect(email).toBeEnabled();
      await expect(page.getByRole('textbox', { name: 'Work email' })).toBeEnabled();
      await expect(page.getByRole('status')).toHaveText(
        'Couldn’t reach Oat. Check your connection and try again.',
      );
    } finally {
      await captureEvidence(page, 'google-sign-in-offline');
    }
    await google.click();
    await expect(page).toHaveURL(/localhost:18089\/google\/authorize/);
  });
});

test('desktop handoff restores sign-in options after reconnecting', async ({ page }) => {
  const state = randomBytes(32).toString('base64url');
  const challenge = randomBytes(32).toString('base64url');
  await page.goto(`/desktop/sign-in?state=${state}&challenge=${challenge}`);
  const openApp = page.getByRole('button', { name: 'Continue to the app' });
  const switchAccount = page.getByRole('button', { name: 'Use a different account' });
  await attemptOffline(page, openApp, '/api/auth/desktop/code');
  try {
    await expect(openApp).toBeEnabled();
    await expect(switchAccount).toBeEnabled();
    await expect(page.getByRole('status')).toHaveText(
      'Couldn’t reach Oat. Check your connection and try again.',
    );
  } finally {
    await captureEvidence(page, 'desktop-handoff-offline');
  }
  await openApp.click();
  await expect(page.getByRole('heading', { name: 'Back to the app' })).toBeVisible();
});
