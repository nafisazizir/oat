import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createDb, meeting, participant, transcriptSegment } from '@oat/db';
import type { Page } from '@playwright/test';

import type { DocumentDetail } from '../src/lib/api-types';
import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { apiCreateDocument, apiUpdateDocument, unique } from './docs-helpers';
import { expect, test } from './fixtures';
import { databaseUrlFile } from './paths';

/**
 * Task 3.4 on the web: a meeting note shows its header (when it was recorded, attendees) and the transcript in
 * a collapsible, resizable side panel; editors add and remove attendees; clicking a line makes the URL that
 * line's deep link; `?t=` opens the panel at the moment. Meetings and transcripts come from the desktop
 * (sync), so they are written into the e2e database directly here; the desktop → web path is covered by
 * the desktop e2e (`apps/desktop/e2e/meeting.spec.ts`).
 */

const EVIDENCE = fileURLToPath(new URL('../../../docs/tasks/evidence/3.4/', import.meta.url));

// Own user per test: meeting notes and trashed notes would show up on the shared user's home and trash.
test.use({ storageState: SIGNED_OUT, viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page, baseURL }) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('e2e-meeting'), baseURL!);
  await expect(page).toHaveURL(/\/home$/);
});

const TALK = [
  ['system', 'Thanks for joining. Let us go through the pilot timeline first.'],
  ['mic', 'Sure. We planned the Lakeside rollout for early March.'],
  ['system', 'Procurement still needs the security review signed.'],
  ['mic', 'I will send the questionnaire back by Friday.'],
] as const;

/** A recorded meeting note: 40 lines over ~13 minutes, one attendee from the calendar. */
async function seedMeeting(
  page: Page,
  { live = false, title = unique('Lakeside pilot sync'), transcriptLength = 40 } = {},
): Promise<{ doc: DocumentDetail; lines: string[] }> {
  const doc = await apiCreateDocument(page, {
    title,
    kind: 'meeting',
  });
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  const lines = Array.from(
    { length: transcriptLength },
    (_, i) => `${doc.id}-l${String(i).padStart(2, '0')}`,
  );
  try {
    const [m] = await db
      .insert(meeting)
      .values({
        documentId: doc.id,
        startedAt: live ? new Date() : new Date('2026-11-12T15:04:00Z'),
        endedAt: live ? null : new Date('2026-11-12T15:34:20Z'),
      })
      .returning();
    await db.insert(participant).values({
      meetingId: m!.id,
      name: 'Riley Chen',
      email: 'riley@example.com',
      source: 'calendar',
    });
    await db.insert(transcriptSegment).values(
      lines.map((id, i) => {
        const long = transcriptLength > 40;
        const [source, text] = long ? ['mic' as const, `Line ${i + 1}`] : TALK[i % TALK.length]!;
        const startMs = i * (long ? 1_000 : 20_000);
        return {
          id,
          meetingId: m!.id,
          source,
          startMs,
          endMs: startMs + (long ? 500 : 6_000),
          text,
        };
      }),
    );
  } finally {
    await db.$client.end();
  }
  return { doc, lines };
}

async function evidence(page: Page, name: string) {
  if (!process.env.E2E_SCREENSHOTS) return;
  mkdirSync(EVIDENCE, { recursive: true });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(200);
    await page.screenshot({
      path: `${EVIDENCE}${name}-${scheme}.png`,
      style: 'nextjs-portal { display: none !important; }',
    });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

/**
 * Right after a load, a streamed page segment can still sit in the DOM as a hidden copy (`<div hidden
 * id="S:n">`) next to the hydrated one for a moment: wait until it is gone, and match visible elements only.
 */
async function settled(page: Page) {
  await expect(page.locator('div[hidden][id^="S:"]')).toHaveCount(0);
}
const panel = (page: Page) => page.getByTestId('transcript-panel').filter({ visible: true });
const chips = (page: Page) => page.getByTestId('participant-chip').filter({ visible: true });

for (const outcome of ['success', 'failure'] as const) {
  test(`copy transcript feedback: ${outcome}`, async ({ page, context, baseURL }, testInfo) => {
    const { doc } = await seedMeeting(page, { title: 'Lakeside rollout' });
    const saved = await apiUpdateDocument(page, doc.id, {
      baseVersion: doc.version,
      contentJson: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Pilot kickoff · Readiness and next steps' }],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'The rollout is on track for early March. Procurement still needs the security review before kickoff.',
              },
            ],
          },
        ],
      },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
    if (outcome === 'success') {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
    } else {
      await page.addInitScript(() => {
        navigator.clipboard.writeText = async () => {
          throw new DOMException('Clipboard access denied', 'NotAllowedError');
        };
      });
    }
    await page.goto(`/d/${doc.id}`);
    await page.getByTestId('transcript-toggle').click();
    await page.evaluate(() => document.fonts.ready);
    await panel(page).getByRole('button', { name: 'Copy transcript' }).click();
    await page.mouse.move(4, 4);

    if (outcome === 'success') {
      const confirmation = panel(page).locator('header').getByRole('status');
      await expect(confirmation).toHaveText('Transcript copied');
      await expect(confirmation).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
        `0:00 · Them: ${TALK[0][1]}`,
      );
    } else {
      await expect(
        page.getByRole('region', { name: /^Notifications/ }).getByText('Couldn’t copy transcript'),
      ).toBeVisible();
      await expect(panel(page).getByRole('status')).toBeEmpty();
    }

    if (process.env.E2E_SCREENSHOTS) {
      await page.screenshot({
        path: testInfo.outputPath(`${outcome}.png`),
        animations: 'disabled',
        style: 'nextjs-portal { display: none !important; }',
      });
    }
  });
}

for (const { window, transcriptLength, lastLine } of [
  { window: 'initial', transcriptLength: 5_001, lastLine: '1:23:20 · Me: Line 5001' },
  { window: 'centered', transcriptLength: 5_002, lastLine: '1:23:21 · Me: Line 5002' },
]) {
  test(`copy complete transcript from the ${window} window`, async ({
    page,
    context,
    baseURL,
  }, testInfo) => {
    const { doc, lines } = await seedMeeting(page, { transcriptLength });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
    const focused = window === 'centered';
    await page.goto(`/d/${doc.id}${focused ? `?seg=${lines[2_500]}` : ''}`);
    if (!focused) await page.getByTestId('transcript-toggle').click();

    const transcript = panel(page);
    const later = transcript.getByRole('button', { name: 'Load later' });
    const earlier = transcript.getByRole('button', { name: 'Load earlier' });
    await expect(later).toBeVisible();
    if (focused) await expect(earlier).toBeVisible();

    await transcript.getByRole('button', { name: 'Copy transcript' }).click();
    await expect(transcript.locator('header').getByRole('status')).toHaveText('Transcript copied');
    const copied = (await page.evaluate(() => navigator.clipboard.readText())).split('\n');
    expect.soft(copied, 'copied line count').toHaveLength(transcriptLength);
    expect.soft(copied[0], 'first copied line').toBe('0:00 · Me: Line 1');
    expect.soft(copied.at(-1), 'last copied line').toBe(lastLine);
    await expect(later).toBeVisible();
    if (focused) await expect(earlier).toBeVisible();

    if (process.env.E2E_SCREENSHOTS) {
      await testInfo.attach('clipboard-summary', {
        body: JSON.stringify({ count: copied.length, first: copied[0], last: copied.at(-1) }),
        contentType: 'application/json',
      });
      await page.screenshot({ path: testInfo.outputPath('copy-transcript.png') });
    }
  });
}

test.describe('transcript request failures', () => {
  test.use({ allowConsoleErrors: true });

  test('copy complete transcript leaves the clipboard unchanged when a page fails', async ({
    page,
    context,
    baseURL,
  }) => {
    const { doc } = await seedMeeting(page, { transcriptLength: 5_001 });
    await page.route(`**/api/documents/${doc.id}/meeting?transcript=1&afterMs=*`, (route) =>
      route.fulfill({ status: 503 }),
    );
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
    await page.goto(`/d/${doc.id}`);
    await page.evaluate(() => navigator.clipboard.writeText('Keep this text'));
    await page.getByTestId('transcript-toggle').click();
    const transcript = panel(page);
    await expect(transcript.getByRole('button', { name: 'Load later' })).toBeVisible();
    const copy = transcript.getByRole('button', { name: 'Copy transcript' });
    await copy.click();
    await expect(
      page.getByRole('region', { name: /^Notifications/ }).getByText('Couldn’t copy transcript'),
    ).toBeVisible();
    await expect(transcript.locator('header').getByRole('status')).toBeEmpty();
    await expect(copy).toBeEnabled();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Keep this text');
  });

  test('closed transcript omits lines from the document and fetches them on demand', async ({
    page,
  }) => {
    const { doc, lines } = await seedMeeting(page);
    let requests = 0;
    await page.route(`**/api/documents/${doc.id}/meeting?transcript=1`, async (route) => {
      requests++;
      if (requests === 1) await route.fulfill({ status: 503 });
      else await route.continue();
    });
    const response = await page.goto(`/d/${doc.id}`);
    expect(await response!.text()).not.toContain(lines[0]);
    await settled(page);
    const toggle = page.getByTestId('transcript-toggle');
    await expect(toggle).toHaveAccessibleName('Transcript, 40 lines');
    await expect(panel(page)).toHaveCount(0);
    expect(requests).toBe(0);

    await toggle.click();
    await expect(panel(page).getByRole('alert')).toContainText('Could not load the transcript');
    await expect(panel(page).getByTestId('transcript-empty')).toHaveCount(0);
    await panel(page).getByRole('button', { name: 'Retry' }).click();
    const first = panel(page).locator(`[data-segment-id="${lines[0]}"]`);
    await expect(first).toBeVisible();
    expect(requests).toBe(2);
    await panel(page).getByRole('button', { name: 'Hide transcript' }).click();
    await toggle.click();
    await expect(first).toBeVisible();
    expect(requests).toBe(2);
  });
});

test('an in-progress recording still includes the initial transcript with the panel closed', async ({
  page,
}) => {
  const { doc, lines } = await seedMeeting(page, { live: true });
  const response = await page.goto(`/d/${doc.id}`);
  expect(await response!.text()).toContain(lines[0]);
  await expect(page.getByTestId('transcript-toggle')).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test('meeting header, attendees, transcript sheet (collapse, click → deep link)', async ({
  page,
}) => {
  await page.goto('/home');
  const { doc, lines } = await seedMeeting(page);
  await page.goto(`/d/${doc.id}`);
  await settled(page);

  // Header: when and who (from the calendar), no duration.
  const header = page.getByTestId('meeting-header').filter({ visible: true });
  await expect(header.getByTestId('meeting-time')).toContainText('Nov 12');
  await expect(header.getByTestId('meeting-duration')).toHaveCount(0);
  await expect(header.getByTestId('attendees-toggle')).toHaveAccessibleName('Attendee: Riley Chen');
  await page.getByTestId('attendees-toggle').click();
  await expect(chips(page)).toHaveCount(1);
  await expect(chips(page).first()).toHaveAttribute('data-source', 'calendar');
  await expect(chips(page).first()).toContainText('Riley Chen');

  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  const dockRow = page.getByTestId('note-dock-row');
  const toggle = page.getByTestId('transcript-toggle');
  const collapsed = (await toggle.boundingBox())!;
  const background = await toggle.evaluate((node) => getComputedStyle(node).backgroundColor);
  await toggle.click();
  await page.mouse.move(0, 0);
  // Transcript opens around the toggle, without moving it.
  await expect(panel(page)).toBeVisible();
  expect(
    await panel(page).evaluate((node) => parseFloat(getComputedStyle(node).borderTopLeftRadius)),
  ).toBeGreaterThanOrEqual(24);
  await expect(dockRow).toBeHidden();
  await expect(panel(page).locator('footer').getByTestId('transcript-toggle')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(toggle).toHaveCSS('background-color', background);
  await expect.poll(() => toggle.boundingBox()).toEqual(collapsed);
  const expanded = (await panel(page).boundingBox())!;
  expect(expanded.x).toBeLessThan(collapsed.x);
  expect(expanded.y + expanded.height).toBeGreaterThan(collapsed.y + collapsed.height);
  await expect(panel(page).locator('[data-testid=transcript-segment] time')).toHaveCount(0);
  const playback = panel(page).getByRole('region', { name: 'Audio playback' });
  await expect(playback).toContainText('Audio isn’t available in this browser');
  await expect(playback.getByTestId('playback-toggle')).toHaveCount(0);
  await expect(
    panel(page).locator('[data-testid=transcript-segment][data-source=mic]').first(),
  ).toBeVisible();
  await expect(
    panel(page).locator('[data-testid=transcript-segment][data-source=system]').first(),
  ).toBeVisible();
  await evidence(page, 'web-meeting');

  // Attendees: one added through the API (the header has no add for now), removed in the menu (persisted).
  const added = await page.request.post(`/api/documents/${doc.id}/participants`, {
    headers: { origin: new URL(page.url()).origin },
    data: { name: 'Dana Scully', email: 'dana@example.com' },
  });
  expect(added.status()).toBe(201);
  await page.reload();
  await settled(page);
  await page.getByTestId('attendees-toggle').click();
  await expect(chips(page)).toHaveCount(2);
  await expect(chips(page).nth(1)).toHaveAttribute('data-source', 'manual');
  await evidence(page, 'web-attendees');
  // Removal is optimistic: the chip goes at once, so wait for the server before reloading.
  const removed = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && /\/participants\//.test(r.url()) && r.ok(),
  );
  await page.getByRole('button', { name: 'Remove Dana Scully' }).click();
  await expect(chips(page)).toHaveCount(1);
  await removed;
  await page.reload();
  await settled(page);
  await page.getByTestId('attendees-toggle').click();
  await expect(chips(page)).toHaveCount(1);
  await page.keyboard.press('Escape');

  const actions = panel(page).locator('header');
  await expect(actions.getByRole('button')).toHaveCount(2);
  await expect(actions.getByRole('button', { name: 'Copy transcript' })).toBeEnabled();
  await expect(actions.getByRole('button', { name: 'Hide transcript' })).toBeVisible();
  await expect(panel(page).getByTestId('transcript-segment').first()).toBeVisible();

  // Collapse: hidden (remembered), reopened from the header.
  await page.getByRole('button', { name: 'Hide transcript' }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.reload();
  await settled(page);
  await expect(page.getByTestId('meeting-header').filter({ visible: true })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await evidence(page, 'web-collapsed');
  await toggle.press('Enter');
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator('footer').getByTestId('transcript-toggle')).toBeFocused();

  // Clicking a line picks it: highlighted, and the URL is now its deep link.
  await panel(page)
    .getByRole('button', { name: /^Them at 0:40:/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/d/${doc.id}\\?t=40&seg=${lines[2]}$`));
  await expect(panel(page).locator('[data-focused]')).toHaveAttribute('data-segment-id', lines[2]!);
  await page.reload();
  await settled(page);
  await expect(panel(page).locator('[data-focused]')).toHaveAttribute('data-segment-id', lines[2]!);
});

test('a ?t= deep link opens the (collapsed) panel at that moment', async ({ page }) => {
  await page.goto('/home');
  const { doc, lines } = await seedMeeting(page);
  // Closed by default: the link must open it anyway.
  await page.goto(`/d/${doc.id}`);
  await settled(page);
  await expect(panel(page)).toHaveCount(0);

  // 11:45 into the meeting → the line spoken then (line 35 starts at 11:40), far down the list.
  const linked = await page.goto(`/d/${doc.id}?t=705`);
  expect(await linked!.text()).toContain(lines[35]);
  await settled(page);
  const focused = panel(page).locator('[data-focused]');
  await expect(focused).toHaveAttribute('data-segment-id', lines[35]!);
  await expect(focused).toBeInViewport();
  await evidence(page, 'web-deep-link');

  // Narrow window: the same transcript sheet stays visible.
  await page.setViewportSize({ width: 820, height: 900 });
  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).not.toHaveAttribute('data-width');
  await expect(page.getByTestId('note-editor')).toBeVisible();
});

test('a deep link past 5,000 lines lands on the exact line, allows paging earlier, and does not fake a missing target', async ({
  page,
}) => {
  await page.goto('/home');
  const doc = await apiCreateDocument(page, {
    title: unique('Long transcript meeting'),
    kind: 'meeting',
  });
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  const total = 5001;
  const lastId = `${doc.id}-scout-${total}`;
  try {
    const [m] = await db
      .insert(meeting)
      .values({
        documentId: doc.id,
        startedAt: new Date('2026-11-12T15:00:00Z'),
        endedAt: new Date('2026-11-12T17:00:00Z'),
      })
      .returning();
    const rows = Array.from({ length: total }, (_, idx) => {
      const n = idx + 1;
      return {
        id: `${doc.id}-scout-${n}`,
        meetingId: m!.id,
        source: (n % 2 === 0 ? 'mic' : 'system') as 'mic' | 'system',
        startMs: n * 1000,
        endMs: n * 1000 + 500,
        text: `Segment ${n}`,
      };
    });
    for (let i = 0; i < rows.length; i += 1000) {
      await db.insert(transcriptSegment).values(rows.slice(i, i + 1000));
    }
  } finally {
    await db.$client.end();
  }

  // Deep link to line 5,001: opens the windowed transcript centered on scout-5001, not line 5,000.
  await page.goto(`/d/${doc.id}?t=5001&seg=${encodeURIComponent(lastId)}`);
  await settled(page);
  const focused = panel(page).locator('[data-focused]');
  await expect(focused).toHaveAttribute('data-segment-id', lastId);
  await expect(focused).toBeInViewport();
  await expect(panel(page).getByTestId('transcript-earlier-bar')).toBeVisible();
  await expect(panel(page).getByTestId('transcript-more-bar')).toHaveCount(0);

  // Loading earlier lines fetches the rest of the transcript back to line 1.
  const earlierRes = page.waitForResponse(
    (r) =>
      r.request().method() === 'GET' &&
      r.url().includes(`/api/documents/${doc.id}/meeting`) &&
      r.url().includes('beforeMs=') &&
      r.ok(),
    { timeout: 30_000 },
  );
  await panel(page).getByTestId('transcript-load-earlier').click();
  await earlierRes;
  await expect(panel(page).getByTestId('transcript-earlier-bar')).toHaveCount(0);
  await expect(panel(page).locator('[data-focused]')).toHaveAttribute('data-segment-id', lastId);

  // A deep link to a missing segment does not silently highlight a boundary line.
  await page.goto(`/d/${doc.id}?seg=does-not-exist`);
  await settled(page);
  await expect(panel(page).getByTestId('transcript-focus-missing')).toBeVisible();
  await expect(panel(page).locator('[data-focused]')).toHaveCount(0);
  await expect(panel(page).getByTestId('transcript-more-bar')).toBeVisible();
});

test('a trashed meeting note is read-only: no attendee changes', async ({ page }) => {
  await page.goto('/home');
  const { doc } = await seedMeeting(page);
  const res = await page.request.delete(`/api/documents/${doc.id}`, {
    headers: { origin: new URL(page.url()).origin },
  });
  expect(res.status()).toBe(200);
  await page.goto(`/d/${doc.id}`);
  await settled(page);
  await expect(page.getByTestId('trash-banner')).toBeVisible();
  await page.getByTestId('attendees-toggle').click();
  await expect(chips(page)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Remove Riley Chen' })).toHaveCount(0);
});
