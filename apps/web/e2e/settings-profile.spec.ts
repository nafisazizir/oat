import { signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { expect, test } from './fixtures';

test.use({ storageState: { cookies: [], origins: [] } });

test('blocks invalid vocabulary, then saves the corrected profile', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('profile'), baseURL!);
  await page.goto('/settings/profile');

  await page.getByLabel('Name', { exact: true }).fill('Riley Profile');
  const vocabulary = page.getByLabel('Names and terms', { exact: true });
  const save = page.getByTestId('profile-save');
  await vocabulary.fill(Array.from({ length: 101 }, (_, i) => `term-${i}`).join('\n'));
  await expect(page.getByText('Keep the list to 100 terms or fewer.')).toBeVisible();
  await expect(save).toBeDisabled();
  await vocabulary.fill('x'.repeat(61));
  await expect(vocabulary).toHaveAttribute('aria-invalid', 'true');
  const termError = page.getByText('Keep each term to 60 characters or fewer.');
  await expect(termError).toBeVisible();
  await expect(save).toBeDisabled();
  if (process.env.E2E_SCREENSHOTS) {
    await termError.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('profile-invalid.png') });
  }

  await vocabulary.fill('Brightsmile\nDentaCore');
  await expect(vocabulary).not.toHaveAttribute('aria-invalid');
  await expect(save).toBeEnabled();
  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/profile' && response.request().method() === 'PUT',
  );
  await save.click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByText('Profile saved')).toBeVisible();
  if (process.env.E2E_SCREENSHOTS) {
    await page.screenshot({ path: testInfo.outputPath('profile-saved.png') });
  }

  await page.reload();
  await expect(vocabulary).toHaveValue('Brightsmile\nDentaCore');
});
