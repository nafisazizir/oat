import { readFileSync } from 'node:fs';
import { createDb, document, folder as folderTable } from '@oat/db';
import type { Page } from '@playwright/test';

import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import {
  apiCreateDocument,
  apiCreateFolder,
  apiUpdateDocument,
  evidence33,
  rowAction,
  treeRow,
  treeSettled,
  runCommand,
} from './docs-helpers';
import { expect, test } from './fixtures';
import { databaseUrlFile, STORAGE_STATE } from './paths';

/**
 * Task 3.3 in the browser: real documents and folders through the API, the sidebar tree and the
 * document page. Each test signs up its own user, so trees and "Recent notes" never collide with
 * other specs running in parallel.
 */
test.use({ storageState: SIGNED_OUT });

test.beforeEach(async ({ page, baseURL }) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('e2e-docs'), baseURL!);
  await expect(page).toHaveURL(/\/home$/);
});

const editor = (page: Page) => page.getByRole('textbox', { name: 'Note' });
const saved = (page: Page) =>
  expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved');

test('pages Home and the sidebar, expands folders, and reads trash only when opened', async ({
  page,
}) => {
  const folder = await apiCreateFolder(page, { name: 'Long project' });
  const db = createDb(readFileSync(databaseUrlFile(new URL(page.url()).port), 'utf8').trim());
  try {
    await db.insert(document).values(
      Array.from({ length: 55 }, (_, i) => ({
        workspaceId: folder.workspaceId,
        ownerId: folder.ownerId,
        folderId: i >= 28 && i < 54 ? folder.id : null,
        kind: 'page' as const,
        title: i === 54 ? 'Already deleted' : `Project note ${i}`,
        createdAt: new Date(2026, 0, i + 1),
        updatedAt: new Date(2026, 0, i + 1),
        deletedAt: i === 54 ? new Date() : null,
      })),
    );
  } finally {
    await db.$client.end();
  }

  const trashReads: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.pathname === '/api/documents/trash' ||
      (url.pathname === '/api/documents' && url.searchParams.has('trash'))
    ) {
      trashReads.push(request.url());
    }
  });
  const home = await page.goto('/home');
  expect(await home!.text()).not.toContain('Already deleted');
  await expect(page.getByTestId('home-note-row')).toHaveCount(24);
  const tree = page.getByTestId('page-tree');
  await expect(tree.getByTestId('tree-item')).toHaveCount(25);
  await expect(tree.getByRole('link', { name: 'Project note 0', exact: true })).toBeVisible();
  await expect(tree.getByRole('link', { name: 'Project note 24', exact: true })).toHaveCount(0);
  await tree.getByRole('button', { name: 'Load more' }).click();
  await expect(tree.getByRole('link', { name: 'Project note 24', exact: true })).toBeVisible();
  await tree.getByRole('button', { name: 'Expand Long project' }).click();
  await expect(tree.getByRole('link', { name: 'Project note 28', exact: true })).toBeVisible();
  await expect(tree.getByRole('link', { name: 'Project note 53', exact: true })).toHaveCount(0);
  await tree.getByRole('button', { name: 'Load more' }).click();
  await expect(tree.getByRole('link', { name: 'Project note 53', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Load more' }).click();
  await expect(page).toHaveURL(/\/home\?page=2$/);
  await expect(page.getByTestId('home-note-row').first()).toContainText('Project note 29');
  expect(trashReads).toHaveLength(0);
  await runCommand(page, 'Trash');
  await expect(page.getByTestId('trash-item')).toHaveText(/Already deleted/);
  expect(trashReads).toHaveLength(1);
});

test('returns to recent notes when the last note on Home page two is trashed', async ({ page }) => {
  const { workspaceId, ownerId } = await apiCreateFolder(page, { name: 'Project notes' });
  const oldestId = `${workspaceId}-oldest-note`;
  const db = createDb(readFileSync(databaseUrlFile(new URL(page.url()).port), 'utf8').trim());
  try {
    await db.insert(document).values(
      Array.from({ length: 25 }, (_, i) => ({
        ...(i === 0 ? { id: oldestId } : {}),
        workspaceId,
        ownerId,
        kind: 'page' as const,
        title: i === 0 ? 'Oldest project note' : `Project note ${i}`,
        updatedAt: new Date(Date.UTC(2026, 0, i + 1)),
      })),
    );
  } finally {
    await db.$client.end();
  }

  await page.goto('/home');
  const notes = page.getByTestId('home-note-row');
  await expect(notes).toHaveCount(24);
  await page.getByRole('link', { name: 'Load more' }).click();
  await expect(page).toHaveURL(/\/home\?page=2$/);
  await expect(notes).toHaveText(/Oldest project note/);

  const trashed = await page.request.delete(`/api/documents/${oldestId}`, {
    headers: { origin: new URL(page.url()).origin },
  });
  expect(trashed.status()).toBe(200);
  await page.reload();

  await expect(page).toHaveURL(/\/home$/);
  await expect(notes).toHaveCount(24);
  await expect(page.getByText('No notes yet')).toHaveCount(0);
});

test.describe('Trash first-page failure', () => {
  test.use({ allowConsoleErrors: true });

  test('retries without reopening the dialog', async ({ page }) => {
    const title = 'Riley scheduling notes';
    const { id, workspaceId } = await apiCreateDocument(page, { title });
    const deleted = await page.request.delete(`/api/documents/${id}`, {
      headers: { origin: new URL(page.url()).origin },
    });
    expect(deleted.ok()).toBe(true);

    const trashRequests: URLSearchParams[] = [];
    await page.route('**/api/documents/trash?*', async (route) => {
      trashRequests.push(new URL(route.request().url()).searchParams);
      if (trashRequests.length === 1) {
        await route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } });
      } else {
        await route.continue();
      }
    });

    await runCommand(page, 'Trash');
    const dialog = page.getByRole('dialog', { name: 'Trash' });
    await expect(dialog.getByRole('alert')).toContainText('Couldn’t load trash');
    await dialog.getByRole('button', { name: 'Retry', exact: true }).press('Enter');
    await expect(dialog.getByRole('link', { name: title })).toBeVisible();
    expect(trashRequests.map((query) => [query.get('workspaceId'), query.get('cursor')])).toEqual([
      [workspaceId, null],
      [workspaceId, null],
    ]);
  });
});

test('pages Trash and restores and deletes notes from both pages', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const { workspaceId, ownerId } = await apiCreateFolder(page, { name: 'Trash fixtures' });
  const db = createDb(readFileSync(databaseUrlFile(new URL(page.url()).port), 'utf8').trim());
  const id = (i: number) => `${workspaceId}-trash-${i}`;
  try {
    await db.insert(document).values(
      Array.from({ length: 28 }, (_, i) => ({
        id: id(i),
        workspaceId,
        ownerId,
        kind: 'page' as const,
        title: `Deleted note ${i}`,
        deletedAt: new Date(Date.UTC(2026, 0, i + 1)),
      })),
    );
  } finally {
    await db.$client.end();
  }

  await runCommand(page, 'Trash');
  const dialog = page.getByTestId('trash-dialog');
  const rows = dialog.getByTestId('trash-item');
  const row = (i: number) =>
    rows.filter({ has: page.getByRole('link', { name: `Deleted note ${i}`, exact: true }) });
  const more = dialog.getByRole('button', { name: 'Load more' });
  await expect(rows).toHaveCount(24);
  await expect(rows.first()).toContainText('Deleted note 27');
  await expect(row(3)).toHaveCount(0);
  await expect(more).toBeInViewport({ ratio: 1 });
  await more.click();
  await expect(rows).toHaveCount(28);
  await expect(rows.last()).toContainText('Deleted note 0');
  await expect(more).toHaveCount(0);

  async function restoreFromTrash(i: number) {
    const restored = page.waitForResponse(
      (res) => new URL(res.url()).pathname === `/api/documents/${id(i)}/restore`,
    );
    await row(i).getByRole('button', { name: 'Restore' }).click();
    expect((await restored).status()).toBe(200);
    await expect(row(i)).toHaveCount(0);
    const res = await page.request.get(`/api/documents/${id(i)}`);
    expect(await res.json()).toMatchObject({ deletedAt: null });
  }

  async function deleteFromTrash(i: number) {
    await row(i)
      .getByRole('button', { name: `Delete Deleted note ${i} forever` })
      .click();
    const deleted = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === `/api/documents/${id(i)}` &&
        res.request().method() === 'DELETE',
    );
    await row(i).getByRole('button', { name: 'Delete forever', exact: true }).click();
    expect((await deleted).status()).toBe(204);
    await expect(row(i)).toHaveCount(0);
    expect((await page.request.get(`/api/documents/${id(i)}`)).status()).toBe(404);
  }

  await restoreFromTrash(27);
  await deleteFromTrash(26);
  await restoreFromTrash(3);
  await deleteFromTrash(2);
  await expect(rows).toHaveCount(24);
  await expect(row(0)).toBeVisible();
});

test('names Trash Restore buttons and keeps focus in the dialog after keyboard restore', async ({
  page,
}, testInfo) => {
  const origin = new URL(page.url()).origin;
  const titles = ['Clinic handoff draft', 'Volunteer roster', 'Riley scheduling notes'];
  for (const title of titles) {
    const note = await apiCreateDocument(page, { title });
    expect(
      (await page.request.delete(`/api/documents/${note.id}`, { headers: { origin } })).status(),
    ).toBe(200);
  }

  await runCommand(page, 'Trash');
  const dialog = page.getByRole('dialog', { name: 'Trash' });
  const rows = dialog.getByRole('listitem');
  const restore = (title: string) =>
    rows
      .filter({ has: page.getByRole('link', { name: title, exact: true }) })
      .getByRole('button', { name: /^Restore\b/ });
  await expect(rows).toHaveCount(3);
  for (const title of titles) {
    await expect.soft(restore(title), `Restore ${title}`).toHaveAccessibleName(`Restore ${title}`, {
      timeout: 1000,
    });
  }
  await restore('Riley scheduling notes').focus();
  const beforeRestore = process.env.E2E_TRASH_EVIDENCE ? await dialog.ariaSnapshot() : undefined;
  await page.keyboard.down('Enter');
  await expect(rows).toHaveCount(2);
  await expect
    .soft(restore('Volunteer roster'), 'focus moves to the next Restore')
    .toBeFocused({ timeout: 1000 });
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(rows, 'holding Enter should restore only one note').toHaveCount(2, {
    timeout: 1000,
  });

  if (beforeRestore !== undefined) {
    const activeElement = await page.evaluate(() => {
      const element = window.document.activeElement;
      return {
        tag: element?.tagName,
        role: element?.getAttribute('role'),
        label: element?.getAttribute('aria-label'),
        text: element?.textContent?.trim().slice(0, 120),
      };
    });
    await testInfo.attach('trash-keyboard', {
      body: JSON.stringify({ beforeRestore, activeElement }, null, 2),
      contentType: 'application/json',
    });
    await page.evaluate(() => window.document.fonts.ready);
    await page.screenshot({
      path: testInfo.outputPath('trash-after-enter.png'),
      style: 'nextjs-portal { display: none !important; }',
    });
  }

  await restore('Clinic handoff draft').focus();
  await page.keyboard.press('Space');
  await expect(rows).toHaveCount(1);
  await expect
    .soft(restore('Volunteer roster'), 'focus moves to the previous Restore')
    .toBeFocused({ timeout: 1000 });

  await restore('Volunteer roster').focus();
  await page.keyboard.down('Enter');
  await expect(dialog.getByRole('heading', { name: 'The trash is empty' })).toBeVisible();
  await expect
    .soft(dialog.getByRole('button', { name: 'Close' }), 'focus moves to Close')
    .toBeFocused({ timeout: 1000 });
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(dialog, 'holding Enter should not close Trash').toBeVisible();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
});

test('searches unloaded folders without fetching the workspace folder tree on open', async ({
  page,
}) => {
  const first = await apiCreateFolder(page, { name: 'First folder' });
  const folderId = (index: number) => `${first.workspaceId}-palette-folder-${index}`;
  const hiddenId = folderId(24);
  const db = createDb(readFileSync(databaseUrlFile(new URL(page.url()).port), 'utf8').trim());
  try {
    await db.insert(folderTable).values(
      Array.from({ length: 25 }, (_, i) => ({
        id: folderId(i),
        workspaceId: first.workspaceId,
        ownerId: first.ownerId,
        name:
          i === 24
            ? 'Quarterly project archive'
            : i === 23
              ? 'Quarterly project'
              : `Project folder ${i}`,
        visibility: 'private' as const,
        createdAt: new Date(2026, 0, i + 1),
      })),
    );
  } finally {
    await db.$client.end();
  }
  const folderReads: Array<{ path: string; body: { q: string; excludeIds: string[] } | null }> = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/api/folders')
      folderReads.push({ path, body: null });
    if (request.method() === 'POST' && path === '/api/folders/search')
      folderReads.push({ path, body: request.postDataJSON() });
  });
  await page.goto('/home');
  const tree = page.getByTestId('page-tree');
  await expect(tree.getByRole('button', { name: 'Load more' })).toBeVisible();
  await expect(tree.getByRole('link', { name: 'Quarterly project archive' })).toHaveCount(0);
  expect(folderReads).toHaveLength(0);

  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const input = palette.getByRole('combobox');
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('ControlOrMeta+k');
    await expect(input).toBeFocused();
    await expect(palette.getByRole('option', { name: 'Quarterly project archive' })).toHaveCount(0);
    expect(folderReads).toHaveLength(0);
    if (i === 0) {
      await input.press('Escape');
      await expect(palette).toBeHidden();
    }
  }

  await input.fill('Quarterly project');
  await expect(
    palette.getByRole('option', { name: 'Quarterly project', exact: true, selected: true }),
  ).toBeVisible();
  await expect(palette.getByRole('listbox').getByText('Searching…', { exact: true })).toHaveCount(
    0,
  );
  await input.press('ArrowDown');
  await expect(
    palette.getByRole('option', { name: 'Quarterly project archive', exact: true, selected: true }),
  ).toBeVisible();
  await evidence33(page, 'palette-folder-keyboard');
  await input.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(`/d/${hiddenId}`);
  await evidence33(page, 'palette-folder-opened');
  expect(folderReads).toHaveLength(1);
  expect(folderReads[0]).toMatchObject({
    path: '/api/folders/search',
    body: { q: 'Quarterly project', excludeIds: expect.arrayContaining([folderId(23)]) },
  });
  expect(folderReads[0]!.body?.excludeIds).not.toContain(hiddenId);
});

test('keeps New page on screen at 320px with long folder titles', async ({ page }) => {
  const names = [
    'Roadmap',
    'Quarterly Operations and Customer Success Dependency Planning',
    'QuarterlyOperationsAndCustomerSuccessDependencyPlanning',
  ];
  const folders = await Promise.all(names.map((name) => apiCreateFolder(page, { name })));
  await page.setViewportSize({ width: 320, height: 820 });

  for (const [index, { id, name }] of folders.entries()) {
    await test.step(name, async () => {
      await page.goto(`/d/${id}`);

      const main = page.getByRole('main');
      const title = main.getByRole('heading', { name, exact: true });
      const action = main.getByRole('button', { name: 'New page', exact: true });
      await expect(title).toBeVisible();
      await expect(action).toBeVisible();
      await page.evaluate(() => window.document.fonts.ready.then(() => undefined));

      expect(await page.evaluate(() => window.document.documentElement.scrollWidth)).toBe(320);
      await expect(action).toBeInViewport({ ratio: 1 });
      const titleBox = (await title.boundingBox())!;
      const actionBox = (await action.boundingBox())!;
      if (index === 0) {
        expect(actionBox.x).toBeGreaterThan(titleBox.x + titleBox.width);
        expect(actionBox.y).toBeLessThan(titleBox.y + titleBox.height);
      } else {
        expect(actionBox.y).toBeGreaterThan(titleBox.y + titleBox.height);
      }
    });
  }
});

test('pages folder contents, keeps nested folders and hides private folders from other users', async ({
  page,
  browser,
  baseURL,
}) => {
  const folder = await apiCreateFolder(page, { name: 'Planning notes' });
  const nested = await apiCreateFolder(page, { name: 'Reference material', parentId: folder.id });
  await apiCreateDocument(page, { title: 'Project brief', folderId: nested.id });
  const db = createDb(readFileSync(databaseUrlFile(new URL(page.url()).port), 'utf8').trim());
  try {
    await db.insert(document).values(
      Array.from({ length: 25 }, (_, i) => ({
        workspaceId: folder.workspaceId,
        ownerId: folder.ownerId,
        folderId: folder.id,
        kind: 'page' as const,
        title: `Planning note ${i + 1}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      })),
    );
  } finally {
    await db.$client.end();
  }

  const childrenPath = `/api/folders/${folder.id}/children`;
  const contents = page.getByTestId('folder-contents');
  const rows = contents.getByRole('listitem');
  const more = page.getByRole('main').getByRole('button', { name: 'Load more' });
  const response = await page.goto(`/d/${folder.id}`);
  expect(await response!.text()).not.toContain('Planning note 25');
  await expect(rows).toHaveCount(24);
  await expect(rows.first()).toContainText('Reference material');
  await expect(rows.last()).toContainText('Planning note 23');
  await expect(contents.getByText('Project brief')).toHaveCount(0);

  const nextPage = page.waitForResponse((res) => new URL(res.url()).pathname === childrenPath);
  await more.click();
  expect((await nextPage).status()).toBe(200);
  await expect(rows).toHaveCount(26);
  await expect(rows.first()).toContainText('Reference material');
  await expect(rows.last()).toContainText('Planning note 25');
  await expect(more).toHaveCount(0);

  const tree = page.getByTestId('page-tree');
  await tree.getByRole('button', { name: 'Expand Planning notes' }).click();
  let releaseReplay!: () => void;
  const replay = new Promise<void>((resolve) => {
    releaseReplay = resolve;
  });
  const replayRoute = (url: URL) => url.pathname === childrenPath;
  await page.route(
    replayRoute,
    async (route) => {
      await replay;
      await route.fulfill({ contentType: 'application/json', body: '{' });
    },
    { times: 1 },
  );
  const replayRequest = page.waitForRequest((req) => replayRoute(new URL(req.url())));
  await rowAction(page, 'Planning note 3', 'Rename');
  const rename = page.getByRole('textbox', { name: /^Rename/ });
  await rename.fill('Planning note renamed');
  await rename.press('Enter');
  const main = page.getByRole('main');
  try {
    await replayRequest;
    await expect(main.getByRole('button', { name: 'Refreshing…' })).toBeDisabled();
    await expect(rows).toHaveCount(26);
    await expect(rows.last()).toContainText('Planning note 25');
  } finally {
    releaseReplay();
  }
  await expect(main.getByRole('alert')).toHaveText('Couldn’t refresh folder items. Try again.');
  await expect(rows).toHaveCount(26);
  await main.getByRole('button', { name: 'Retry' }).click();
  await expect(contents.getByRole('link', { name: /Planning note renamed/ })).toBeVisible();
  await expect(rows).toHaveCount(26);
  await expect(rows.last()).toContainText('Planning note 25');
  await expect(more).toHaveCount(0);

  await tree.getByRole('button', { name: 'Load more' }).click();
  await rowAction(page, 'Planning note 25', 'Rename');
  await rename.fill('Final planning note');
  await rename.press('Enter');
  await expect(contents.getByRole('link', { name: 'Final planning note' })).toBeVisible();

  await rowAction(page, 'Planning notes', 'New folder inside');
  await expect(contents.getByRole('link', { name: 'New folder' })).toBeVisible();
  await expect(contents.getByRole('link', { name: 'Planning note 23' })).toBeVisible();
  await expect(rows).toHaveCount(27);
  await expect(more).toHaveCount(0);

  await rowAction(page, 'Planning note 24', 'Move to trash');
  await expect(tree.getByRole('link', { name: 'Planning note 24' })).toHaveCount(0);
  await expect(rows).toHaveCount(26);
  await expect(contents.getByRole('link', { name: 'Planning note 24' })).toHaveCount(0);
  await expect(contents.getByRole('link', { name: 'Final planning note' })).toBeVisible();

  await contents.getByRole('link', { name: /Reference material/ }).click();
  await expect(page).toHaveURL(`/d/${nested.id}`);
  await expect(contents.getByRole('link', { name: /Project brief/ })).toBeVisible();

  const other = await browser.newContext({ storageState: STORAGE_STATE, baseURL });
  try {
    const otherPage = await other.newPage();
    await otherPage.goto(`/d/${folder.id}`);
    await expect(otherPage.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(otherPage.getByTestId('folder-contents')).toHaveCount(0);
    expect((await otherPage.request.get(childrenPath)).status()).toBe(404);
  } finally {
    await other.close();
  }
});

test('refreshes loaded folder pages in one request after renaming the folder', async ({ page }) => {
  // Isolate the rename's own route refresh from the independent live-sync refresh.
  await page.addInitScript(() =>
    Object.defineProperty(window, 'EventSource', { value: undefined }),
  );
  const folder = await apiCreateFolder(page, { name: 'Planning archive' });
  const db = createDb(readFileSync(databaseUrlFile(new URL(page.url()).port), 'utf8'));
  try {
    await db.insert(document).values(
      Array.from({ length: 121 }, (_, i) => ({
        workspaceId: folder.workspaceId,
        ownerId: folder.ownerId,
        folderId: folder.id,
        kind: 'page' as const,
        title: `Archive note ${i + 1}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      })),
    );
  } finally {
    await db.$client.end();
  }

  const childRequests: URL[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === `/api/folders/${folder.id}/children`) childRequests.push(url);
  });
  await page.goto(`/d/${folder.id}`);
  const main = page.getByRole('main');
  const rows = main.getByTestId('folder-contents').getByRole('listitem');
  const more = main.getByRole('button', { name: 'Load more' });
  await expect(rows).toHaveCount(24);
  for (let count = 48; count <= 120; count += 24) {
    await more.click();
    await expect(rows).toHaveCount(count);
  }
  expect(childRequests).toHaveLength(4);
  childRequests.length = 0;

  await rowAction(page, folder.name, 'Rename');
  const input = page.getByRole('textbox', { name: `Rename ${folder.name}` });
  await input.fill('Renamed archive');
  await input.press('Enter');
  await expect(main.getByRole('heading', { name: 'Renamed archive' })).toBeVisible();
  await expect(more).toBeEnabled();
  await expect(rows).toHaveCount(120);
  await expect(rows.last()).toContainText('Archive note 120');
  expect(childRequests).toHaveLength(1);
  expect(childRequests[0]!.searchParams.get('pages')).toBe('4');

  await more.click();
  await expect(rows).toHaveCount(121);
  await expect(rows.last()).toContainText('Archive note 121');
  await expect(more).toHaveCount(0);
});

test('creates a page, writes with the slash menu, and it persists across a reload', async ({
  page,
}) => {
  await evidence33(page, 'home-empty');
  await page.getByRole('button', { name: 'Add to Private' }).click();
  await page.getByRole('menuitem', { name: 'New page' }).click();
  await expect(page).toHaveURL(/\/d\/[0-9a-f-]{36}$/);
  const docUrl = page.url();

  // A new page opens with the title focused.
  const title = page.getByTestId('document-title');
  await expect(title).toBeFocused();
  await page.keyboard.type('Launch plan');
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();

  await page.keyboard.type('/head');
  const menu = page.getByRole('listbox', { name: 'Insert block' });
  await expect(menu).toBeVisible();
  await evidence33(page, 'editor-slash-menu');
  await page.keyboard.press('Shift+Tab');
  await expect(menu).toBeHidden();
  await expect(editor(page)).toBeFocused();
  await expect(editor(page).locator('p').first()).toHaveText('/head');
  await expect(editor(page).locator('h1')).toHaveCount(0);

  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('/head');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Goals');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Ship the documents API.');
  await saved(page);
  await expect(treeRow(page, 'Launch plan')).toBeVisible();
  await expect(page.getByTestId('document-title')).toHaveValue('Launch plan');
  await evidence33(page, 'editor-saved');

  await page.reload();
  await expect(page.getByTestId('document-title')).toHaveValue('Launch plan');
  await expect(editor(page).locator('h1')).toHaveText('Goals');
  await expect(editor(page).getByText('Ship the documents API.')).toBeVisible();
  expect(page.url()).toBe(docUrl);

  // "New note" makes a meeting note, which Home lists under Recent notes.
  await page.getByRole('button', { name: 'New note' }).first().click();
  await expect(page).not.toHaveURL(docUrl);
  await page.keyboard.type('Standup');
  await saved(page);
  await page.goto('/home');
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: /Standup/ })).toBeVisible();
  await expect(main.getByRole('link', { name: /Launch plan/ })).toBeVisible();
  await evidence33(page, 'home-with-notes');
});

test('Move to searches an unloaded deep path and moves a note with the keyboard', async ({
  page,
}) => {
  const note = await apiCreateDocument(page, { title: 'Launch checklist', kind: 'meeting' });
  const projects = await apiCreateFolder(page, { name: 'Projects' });
  const nestedNote = await apiCreateDocument(page, {
    title: 'Project notes',
    folderId: projects.id,
  });
  const current = await apiCreateFolder(page, { name: 'Current', parentId: projects.id });
  const past = await apiCreateFolder(page, { name: 'Past', parentId: projects.id });
  await apiCreateFolder(page, { name: 'Release archive', parentId: past.id });
  const privateFolder = await apiCreateFolder(page, { name: 'Private', parentId: past.id });
  const destination = await apiCreateFolder(page, {
    name: 'Release archive',
    parentId: current.id,
  });
  const db = createDb(readFileSync(databaseUrlFile(new URL(page.url()).port), 'utf8').trim());
  try {
    await db.insert(folderTable).values(
      Array.from({ length: 24 }, (_, i) => ({
        name: `Project folder ${i}`,
        parentId: projects.id,
        workspaceId: projects.workspaceId,
        ownerId: projects.ownerId,
        visibility: 'private' as const,
      })),
    );
  } finally {
    await db.$client.end();
  }

  await page.goto('/home');
  const folderReads: URL[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/folders' || url.pathname === '/api/folders/destinations') {
      folderReads.push(url);
    }
  });
  await rowAction(page, note.title, 'Move to…');
  const picker = page.getByTestId('move-dialog');
  const input = page.getByRole('dialog', { name: `Move ${note.title}` }).getByRole('combobox');
  await expect(picker.getByRole('option')).toHaveText(['Projects']);
  expect(folderReads.map((url) => url.pathname)).toEqual(['/api/folders/destinations']);
  expect(folderReads[0]?.searchParams.get('q')).toBeNull();
  await input.fill('Current / Release archive');
  await expect(picker.getByRole('option', { selected: true })).toHaveText(
    'Projects / Current / Release archive',
  );
  await expect(picker.getByRole('option')).toHaveCount(1);
  const moved = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/documents/${note.id}/move`,
  );
  await input.press('Enter');
  expect((await moved).ok()).toBe(true);
  await expect(picker).toBeHidden();
  const persisted = await page.request.get(`/api/documents/${note.id}`);
  expect((await persisted.json()).folderId).toBe(destination.id);

  await page.getByRole('button', { name: 'Expand Projects' }).click();
  await rowAction(page, nestedNote.title, 'Move to…');
  const nestedInput = page
    .getByRole('dialog', { name: `Move ${nestedNote.title}` })
    .getByRole('combobox');
  await expect(picker.getByRole('option', { name: 'Private (top level)' })).toBeVisible();
  await nestedInput.click();
  await nestedInput.fill('Private');
  await expect(picker.getByRole('option', { selected: true })).toHaveText(
    'Projects / Past / Private',
  );
  await expect(picker.getByRole('option', { name: 'Private (top level)' })).toBeVisible();
  const movedToPrivate = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/documents/${nestedNote.id}/move`,
  );
  await nestedInput.press('Enter');
  expect((await (await movedToPrivate).json()).folderId).toBe(privateFolder.id);
});

test('Move to searches and selects the top-level destination', async ({ page }) => {
  const projects = await apiCreateFolder(page, { name: 'Projects' });
  const note = await apiCreateDocument(page, { title: 'Project notes', folderId: projects.id });
  const db = createDb(readFileSync(databaseUrlFile(new URL(page.url()).port), 'utf8').trim());
  try {
    await db.insert(folderTable).values(
      Array.from({ length: 24 }, (_, i) => ({
        name: `Project folder ${i}`,
        parentId: projects.id,
        workspaceId: projects.workspaceId,
        ownerId: projects.ownerId,
        visibility: 'private' as const,
      })),
    );
  } finally {
    await db.$client.end();
  }

  await page.goto('/home');
  await page.getByRole('button', { name: 'Expand Projects' }).click();
  await rowAction(page, note.title, 'Move to…');
  const input = page.getByRole('dialog', { name: `Move ${note.title}` }).getByRole('combobox');
  const picker = page.getByTestId('move-dialog');
  await input.click();
  await input.fill('root');
  await expect(picker.getByRole('option', { name: 'Private (top level)' })).toBeVisible();
  await input.fill('Private (top level)');
  await expect(picker.getByRole('option', { selected: true })).toHaveText('Private (top level)');
  const moved = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/documents/${note.id}/move`,
  );
  await input.press('Enter');
  expect((await (await moved).json()).folderId).toBeNull();
});

test('folders: create + rename inline, move a shared page into a private folder (confirm), trash + restore', async ({
  page,
}) => {
  // A team workspace, so there is a Shared section.
  const switcher = page.getByTestId('workspace-switcher');
  await switcher.click();
  await page.getByRole('menuitem', { name: 'Create workspace' }).click();
  await page.getByTestId('create-workspace-dialog').getByLabel('Name').fill('Docs Team');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(switcher).toContainText('Docs Team');

  // Shared page.
  await page.getByRole('button', { name: 'Add to Shared' }).click();
  await page.getByRole('menuitem', { name: 'New page' }).click();
  await expect(page.getByTestId('document-title')).toBeFocused();
  await page.keyboard.type('Roadmap');
  await saved(page);
  await expect(
    page.getByTestId('shared-tree').getByRole('link', { name: 'Roadmap' }),
  ).toBeVisible();

  // Private folder, named inline.
  await page.getByRole('button', { name: 'Add to Private' }).click();
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  const rename = page.getByRole('textbox', { name: /^Rename/ });
  await expect(rename).toBeFocused();
  await rename.fill('Drafts');
  await rename.press('Enter');
  await expect(page.getByTestId('page-tree').getByRole('link', { name: 'Drafts' })).toBeVisible();

  // Move to… → Drafts: the page would become private, so the app asks first.
  await rowAction(page, 'Roadmap', 'Move to…');
  const picker = page.getByTestId('move-dialog');
  await expect(picker).toBeVisible();
  await evidence33(page, 'move-dialog');
  await picker.getByRole('option', { name: /Drafts/ }).click();
  const confirm = page.getByTestId('confirm-dialog');
  await expect(confirm).toContainText('Make “Roadmap” private?');
  await evidence33(page, 'move-confirm-private');
  await confirm.getByRole('button', { name: 'Move and make private' }).click();
  await expect(confirm).toBeHidden();

  const privateTree = page.getByTestId('page-tree');
  await expect(privateTree.getByRole('link', { name: 'Roadmap' })).toBeVisible();
  await expect(page.getByTestId('shared-tree').getByRole('link', { name: 'Roadmap' })).toBeHidden();
  await treeSettled(page);
  await page.reload();
  await expect(page.getByText('Private', { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId('workspace-switcher')).toContainText('Docs Team');
  await expect(privateTree.getByRole('link', { name: 'Drafts', exact: true })).toBeVisible();
  await expect(page.getByTestId('document-title')).toHaveValue('Roadmap');
  await evidence33(page, 'tree-after-move');

  // Trash, from the sidebar menu: the open page shows the trash banner, read-only.
  await rowAction(page, 'Roadmap', 'Move to trash');
  await expect(page.getByTestId('trash-banner')).toBeVisible();
  await expect(page.getByTestId('document-title')).toHaveAttribute('readonly', '');
  await expect(privateTree.getByRole('link', { name: 'Roadmap' })).toBeHidden();
  await evidence33(page, 'trashed-page');

  // Restore from the trash dialog: back in its folder.
  await runCommand(page, 'Trash');
  const trash = page.getByTestId('trash-dialog');
  await expect(trash.getByTestId('trash-item')).toHaveCount(1);
  await evidence33(page, 'trash-dialog');
  await trash.getByRole('button', { name: 'Restore' }).click();
  await expect(trash.getByTestId('trash-item')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(privateTree.getByRole('link', { name: 'Roadmap' })).toBeVisible();
  await expect(page.getByTestId('trash-banner')).toBeHidden();

  // Trash again and delete forever.
  await rowAction(page, 'Roadmap', 'Move to trash');
  await runCommand(page, 'Trash');
  await trash.getByRole('button', { name: 'Delete Roadmap forever' }).click();
  await trash.getByRole('button', { name: 'Delete forever' }).click();
  await expect(trash.getByTestId('trash-item')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/home$/);
});

test('drag a page onto a folder; delete the folder (its pages go to the trash)', async ({
  page,
}) => {
  const folder = await apiCreateFolder(page, { name: 'Archive' });
  await apiCreateDocument(page, { title: 'Old notes' });
  await page.goto('/home');
  const tree = page.getByTestId('page-tree');
  await treeRow(page, 'Old notes').dragTo(treeRow(page, 'Archive'));
  await expect(treeRow(page, 'Old notes')).toHaveAttribute('data-node-id', /.+/);
  // Nested: the folder now has an expand toggle and the page sits under it.
  await expect(tree.getByRole('button', { name: 'Collapse Archive' })).toBeVisible();
  await treeSettled(page);
  await page.goto(`/d/${folder.id}`);
  await expect(page.getByRole('main').getByTestId('folder-contents')).toContainText('Old notes');
  await evidence33(page, 'folder-page');

  await rowAction(page, 'Archive', 'Delete folder');
  const confirm = page.getByTestId('confirm-dialog');
  await expect(confirm).toContainText('Delete “Archive”?');
  await confirm.getByRole('button', { name: 'Delete folder' }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(tree.getByRole('link', { name: 'Archive' })).toBeHidden();
  await runCommand(page, 'Trash');
  await expect(page.getByTestId('trash-dialog').getByTestId('trash-item')).toHaveCount(1);
  await page.keyboard.press('Escape');
});

test('edit the body, then rename from the sidebar: no false conflict, the editor keeps saving', async ({
  page,
}) => {
  // The console guard also proves no request failed (a 409 would be logged as a failed load).
  const doc = await apiCreateDocument(page, { title: 'Body first' });
  await page.goto(`/d/${doc.id}`);
  await editor(page).click();
  await page.keyboard.type('First line');
  await saved(page);

  await rowAction(page, 'Body first', 'Rename');
  const rename = page.getByRole('textbox', { name: /^Rename/ });
  await expect(rename).toBeFocused();
  await rename.fill('Renamed in sidebar');
  await rename.press('Enter');
  await expect(treeRow(page, 'Renamed in sidebar')).toBeVisible();
  // The open editor picks up the new title and version…
  await expect(page.getByTestId('document-title')).toHaveValue('Renamed in sidebar');

  // …and keeps saving on top of it.
  await editor(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' and more');
  await saved(page);
  await expect(page.getByTestId('save-status')).not.toHaveAttribute('data-state', 'conflict');

  await page.reload();
  await expect(page.getByTestId('document-title')).toHaveValue('Renamed in sidebar');
  await expect(editor(page).getByText('First line and more')).toBeVisible();
});

test.describe('failed saves', () => {
  test.use({ allowConsoleErrors: true });

  const draft = 'Irreplaceable meeting input';

  async function failDocumentSaves(page: Page, api: string) {
    const endpoint = `**${api}`;
    await page.route(endpoint, (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({
            status: 503,
            json: { error: { code: 'unavailable', message: 'Service unavailable' } },
          })
        : route.continue(),
    );
    return endpoint;
  }

  async function retryAndVerifyDraft(page: Page, endpoint: string, api: string) {
    await page.unroute(endpoint);
    await page.getByRole('button', { name: 'Retry' }).click();
    await saved(page);
    const response = await page.request.get(api);
    expect(response.ok()).toBe(true);
    expect(JSON.stringify((await response.json()).contentJson)).toContain(draft);
  }

  test('Oat navigation warns and reopening restores the draft', async ({ page }, testInfo) => {
    const doc = await apiCreateDocument(page, { title: 'Meeting input' });
    const api = `/api/documents/${doc.id}`;
    const endpoint = await failDocumentSaves(page, api);
    const href = `/d/${doc.id}`;
    await page.goto(href);
    await editor(page).fill(draft);
    await expect(page.getByText('Couldn’t save')).toBeVisible();
    const screenshot = (name: string) =>
      page.screenshot({
        path: testInfo.outputPath(name),
        style: 'nextjs-portal { display: none !important; }',
      });
    await screenshot('01-failed-save-before-leaving.png');

    const home = page.getByRole('link', { name: 'Oat', exact: true });
    const cancel = page.waitForEvent('dialog').then(async (dialog) => {
      await dialog.dismiss();
      expect(dialog.message()).toContain('Leave this page?');
    });
    await home.click();
    await cancel;
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(editor(page)).toHaveText(draft);

    const leave = page.waitForEvent('dialog').then((dialog) => dialog.accept());
    await home.click();
    await leave;
    await expect(page).toHaveURL(/\/home$/);
    await treeRow(page, doc.title).getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(editor(page)).toHaveText(draft);
    await expect(page.getByText('Couldn’t save')).toBeVisible();
    await screenshot('02-failed-save-after-reopening.png');

    await retryAndVerifyDraft(page, endpoint, api);
    await home.click();
    await expect(page).toHaveURL(/\/home$/);
  });

  test('browser Back and Forward restore the failed draft', async ({ page }, testInfo) => {
    const doc = await apiCreateDocument(page, { title: 'Meeting input' });
    const api = `/api/documents/${doc.id}`;
    const endpoint = await failDocumentSaves(page, api);
    await page.reload();
    await treeRow(page, doc.title).getByRole('link').click();
    const documentUrl = new RegExp(`/d/${doc.id}$`);
    await expect(page).toHaveURL(documentUrl);
    await editor(page).fill(draft);
    await expect(page.getByText('Couldn’t save')).toBeVisible();

    const screenshot = (name: string) =>
      page.screenshot({
        path: testInfo.outputPath(name),
        style: 'nextjs-portal { display: none !important; }',
      });
    await page.goBack();
    await expect(page).toHaveURL(/\/home$/);
    await expect(editor(page)).toBeHidden();
    await screenshot('back-forward-01-after-back.png');

    await page.goForward();
    await expect(page).toHaveURL(documentUrl);
    await expect(editor(page)).toHaveText(draft);
    await expect(page.getByText('Couldn’t save')).toBeVisible();
    await screenshot('back-forward-02-after-forward.png');
    await retryAndVerifyDraft(page, endpoint, api);
  });
});

test.describe('conflicts', () => {
  // The 409 itself is logged by the browser as a failed resource load.
  test.use({ allowConsoleErrors: true });

  test('a sidebar rename after a body edit elsewhere re-sends on the new version', async ({
    page,
  }) => {
    const doc = await apiCreateDocument(page, { title: 'Edited elsewhere' });
    await page.goto('/home');
    // Another tab/device edits the body: version 0 → 1; this tab's tree still says 0.
    const res = await page.request.patch(`/api/documents/${doc.id}`, {
      data: {
        baseVersion: 0,
        contentJson: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'From elsewhere' }] }],
        },
      },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(res.status()).toBe(200);

    await rowAction(page, 'Edited elsewhere', 'Rename');
    const rename = page.getByRole('textbox', { name: /^Rename/ });
    await rename.fill('Renamed anyway');
    await rename.press('Enter');
    await expect(treeRow(page, 'Renamed anyway')).toBeVisible();
    await treeSettled(page);
    await expect(page.getByText('This page was renamed elsewhere')).toHaveCount(0);
    await page.goto(`/d/${doc.id}`);
    await expect(page.getByTestId('document-title')).toHaveValue('Renamed anyway');
    await expect(editor(page).getByText('From elsewhere')).toBeVisible();
  });

  test('a stale body edit can be compared and copied before using the saved version', async ({
    page,
    context,
  }) => {
    const doc = await apiCreateDocument(page, { title: 'Shared draft' });
    await page.goto(`/d/${doc.id}`);
    await expect(page.getByTestId('document-title')).toHaveValue('Shared draft');
    // Someone else edits the body first (another tab/device): version 0 → 1.
    const res = await apiUpdateDocument(page, doc.id, {
      baseVersion: 0,
      contentJson: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Their edit' }] }],
      },
    });
    expect(res.status()).toBe(200);

    await editor(page).click();
    await page.keyboard.type('My edit');
    await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'conflict');
    await expect(page.getByTestId('save-status')).toContainText('Not saved');
    await expect(page.getByText('This note changed elsewhere')).toBeVisible();
    await expect(page.getByTestId('document-title')).not.toBeEditable();
    await expect(editor(page)).toHaveAttribute('contenteditable', 'false');
    await expect(editor(page).getByText('My edit')).toBeVisible();
    await evidence33(page, 'conflict');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Compare versions' }).click();
    const compare = page.getByRole('dialog', { name: 'Compare versions' });
    await expect(compare.getByTestId('compare-local')).toContainText('My edit');
    await expect(compare.getByTestId('compare-remote')).toContainText('Their edit');
    await compare.getByRole('button', { name: 'Copy my edits' }).click();
    await expect(compare.getByText('Copied')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'Shared draft\n\nMy edit',
    );
    await evidence33(page, 'conflict-compare');

    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type());
      void dialog.accept();
    });
    await compare.getByRole('button', { name: 'Discard & use latest' }).click();
    await expect(compare).toHaveCount(0);
    await expect(editor(page).getByText('Their edit')).toBeVisible();
    await expect(editor(page).getByText('My edit')).toHaveCount(0);
    await expect(editor(page)).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('document-title')).toBeEditable();
    expect(dialogs).toEqual([]);
  });
});

test('another user’s private page is a plain 404', async ({ page, browser, baseURL }) => {
  const doc = await apiCreateDocument(page, { title: 'Only mine' });
  const other = await browser.newContext({ storageState: STORAGE_STATE, baseURL });
  try {
    const otherPage = await other.newPage();
    // (The status is 200: the shell has streamed by the time the page calls notFound().)
    await otherPage.goto(`/d/${doc.id}`);
    await expect(otherPage.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(otherPage.getByText('Only mine')).toHaveCount(0);
    // And through the API.
    const api = await otherPage.request.get(`/api/documents/${doc.id}`);
    expect(api.status()).toBe(404);
  } finally {
    await other.close();
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('an empty Home offers New note, which opens the new note', async ({ page }) => {
    await page.getByTestId('home-empty').getByRole('button', { name: 'New note' }).click();
    await expect(page).toHaveURL(/\/d\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('document-title').filter({ visible: true })).toBeFocused();
  });
});
