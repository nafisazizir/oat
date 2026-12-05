import type { Page } from '@playwright/test';

import { SIGNED_OUT, uniqueAddress } from './auth-helpers';
import { expect, test } from './fixtures';

test.use({ storageState: SIGNED_OUT, viewport: { width: 1120, height: 720 } });

const magicLinkEndpoint = '**/api/auth/sign-in/magic-link';

async function enterEmail(page: Page, email: string) {
  const submit = page.getByRole('button', { name: 'Email me a sign-in link' });
  await expect(submit).toBeEnabled();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Oat home' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: 'Work email' })).toBeFocused();
  await page.keyboard.type(email);
  await page.keyboard.press('Tab');
  await expect(submit).toBeFocused();
  await page.keyboard.press('Enter');
}

for (const theme of ['light', 'dark'] as const) {
  test(`keeps keyboard focus through both magic-link steps (${theme})`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('oat-theme', value), theme);
    await page.goto('/sign-in');
    await enterEmail(page, uniqueAddress('e2e-keyboard'));

    const heading = page.getByRole('heading', { name: 'Check your email' });
    await expect(heading).toBeVisible();
    await expect(heading, 'focus after sending a link').toBeFocused({ timeout: 1000 });
    await expect(heading.and(page.locator(':focus-visible'))).toBeVisible({ timeout: 1000 });

    const differentEmail = page.getByRole('button', { name: 'Use a different email' });
    await page.keyboard.press('Tab');
    await expect(differentEmail).toBeFocused();
    await page.keyboard.press('Enter');

    const workEmail = page.getByRole('textbox', { name: 'Work email' });
    await expect(workEmail).toBeVisible();
    await expect(workEmail, 'focus after returning to the form').toBeFocused({ timeout: 1000 });
    await expect(workEmail.and(page.locator(':focus-visible'))).toBeVisible({ timeout: 1000 });
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeFocused({
      timeout: 1000,
    });
  });
}

test.describe('magic-link resend', () => {
  test.use({ allowConsoleErrors: true });

  test('keeps focus through pending, cooldown, and rate-limit feedback', async ({ page }) => {
    await page.clock.install();
    await page.goto('/sign-in');
    await enterEmail(page, uniqueAddress('e2e-keyboard-resend'));

    const heading = page.getByRole('heading', { name: 'Check your email' });
    const differentEmail = page.getByRole('button', { name: 'Use a different email' });
    const resend = page.getByRole('button', { name: 'Resend link', exact: true });
    const cooldown = page.getByText(/Resend in/);
    await expect(cooldown).toBeVisible();
    await page.clock.fastForward(31_000);
    await expect(resend).toBeVisible();
    await expect(heading).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(differentEmail).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(resend).toBeFocused();

    let finishResend!: () => void;
    const pendingResend = new Promise<void>((resolve) => {
      finishResend = resolve;
    });
    await page.route(
      magicLinkEndpoint,
      async (route) => {
        await pendingResend;
        await route.continue();
      },
      { times: 1 },
    );
    await page.keyboard.press('Enter');
    try {
      await expect(page.getByText('Sending…')).toBeVisible();
      await expect(heading).toBeFocused();
    } finally {
      finishResend();
    }
    await expect(page.getByText('New link sent')).toBeVisible();
    await expect(cooldown).toBeVisible();
    await expect(resend).toHaveCount(0);
    await expect(heading).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(differentEmail).toBeFocused();

    await page.clock.fastForward(31_000);
    await expect(resend).toBeVisible();
    await page.route(magicLinkEndpoint, (route) =>
      route.fulfill({ status: 429, headers: { 'retry-after': '120' }, json: {} }),
    );
    await page.keyboard.press('Tab');
    await expect(resend).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Too many attempts.')).toBeVisible();
    await expect(cooldown).toBeVisible();
    await expect(heading).toBeFocused();
  });
});

test.describe('magic-link failure', () => {
  test.use({ allowConsoleErrors: true });

  test('keeps focus on the submit button while pending and after an error', async ({ page }) => {
    let failRequest!: () => void;
    const pendingRequest = new Promise<void>((resolve) => {
      failRequest = resolve;
    });
    await page.route(magicLinkEndpoint, async (route) => {
      await pendingRequest;
      await route.fulfill({ status: 503, json: {} });
    });
    await page.goto('/sign-in');
    const email = uniqueAddress('e2e-keyboard-error');
    await enterEmail(page, email);

    const submit = page.getByRole('button', { name: 'Email me a sign-in link' });
    try {
      await expect(submit).toBeDisabled();
      await expect(submit).toBeFocused();
    } finally {
      failRequest();
    }
    await expect(submit).toBeEnabled();
    await expect(page.getByRole('status')).toHaveText(
      'We couldn’t send the link. Check the address and try again.',
    );
    await expect(submit).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    const workEmail = page.getByRole('textbox', { name: 'Work email' });
    await expect(workEmail).toBeFocused();
    await expect(workEmail).toHaveValue(email);
  });
});
