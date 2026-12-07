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

test('saving only vocabulary in a second tab keeps a saved Role edit', async ({
  page,
  context,
  baseURL,
}) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('profile-tabs'), baseURL!);
  await page.goto('/settings/profile');

  const nameA = page.getByLabel('Name', { exact: true });
  const roleA = page.getByLabel('Role', { exact: true });
  const vocabA = page.getByLabel('Names and terms', { exact: true });
  const saveA = page.getByTestId('profile-save');

  await nameA.fill('Riley Chen');
  await roleA.fill('Pilot lead');
  const initialSave = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/profile' && response.request().method() === 'PUT',
  );
  await saveA.click();
  expect((await initialSave).status()).toBe(200);
  await expect(page.getByText('Profile saved')).toBeVisible();

  const tabB = await context.newPage();
  await tabB.goto('/settings/profile');
  const roleB = tabB.getByLabel('Role', { exact: true });
  const vocabB = tabB.getByLabel('Names and terms', { exact: true });
  const saveB = tabB.getByTestId('profile-save');
  await expect(roleB).toHaveValue('Pilot lead');

  await roleA.fill('Implementation lead');
  const saveRoleA = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/profile' && response.request().method() === 'PUT',
  );
  await saveA.click();
  expect((await saveRoleA).status()).toBe(200);

  await vocabB.fill('Brightsmile');
  const saveVocabB = tabB.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/profile' && response.request().method() === 'PUT',
  );
  await saveB.click();
  const vocabResponse = await saveVocabB;
  expect(vocabResponse.status()).toBe(200);
  expect(vocabResponse.request().postDataJSON()).toEqual({ vocabulary: ['Brightsmile'] });
  await expect(tabB.getByText('Profile saved')).toBeVisible();
  await expect(roleB).toHaveValue('Implementation lead');

  await page.reload();
  await expect(roleA).toHaveValue('Implementation lead');
  await expect(vocabA).toHaveValue('Brightsmile');
  await tabB.close();
});
