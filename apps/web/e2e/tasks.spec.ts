import { mkdirSync, readFileSync } from 'node:fs';

import { createDb, meeting, participant, transcriptSegment } from '@oat/db';
import { syncActionItems } from '@oat/indexing';
import type { Page } from '@playwright/test';

import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { apiCreateDocument, apiUpdateDocument, runCommand, unique } from './docs-helpers';
import { expect, test } from './fixtures';
import { databaseUrlFile, EVIDENCE_8_4 } from './paths';
import { verifyFeatureSurface } from './feature-surfaces';

/**
 * Task 8.4 in the browser: action items in a meeting note get an owner (picker) and a due date (picker), survive
 * enhancement (mock LLM), show up in My tasks (the index worker in `web-server.ts` extracts them from the change
 * log), and ticking one there updates the note.
 */

test.use({ storageState: SIGNED_OUT });

test.beforeEach(async ({ page, baseURL }) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('e2e-tasks'), baseURL!);
  await expect(page).toHaveURL(/\/home$/);
});

const editor = (page: Page) => page.getByRole('textbox', { name: 'Note' });
const saved = (page: Page) =>
  expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved');

async function seedMeeting(page: Page, documentId: string) {
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  try {
    const [m] = await db
      .insert(meeting)
      .values({ documentId, startedAt: new Date(), endedAt: new Date(Date.now() + 30 * 60_000) })
      .returning();
    await db
      .insert(participant)
      .values([
        { meetingId: m!.id, name: 'Riley Chen', email: 'riley@client.test', source: 'calendar' },
      ]);
    const lines = [
      ['system', 'We want to start with a pilot in two clinics.'],
      ['mic', 'I will send the pilot proposal tomorrow.'],
      ['system', 'Riley will book a room for the kickoff.'],
    ] as const;
    await db.insert(transcriptSegment).values(
      lines.map(([source, text], i) => ({
        id: `${documentId}-s${i}`,
        meetingId: m!.id,
        source,
        startMs: i * 6000,
        endMs: i * 6000 + 5000,
        text,
      })),
    );
  } finally {
    await db.$client.end();
  }
}

async function evidence(page: Page, name: string, fullPage = false) {
  if (!process.env.E2E_SCREENSHOTS) return;
  mkdirSync(EVIDENCE_8_4, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${EVIDENCE_8_4}${name}.png`,
    fullPage,
    style: 'nextjs-portal { display: none !important; }',
  });
}

const taskRow = (page: Page, text: string) =>
  editor(page).locator('li[data-type="taskItem"]').filter({ hasText: text });

test('note task metadata wraps without squeezing the task text', async ({ page }) => {
  const text = 'Send the revised proposal before the kickoff';
  const doc = await apiCreateDocument(page, { title: 'Kickoff notes' });
  const updated = await apiUpdateDocument(page, doc.id, {
    baseVersion: doc.version,
    contentJson: {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: {
                checked: false,
                owner: { name: 'Alexandria Catherine Montgomery-Wellington' },
                due: '2027-01-26',
              },
              content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
            },
          ],
        },
      ],
    },
  });
  expect(updated.status(), await updated.text()).toBe(200);

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(`/d/${doc.id}`);
  const row = taskRow(page, text);
  const content = row.locator('.oat-task-content');
  const meta = row.getByTestId('task-meta');
  const due = meta.getByRole('button', { name: /^Due / });
  await expect(content).toHaveText(text);
  await expect(meta.getByRole('button', { name: /^Assigned to / })).toBeVisible();
  await expect(due).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const task = (await content.boundingBox())!;
    const chips = (await meta.boundingBox())!;

    expect(task.width).toBeGreaterThan(180);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    if (width < 1280) {
      expect(chips.y).toBeGreaterThanOrEqual(task.y + task.height);
      expect(chips.x).toBeCloseTo(task.x);
    } else {
      const date = (await due.boundingBox())!;
      expect(chips.y).toBeCloseTo(task.y);
      expect(chips.x).toBeGreaterThan(task.x + task.width);
      expect(date.x + date.width).toBeCloseTo(chips.x + chips.width);
    }
  }
});

test('My tasks can load the tail of a 505-task checklist', async ({ page }) => {
  const note = await apiCreateDocument(page, { title: 'Launch checklist' });
  const labels = Array.from({ length: 505 }, (_, i) => `Launch work item ${i + 1}`);
  const updated = await apiUpdateDocument(page, note.id, {
    baseVersion: note.version,
    contentJson: {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: labels.map((text) => ({
            type: 'taskItem',
            attrs: { checked: false, due: '2026-01-05' },
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          })),
        },
      ],
    },
  });
  expect(updated.status(), await updated.text()).toBe(200);
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  try {
    await syncActionItems(db, note.id);
  } finally {
    await db.$client.end();
  }

  await page.goto('/tasks?view=created');
  const rows = page.getByTestId('task-row');
  const tail = page.getByRole('link', { name: labels.at(-1)!, exact: true });
  const more = page.getByRole('button', { name: 'Load more tasks' });
  await expect(rows).toHaveCount(500);
  await expect(tail).toHaveCount(0);

  const screenshotPrefix = process.env.E2E_TASKS_PAGING_SCREENSHOT_PREFIX;
  async function capture(phase: string) {
    if (!screenshotPrefix) return;
    await page.evaluate(() => document.fonts.ready);
    await rows.last().evaluate((row) => {
      row.scrollIntoView({ block: 'end' });
      for (let node = row.parentElement; node; node = node.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(node).overflowY))
          node.scrollTop = node.scrollHeight;
      }
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      if (colorScheme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/);
      else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
      await page.screenshot({
        path: `${screenshotPrefix}-${phase}-${colorScheme}.png`,
        animations: 'disabled',
        style: 'nextjs-portal { display: none !important; }',
      });
    }
  }
  await capture('first-page');
  await expect(more).toBeVisible();
  const [continuation] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/tasks' && url.searchParams.has('cursor');
    }),
    more.click(),
  ]);
  expect(continuation.status()).toBe(200);
  await expect(rows).toHaveCount(505);
  await expect(page.getByTestId('task-group')).toHaveCount(1);
  await expect(tail).toBeVisible();
  await expect(more).toHaveCount(0);
  await capture('last-page');
  await tail.click();
  await expect(page).toHaveURL(new RegExp(`/d/${note.id}\\?block=`));
});

test('native due date follows the app theme rather than the OS', async ({ page }) => {
  const doc = await apiCreateDocument(page, { title: 'Pilot kickoff' });
  const path = `/d/${doc.id}`;
  const task = 'Send the pilot proposal';
  await page.goto(path);
  await editor(page).click();
  await page.keyboard.type(`[] ${task}`);
  await saved(page);

  for (const [theme, os] of [
    ['Dark', 'light'],
    ['Light', 'dark'],
  ] as const) {
    await page.emulateMedia({ colorScheme: os });
    await page.goto('/settings');
    await page.getByRole('button', { name: /^Theme:/ }).click();
    await page.getByRole('menuitemradio', { name: theme, exact: true }).click();
    await expect(page.getByRole('button', { name: `Theme: ${theme}` })).toBeVisible();

    await page.goto(path);
    await taskRow(page, task).hover();
    await taskRow(page, task).getByRole('button', { name: 'Set due date' }).click();
    const input = page.getByTestId('task-due-picker').getByLabel('Due date');
    await expect(input).toHaveCSS('color-scheme', theme.toLowerCase());
  }
});

test('assign + date a task, enhance, find it in My tasks, tick it there → the note is updated', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const title = unique('Pilot kickoff');
  const doc = await apiCreateDocument(page, { title, kind: 'meeting' });
  await seedMeeting(page, doc.id);
  await page.goto(`/d/${doc.id}`);

  // Two to-dos, typed as a checklist.
  await editor(page).click();
  await page.keyboard.type('[] Send the pilot proposal');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Book a room for the kickoff');
  await expect(editor(page).locator('li[data-type="taskItem"]')).toHaveCount(2);

  // Assign the first to me from the picker, due tomorrow.
  const first = taskRow(page, 'Send the pilot proposal');
  await first.hover();
  await first.getByRole('button', { name: 'Assign task' }).click();
  const picker = page.getByTestId('task-owner-picker');
  await expect(picker.getByRole('option').first()).toBeVisible();
  await evidence(page, 'owner-picker');
  await picker.getByRole('option').first().click();
  await expect(first.getByRole('button', { name: /^Assigned to / })).toBeVisible();
  await first.hover();
  await first.getByRole('button', { name: 'Set due date' }).click();
  await page.getByTestId('task-due-picker').getByRole('button', { name: 'Tomorrow' }).click();
  await expect(first.getByRole('button', { name: /^Due Tomorrow/ })).toBeVisible();

  // The second goes to an attendee by typed name search.
  const second = taskRow(page, 'Book a room');
  await second.hover();
  await second.getByRole('button', { name: 'Assign task' }).click();
  await page.getByTestId('task-owner-picker').getByRole('combobox').fill('Riley');
  await page
    .getByTestId('task-owner-picker')
    .getByRole('option', { name: /Riley Chen/ })
    .click();
  await expect(
    second.getByRole('button', { name: 'Assigned to Riley Chen. Change' }),
  ).toBeVisible();
  await saved(page);
  await evidence(page, 'editor-chips');

  // Enhance (mock LLM): my tasks stay tasks, with their owners and due dates.
  await page.getByTestId('enhance-button').click();
  await expect(page.getByText('Notes enhanced')).toBeVisible({ timeout: 60_000 });
  await expect(taskRow(page, 'Send the pilot proposal')).toHaveCount(1);
  await expect(
    taskRow(page, 'Send the pilot proposal').getByRole('button', { name: /^Assigned to / }),
  ).toBeVisible();
  await expect(
    taskRow(page, 'Book a room').getByRole('button', { name: 'Assigned to Riley Chen. Change' }),
  ).toBeVisible();

  // My tasks (⌘K palette): the worker picks the note up from the change log within a moment.
  await runCommand(page, 'My tasks');
  await expect(page).toHaveURL(/\/tasks/);
  const row = page.getByTestId('task-row').filter({ hasText: 'Send the pilot proposal' });
  await expect(async () => {
    await page.reload();
    await expect(row).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await expect(row.getByTestId('task-owner')).toHaveText(/You/);
  await expect(row.getByTestId('task-due')).toHaveText(/Tomorrow/);
  // Assigned to someone else: only under "All in workspace".
  await expect(page.getByTestId('task-row').filter({ hasText: 'Book a room' })).toHaveCount(0);
  await page.getByTestId('tasks-view-all').click();
  const other = page.getByTestId('task-row').filter({ hasText: 'Book a room' });
  await expect(other).toBeVisible();
  await expect(other.getByTestId('task-owner')).toHaveText(/Riley Chen/);
  await expect(page.getByTestId('task-group').first()).toContainText(title);
  await evidence(page, 'my-tasks');
  await verifyFeatureSurface(page, 'tasks');

  // Tick it here → its note is updated, and Undo is offered while the note link remains clickable.
  await row.getByRole('checkbox').check();
  await expect(row).toHaveAttribute('data-done', 'true');
  await expect(row.getByRole('checkbox')).toBeEnabled();
  await expect(row.getByTestId('task-undo')).toBeVisible();
  await evidence(page, 'my-tasks-done');

  // The link jumps to the block in the note, which shows it done.
  await row.getByRole('link', { name: 'Send the pilot proposal' }).click();
  await expect(page).toHaveURL(new RegExp(`/d/${doc.id}\\?block=`));
  const target = taskRow(page, 'Send the pilot proposal');
  await expect(target).toHaveAttribute('data-checked', 'true');
  await expect(target).toHaveAttribute('data-block-highlight', '');
  await evidence(page, 'block-link');

  // Stored, not just shown: after a reload the note still has it ticked and the list agrees.
  await page.reload();
  await expect(taskRow(page, 'Send the pilot proposal')).toHaveAttribute('data-checked', 'true');
  await page.goto('/tasks?view=assigned&status=done');
  await expect(
    page.getByTestId('task-row').filter({ hasText: 'Send the pilot proposal' }),
  ).toBeVisible();
});

test('an open My tasks page moves to the new day at local midnight', async ({ page }) => {
  const doc = await apiCreateDocument(page, { title: unique('Midnight') });
  const updated = await apiUpdateDocument(page, doc.id, {
    baseVersion: doc.version,
    contentJson: {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false, due: '2026-12-05' },
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'File the report' }] },
              ],
            },
          ],
        },
      ],
    },
  });
  expect(updated.status(), await updated.text()).toBe(200);
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  try {
    await syncActionItems(db, doc.id);
  } finally {
    await db.$client.end();
  }

  // One minute before local midnight (in the browser's own zone).
  await page.clock.install({ time: new Date(2026, 11, 5, 23, 59) });
  await page.goto('/tasks?view=created');
  const row = page.getByTestId('task-row').filter({ hasText: 'File the report' });
  await expect(row.getByTestId('task-due')).toHaveText(/Today/);

  const nextDay = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get('today') === '2026-12-06',
  );
  await page.clock.runFor('02:00');
  await nextDay;
  await expect(row.getByTestId('task-due')).toHaveText(/Yesterday/);

  const overdue = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/tasks' && url.searchParams.get('due') === 'overdue';
  });
  await page.getByRole('combobox', { name: 'Due date' }).click();
  await page.getByRole('option', { name: 'Overdue' }).click();
  expect(new URL((await overdue).url()).searchParams.get('today')).toBe('2026-12-06');
  await expect(row).toBeVisible();
});

test('⌘K opens My tasks; empty state when nothing is assigned', async ({ page }) => {
  await page.goto('/home');
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('option', { name: 'My tasks' }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByRole('heading', { name: 'My tasks' })).toBeVisible();
  await expect(page.getByText('Nothing assigned to you')).toBeVisible();
  await evidence(page, 'my-tasks-empty');
});

test('the My tasks toolbar fits narrow phone viewports', async ({ page }) => {
  const doc = await apiCreateDocument(page, { title: 'Pilot kickoff' });
  const tasks = ['Send the pilot proposal', 'Book a room for the kickoff', 'Confirm the agenda'];
  const updated = await apiUpdateDocument(page, doc.id, {
    baseVersion: doc.version,
    contentJson: {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: tasks.map((text) => ({
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          })),
        },
      ],
    },
  });
  expect(updated.status(), await updated.text()).toBe(200);
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  try {
    await syncActionItems(db, doc.id);
  } finally {
    await db.$client.end();
  }

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/tasks?view=created');
  await expect(page.getByTestId('task-row')).toHaveCount(tasks.length);
  await page.evaluate(() => document.fonts.ready);

  const tabList = page.getByRole('tablist', { name: 'Whose tasks' });
  const toolbar = tabList.locator('..');
  const screenshotPrefix = process.env.E2E_TASKS_TOOLBAR_SCREENSHOT_PREFIX;
  for (const width of [320, 390, ...(screenshotPrefix ? [1440] : [])]) {
    await page.setViewportSize({ width, height: 844 });
    if (screenshotPrefix) {
      await page.screenshot({
        path: `${screenshotPrefix}-${width}.png`,
        animations: 'disabled',
        style: 'nextjs-portal { display: none !important; }',
      });
    }

    const root = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect.soft(root.scroll, `document at ${width}px`).toBeLessThanOrEqual(root.client);

    const { scroll, client, controlsFit } = await toolbar.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const controls = element.querySelectorAll('[role="tab"], [role="combobox"]');
      return {
        scroll: element.scrollWidth,
        client: element.clientWidth,
        controlsFit: [...controls].every((control) => {
          const { left, right } = control.getBoundingClientRect();
          return left >= bounds.left && right <= bounds.right;
        }),
      };
    });
    expect.soft(scroll, `toolbar at ${width}px`).toBeLessThanOrEqual(client);
    expect.soft(controlsFit, `controls inside the toolbar at ${width}px`).toBe(true);
  }
});

test('completing a task in Open offers Undo then removes it; All keeps completed rows', async ({
  page,
}) => {
  const doc = await apiCreateDocument(page, { title: unique('Open filter check') });
  const updated = await apiUpdateDocument(page, doc.id, {
    baseVersion: doc.version,
    contentJson: {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Send follow-up' }] }],
            },
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Confirm next steps' }] },
              ],
            },
          ],
        },
      ],
    },
  });
  expect(updated.status(), await updated.text()).toBe(200);
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  try {
    await syncActionItems(db, doc.id);
  } finally {
    await db.$client.end();
  }

  await page.goto('/tasks?view=created&status=open');
  const firstRow = page.getByTestId('task-row').filter({ hasText: 'Send follow-up' });
  const secondRow = page.getByTestId('task-row').filter({ hasText: 'Confirm next steps' });
  await expect(firstRow).toBeVisible();
  await expect(secondRow).toBeVisible();

  // Clicking Undo within the undo window cancels removal and persists open.
  await firstRow.getByRole('checkbox').check();
  await expect(firstRow).toHaveAttribute('data-done', 'true');
  await expect(firstRow.getByTestId('task-undo')).toBeVisible();
  await firstRow.getByTestId('task-undo').click();
  await expect(firstRow).not.toHaveAttribute('data-done', 'true');
  await expect(firstRow.getByTestId('task-undo')).toHaveCount(0);
  await page.waitForTimeout(4_500);
  await expect(firstRow).toBeVisible();

  // Completing without Undo removes the row from Open after the undo window.
  await firstRow.getByRole('checkbox').check();
  await expect(firstRow.getByTestId('task-undo')).toBeVisible();
  await expect(firstRow).toHaveCount(0, { timeout: 8_000 });
  await expect(secondRow).toBeVisible();

  // Under All, completing a task keeps it in the list without Undo or removal.
  await page.goto('/tasks?view=created&status=all');
  await expect(firstRow).toHaveAttribute('data-done', 'true');
  await secondRow.getByRole('checkbox').check();
  await expect(secondRow).toHaveAttribute('data-done', 'true');
  await expect(secondRow.getByTestId('task-undo')).toHaveCount(0);
  await page.waitForTimeout(4_500);
  await expect(secondRow).toBeVisible();

  // Returning to Open shows the empty state since both tasks are done.
  await page.goto('/tasks?view=created&status=open');
  await expect(page.getByTestId('tasks-empty')).toBeVisible();
});
