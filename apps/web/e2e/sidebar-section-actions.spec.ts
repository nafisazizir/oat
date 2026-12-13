import { devices } from '@playwright/test';

import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { apiCreateDocument } from './docs-helpers';
import { expect, test } from './fixtures';

const { defaultBrowserType: _browser, ...phone } = devices['Pixel 7'];

test.describe('touch sidebar', () => {
  test.use(phone);

  test('section actions are visible and tappable without hover', async ({ page }, testInfo) => {
    await page.goto('/home');
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
    await page.getByTestId('sidebar-trigger').tap();
    const sidebar = page.getByRole('dialog', { name: 'Sidebar' });
    const addActions = ['Add to Private', 'Add to Shared'].map((name) => ({
      trigger: sidebar.getByRole('button', { name, exact: true }),
      menu: page.getByRole('menu', { name, exact: true }),
    }));
    const newChat = sidebar.getByRole('link', { name: 'New chat' });

    if (process.env.E2E_SIDEBAR_SCREENSHOTS) {
      await sidebar.screenshot({ path: testInfo.outputPath('touch-sidebar.png'), scale: 'css' });
    }
    for (const action of [...addActions.map(({ trigger }) => trigger), newChat]) {
      await expect(action).toHaveCSS('opacity', '1');
    }
    for (const { trigger, menu } of addActions) {
      await trigger.tap();
      await expect(menu.getByRole('menuitem', { name: 'New page', exact: true })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: 'New folder', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(menu).toBeHidden();
    }
    await newChat.tap();
    await expect(page).toHaveURL(/\/assistant$/);
    await expect(sidebar).toBeHidden();
  });

  test('selecting a note dismisses the drawer and exposes the note', async ({
    browser,
    baseURL,
    page,
  }) => {
    const seedPage = await browser.newPage({
      baseURL,
      storageState: SIGNED_OUT,
      viewport: { width: 1280, height: 800 },
      isMobile: false,
    });
    await seedPage.goto('/sign-in');
    await signInWithMagicLink(seedPage, uniqueAddress('sidebar-note'), baseURL!);
    const note = await apiCreateDocument(seedPage, { title: 'Project review notes' });
    await page.context().clearCookies();
    await page.context().addCookies(await seedPage.context().cookies());
    await seedPage.close();

    await page.goto('/home');
    await page.getByTestId('sidebar-trigger').tap();
    const sidebar = page.getByRole('dialog', { name: 'Sidebar' });
    await expect(sidebar).toBeVisible();

    await sidebar.getByRole('link', { name: note.title, exact: true }).tap();

    await expect(page).toHaveURL(`/d/${note.id}`);
    const title = page.getByTestId('document-title');
    await expect(title).toHaveValue(note.title);
    await expect(sidebar).toBeHidden();
    await title.tap({ trial: true });
  });
});

test('pointer sidebar section actions still reveal on hover and focus', async ({
  page,
}, testInfo) => {
  await page.goto('/home');
  expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(true);
  const sidebar = page.getByTestId('app-sidebar');
  const actions = [
    ['tree-section-private', sidebar.getByRole('button', { name: 'Add to Private' })],
    ['tree-section-shared', sidebar.getByRole('button', { name: 'Add to Shared' })],
    ['chats-section', sidebar.getByRole('link', { name: 'New chat' })],
  ] as const;

  for (const [, action] of actions) await expect(action).toHaveCSS('opacity', '0');
  if (process.env.E2E_SIDEBAR_SCREENSHOTS) {
    await sidebar.screenshot({ path: testInfo.outputPath('pointer-idle.png'), scale: 'css' });
  }
  for (const [section, action] of actions) {
    await sidebar.getByTestId(section).hover();
    await expect(action).toHaveCSS('opacity', '1');
  }
  if (process.env.E2E_SIDEBAR_SCREENSHOTS) {
    await sidebar.screenshot({ path: testInfo.outputPath('pointer-hover.png'), scale: 'css' });
  }
  await page.mouse.move(500, 20);
  const [, newChat] = actions[2];
  await expect(newChat).toHaveCSS('opacity', '0');
  await newChat.focus();
  await expect(newChat).toHaveCSS('opacity', '1');
});
