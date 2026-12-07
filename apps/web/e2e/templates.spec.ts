import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Locator, Page, Request } from '@playwright/test';

import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { expect, test } from './fixtures';

/**
 * Task 4.3: templates list, built-in → custom duplicate, editor (rename, reorder by drag and keyboard, add
 * a section, save), persistence, delete. With `E2E_SCREENSHOTS=1` also writes evidence screenshots to
 * docs/tasks/evidence/4.3/ (tracked files, so opt-in).
 */
const EVIDENCE = fileURLToPath(new URL('../../../docs/tasks/evidence/4.3/', import.meta.url));

test.use({ storageState: SIGNED_OUT, viewport: { width: 1280, height: 860 } });
test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page, baseURL }) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('e2e-templates'), baseURL!);
  await expect(page).toHaveURL(/\/home$/);
});

/**
 * `tall` grows the viewport for the shot instead of `fullPage` (the app shell's sidebar is fixed, so a
 * stitched full-page capture repeats it mid-page).
 */
async function shoot(page: Page, name: string, options: { tall?: boolean } = {}) {
  if (!process.env.E2E_SCREENSHOTS) return;
  mkdirSync(EVIDENCE, { recursive: true });
  const size = page.viewportSize()!;
  if (options.tall) await page.setViewportSize({ width: size.width, height: 1500 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `${EVIDENCE}${name}.png`,
    style: 'nextjs-portal { display: none !important; } [data-sonner-toaster] { display: none; }',
  });
  if (options.tall) await page.setViewportSize(size);
}

const headings = (page: Page) =>
  page.getByTestId('template-section').getByRole('textbox', { name: /heading$/ });

async function expectOrder(page: Page, order: string[]) {
  await expect(headings(page)).toHaveCount(order.length);
  for (const [i, heading] of order.entries())
    await expect(headings(page).nth(i)).toHaveValue(heading);
}

const row = (page: Page, i: number): Locator => page.getByTestId('template-section').nth(i);

test('the templates gallery fits narrow phone viewports', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/templates');
  await expect(page.getByRole('heading', { level: 1, name: 'Templates' })).toBeVisible();
  await expect(page.getByTestId('template-card').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect.soft(scrollWidth, `document width at ${width}px`).toBeLessThanOrEqual(width);
  }
});

test('the template preview wraps long text within the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/templates/new');

  const url = `https://docs.example.com/document/d/${'a'.repeat(200)}/edit`;
  const name = 'CustomerDiscoveryCallNorthAmericaProcurementModernizationProgram';
  const heading = 'CustomerDiscoveryInterviewDecisionMakingAndProcurementProcess';
  await page.getByRole('textbox', { name: 'Template name' }).fill(name);
  await page
    .getByRole('textbox', { name: 'Description' })
    .fill(`Follow the interview guide: ${url}`);
  await headings(page).first().fill(heading);
  await row(page, 0)
    .getByRole('textbox', { name: /instructions$/ })
    .fill(`Capture the workflow in the customer's own words and compare it with ${url}`);
  await page.getByRole('tab', { name: 'Preview' }).click();

  const preview = page.getByTestId('template-preview');
  await expect(preview.getByRole('heading', { name: heading })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const documentWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect.soft(await documentWidth(), 'enhanced notes preview width').toBe(320);

  await preview.getByText('What the AI reads', { exact: true }).click();
  const prompt = preview.locator('pre');
  await expect(prompt).toBeVisible();
  expect(await prompt.textContent()).toContain(
    `Template: ${name}\nAbout this template: Follow the interview guide: ${url}\nSections, in this order:\n1. ${heading}`,
  );
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect.soft(await documentWidth(), `expanded preview width at ${width}px`).toBe(width);
    expect
      .soft(
        await prompt.evaluate((pre) => pre.scrollWidth - pre.clientWidth),
        `prompt overflow at ${width}px`,
      )
      .toBe(0);
  }
});

test('create a custom template from a built-in, reorder sections and save', async ({ page }) => {
  await page.goto('/templates');
  await expect(page.getByRole('heading', { level: 1, name: 'Templates' })).toBeVisible();
  const cards = page.getByTestId('template-card');
  await expect(cards).toHaveCount(5);
  await expect(cards.first()).toContainText('General');
  await expect(page.getByText('No custom templates yet')).toBeVisible();
  await shoot(page, 'list-empty', { tall: true });

  // Built-ins are read-only: view, then duplicate.
  await cards.filter({ hasText: 'General' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'General' })).toBeVisible();
  await expect(page.getByText('Built-in templates can’t be edited.')).toBeVisible();
  await shoot(page, 'builtin-detail');
  await page.getByRole('button', { name: 'Duplicate to customize' }).click();

  await page.waitForURL(/\/templates\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('textbox', { name: 'Template name' })).toHaveValue('General (copy)');
  await expectOrder(page, ['Summary', 'Discussion', 'Decisions', 'Action items']);
  await expect(page.getByTestId('save-status')).toHaveText('All changes saved');

  // Rename.
  await page.getByRole('textbox', { name: 'Template name' }).fill('Team sync');
  await expect(page.getByTestId('save-status')).toHaveText('Unsaved changes');

  // Duplicating with unsaved edits asks first (the copy is made from the saved version).
  await page.getByRole('button', { name: 'Template actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  const confirm = page.getByRole('dialog', { name: 'Duplicate without your changes?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Template name' })).toHaveValue('Team sync');

  // Drag "Action items" (last) above "Summary" (first).
  await row(page, 3)
    .getByTestId('section-handle')
    .dragTo(row(page, 0), { targetPosition: { x: 40, y: 8 } });
  await expectOrder(page, ['Action items', 'Summary', 'Discussion', 'Decisions']);

  // Keyboard: move "Summary" down one (focus stays on its handle).
  await row(page, 1).getByTestId('section-handle').focus();
  await page.keyboard.press('ArrowDown');
  await expectOrder(page, ['Action items', 'Discussion', 'Summary', 'Decisions']);
  await expect(page.getByRole('button', { name: 'Reorder Summary' })).toBeFocused();

  // Add a section.
  await page.getByRole('button', { name: 'Add section' }).click();
  await expect(headings(page)).toHaveCount(5);
  await expect(headings(page).nth(4)).toBeFocused();
  await headings(page).nth(4).fill('Risks');
  await row(page, 4)
    .getByRole('textbox', { name: /instructions$/ })
    .fill('Anything that could slip, with who is watching it.');

  // Duplicate headings are flagged and block saving.
  await headings(page).nth(4).fill('summary');
  await expect(row(page, 4).getByText('Another section already uses this heading.')).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('save-status')).toHaveText('Section headings must be unique.');
  await headings(page).nth(4).fill('Risks');

  await shoot(page, 'editor-sections', { tall: true });
  await page.getByRole('tab', { name: 'Preview' }).click();
  await expect(page.getByTestId('template-preview')).toContainText('Risks');
  await shoot(page, 'editor-preview', { tall: true });
  await page.getByRole('tab', { name: 'Sections' }).click();

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Template saved')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText('All changes saved');

  // Persisted.
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Template name' })).toHaveValue('Team sync');
  await expectOrder(page, ['Action items', 'Discussion', 'Summary', 'Decisions', 'Risks']);
  await expect(row(page, 4).getByRole('textbox', { name: /instructions$/ })).toHaveValue(
    'Anything that could slip, with who is watching it.',
  );

  const gallery = await page.goto('/templates');
  expect(await gallery!.text()).not.toContain('Anything that could slip');
  await expect(page.getByTestId('template-card')).toHaveCount(6);
  await expect(page.getByTestId('template-card').last()).toContainText('Team sync');
  await expect(page.getByTestId('template-card').last()).toContainText(
    'Action items · Discussion · Summary · Decisions · Risks',
  );
  await shoot(page, 'list-with-custom', { tall: true });
});

test('start from scratch, then delete', async ({ page }) => {
  await page.goto('/templates');
  await page.getByRole('link', { name: 'New template' }).first().click();
  await expect(page).toHaveURL(/\/templates\/new$/);
  await page.getByRole('textbox', { name: 'Template name' }).fill('Design crit');
  await page.getByRole('textbox', { name: 'Description' }).fill('Feedback on work in progress.');
  await headings(page).first().fill('Feedback');
  await page.getByRole('button', { name: 'Create template' }).click();
  await page.waitForURL(/\/templates\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('textbox', { name: 'Template name' })).toHaveValue('Design crit');
  await page.getByRole('textbox', { name: 'Template name' }).fill('Unsaved design crit');

  await page.getByRole('button', { name: 'Template actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete template' }).click();
  await expect(page.getByRole('alertdialog', { name: 'Delete “Design crit”?' })).toBeVisible();
  await shoot(page, 'delete-dialog');
  await page.getByRole('button', { name: 'Delete template' }).click();
  await page.waitForURL(/\/templates$/);
  await expect(page.getByTestId('template-card').filter({ hasText: 'Design crit' })).toHaveCount(0);
});

test('edits made while creating a template carry over as unsaved changes', async ({ page }) => {
  await page.goto('/templates/new');
  const name = page.getByRole('textbox', { name: 'Template name' });
  const status = page.getByTestId('save-status');
  await name.fill('Release review');

  let release!: () => void;
  const hold = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/templates', async (route) => {
    if (route.request().method() === 'POST') await hold;
    await route.continue();
  });
  const isCreate = (request: Request) =>
    request.url().endsWith('/api/templates') && request.method() === 'POST';
  const create = page.getByRole('button', { name: 'Create template' });
  try {
    await Promise.all([page.waitForRequest(isCreate), create.click()]);
    await expect(create).toBeDisabled();
    await name.fill('Release review — final');
    await page.getByRole('button', { name: 'Add section' }).click();
    await headings(page).nth(1).fill('Decisions');
    await shoot(page, 'template-create-pending-edit');
  } finally {
    release();
  }

  const response = await page.waitForResponse((result) => isCreate(result.request()));
  expect(response.status()).toBe(201);
  const { template } = await response.json();
  expect(template.name).toBe('Release review');
  expect(template.sections).toHaveLength(1);
  await expect(page).toHaveURL(`/templates/${template.id}`);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  await shoot(page, 'template-create-after-response');
  await expect(name).toHaveValue('Release review — final');
  await expectOrder(page, ['Summary', 'Decisions']);
  await expect(status).toHaveText('Unsaved changes');

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(status).toHaveText('All changes saved');
  await page.reload();
  await expect(name).toHaveValue('Release review — final');
  await expectOrder(page, ['Summary', 'Decisions']);
});

test('the Templates breadcrumb asks before leaving an edited template', async ({ page }) => {
  await page.goto('/templates/new');
  const name = page.getByRole('textbox', { name: 'Template name' });
  await name.fill('Planning template');
  await headings(page).first().fill('Agenda');
  await page.getByRole('button', { name: 'Create template' }).click();
  await expect(page).toHaveURL(/\/templates\/[0-9a-f-]{36}$/);
  const templateUrl = page.url();
  const breadcrumb = page.getByRole('main').getByRole('link', { name: 'Templates', exact: true });

  await name.fill('Unsaved planning template');
  await expect(page.getByTestId('save-status')).toHaveText('Unsaved changes');

  const dialogs: string[] = [];
  page.once('dialog', async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  await breadcrumb.click();
  expect(dialogs).toEqual(['You have unsaved template changes. Discard them and leave?']);
  await expect(page).toHaveURL(templateUrl);
  await expect(name).toHaveValue('Unsaved planning template');
  await expect(page.getByTestId('save-status')).toHaveText('Unsaved changes');

  page.once('dialog', (dialog) => dialog.accept());
  await breadcrumb.click();
  await expect(page).toHaveURL(/\/templates$/);
  await page.getByTestId('template-card').filter({ hasText: 'Planning template' }).click();
  await expect(name).toHaveValue('Planning template');
  await expect(page.getByTestId('save-status')).toHaveText('All changes saved');

  // Explicit Discard clears the guard; a clean template can leave without a prompt.
  await name.fill('Another draft');
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(name).toHaveValue('Planning template');
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  await breadcrumb.click();
  await expect(page).toHaveURL(/\/templates$/);
  expect(dialogs).toHaveLength(1);

  // Confirming Duplicate is enough to leave the dirty original.
  await page.getByTestId('template-card').filter({ hasText: 'Planning template' }).click();
  await name.fill('Draft not included in copy');
  await page.getByRole('button', { name: 'Template actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await page.getByRole('button', { name: 'Duplicate saved version' }).click();
  await expect(name).toHaveValue('Planning template (copy)');
  expect(dialogs).toHaveLength(1);
});

test('a stale template save keeps the newer version and the unsaved draft', async ({
  page,
  context,
}) => {
  await page.goto('/templates/new');
  const name = (tab: Page) => tab.getByRole('textbox', { name: 'Template name' });
  const instructions = (tab: Page) => row(tab, 0).getByRole('textbox', { name: /instructions$/ });
  await name(page).fill('Roadmap review');
  await row(page, 0)
    .getByRole('textbox', { name: /heading$/ })
    .fill('Summary');
  await instructions(page).fill('Summarize the discussion.');
  await page.getByRole('button', { name: 'Create template' }).click();
  await expect(page).toHaveURL(/\/templates\/[0-9a-f-]{36}$/);

  const stale = await context.newPage();
  await stale.goto(page.url());
  await expect(name(stale)).toHaveValue('Roadmap review');
  await name(page).fill('Roadmap decisions');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('save-status')).toHaveText('All changes saved');

  await instructions(stale).fill('Keep decisions and owners.');
  const response = stale.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes('/api/templates/'),
  );
  await stale.getByRole('button', { name: 'Save', exact: true }).click();
  expect.soft((await response).status()).toBe(409);
  await expect(instructions(stale)).toHaveValue('Keep decisions and owners.');
  await shoot(stale, 'template-conflict-stale-tab');

  await page.reload();
  await expect(name(page)).toBeVisible();
  await shoot(page, 'template-conflict-fresh-tab');
  await expect.soft(name(page)).toHaveValue('Roadmap decisions');
  await expect.soft(instructions(page)).toHaveValue('Summarize the discussion.');
  const conflict = stale.getByRole('alert').filter({ hasText: 'This template changed elsewhere' });
  await expect(conflict).toContainText('Your edits are still here.');
  await expect(stale.getByTestId('save-status')).toHaveText('Changes not saved');
  const save = stale.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();

  await stale.getByRole('button', { name: 'Discard & use latest' }).click();
  await expect(name(stale)).toHaveValue('Roadmap decisions');
  await expect(instructions(stale)).toHaveValue('Summarize the discussion.');
  await expect(conflict).toBeHidden();
  await instructions(stale).fill('Keep decisions and owners.');
  await save.click();
  await expect(stale.getByTestId('save-status')).toHaveText('All changes saved');
  await page.reload();
  await expect(name(page)).toHaveValue('Roadmap decisions');
  await expect(instructions(page)).toHaveValue('Keep decisions and owners.');
});

test('a new template draft survives navigation and reload until canceled or created', async ({
  page,
}) => {
  const name = page.getByRole('textbox', { name: 'Template name' });
  const description = page.getByRole('textbox', { name: 'Description' });

  async function openNewTemplate() {
    await page.getByRole('link', { name: 'New template' }).first().click();
    await expect(page).toHaveURL(/\/templates\/new$/);
  }

  await page.goto('/templates');
  await openNewTemplate();
  await name.fill('Project kickoff');
  await description.fill('Capture decisions and next steps for the team.');
  await page.getByRole('button', { name: 'Add section' }).click();
  await row(page, 1)
    .getByRole('textbox', { name: /instructions$/ })
    .fill('List owners and deadlines.');
  await shoot(page, 'draft-entered');

  await page.getByRole('link', { name: 'Templates', exact: true }).click();
  await openNewTemplate();
  await expect(name).toBeVisible();
  await shoot(page, 'draft-reopened');
  await Promise.all([
    expect.soft(name).toHaveValue('Project kickoff'),
    expect.soft(description).toHaveValue('Capture decisions and next steps for the team.'),
  ]);

  await name.fill('Project kickoff');
  await description.fill('Capture decisions and next steps for the team.');
  await page.reload();
  await expect(name).toBeVisible();
  await shoot(page, 'draft-reloaded');
  await Promise.all([
    expect.soft(name).toHaveValue('Project kickoff'),
    expect.soft(description).toHaveValue('Capture decisions and next steps for the team.'),
  ]);
  await expectOrder(page, ['Summary', '']);
  await expect(row(page, 1).getByRole('textbox', { name: /instructions$/ })).toHaveValue(
    'List owners and deadlines.',
  );

  await page.getByRole('button', { name: 'Cancel' }).click();
  await openNewTemplate();
  await expect(name).toHaveValue('');
  await expect(description).toHaveValue('');
  await expectOrder(page, ['Summary']);

  await name.fill('A saved template');
  await page.getByRole('button', { name: 'Create template' }).click();
  await expect(page).toHaveURL(/\/templates\/[0-9a-f-]{36}$/);
  await expect(name).toHaveValue('A saved template');
  await page.getByRole('link', { name: 'Templates', exact: true }).click();
  await openNewTemplate();
  await expect(name).toHaveValue('');
});

test('dark theme editor', async ({ page }) => {
  test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots only');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('oat-theme', 'dark'));
  await page.goto('/templates');
  await page.getByRole('link', { name: /^Team sync/ }).click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  await shoot(page, 'editor-dark', { tall: true });
  await page.goto('/templates');
  await shoot(page, 'list-dark', { tall: true });
});
