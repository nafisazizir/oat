import { mkdirSync, readFileSync } from 'node:fs';

import { createDb, meeting, transcriptSegment } from '@oat/db';
import type { Browser, Locator, Page, Route } from '@playwright/test';

import type { DocumentSharing, UpdateSharingInput } from '../src/lib/api-types';
import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { apiCreateDocument, apiUpdateDocument } from './docs-helpers';
import { expect, hydrationAware, test } from './fixtures';
import { databaseUrlFile, EVIDENCE_5_3 } from './paths';

/**
 * Task 5.3 in the browser: share a note by link from the document page, open the link in a fresh browser
 * context (no cookies) → read-only content, no editor, no API access; turn the link off → 404; turn it
 * back on → a new link, the old one stays dead.
 */
test.use({ storageState: SIGNED_OUT });

test.beforeEach(async ({ page, baseURL }) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('e2e-share'), baseURL!);
  await expect(page).toHaveURL(/\/home$/);
});

async function evidence(page: Page, name: string) {
  if (!process.env.E2E_SCREENSHOTS) return;
  mkdirSync(EVIDENCE_5_3, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `${EVIDENCE_5_3}${name}.png`,
    style: 'nextjs-portal { display: none !important; }',
  });
}

const NOTE = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 2, origin: 'ai' },
      content: [{ type: 'text', text: 'Decisions' }],
    },
    {
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Ship the share viewer this week.' }],
            },
          ],
        },
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: '<img src=x onerror="window.__pwned=1"> stays text' },
              ],
            },
          ],
        },
      ],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: true },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Draft the plan' }] }],
        },
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Review with the team' }] },
          ],
        },
      ],
    },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Spec: ' },
        {
          type: 'text',
          text: 'example.com',
          marks: [{ type: 'link', attrs: { href: 'https://example.com/spec' } }],
        },
      ],
    },
  ],
};

/** Opens the share dialog on the current document page. */
async function openShare(page: Page) {
  await page.getByTestId('share-button').click();
  const dialog = page.getByTestId('share-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /Private/ })).toBeVisible();
  return dialog;
}

/**
 * Console noise a share 404 produces in `next dev`, and nothing else: Chrome logs the 404 document as a
 * failed resource, and Next.js recovers `notFound()` by rendering the page on the client, where React's
 * dev build warns about the root layout's (server-only) theme script. Anything else — a CSP violation,
 * a hydration error — fails the test.
 */
const EXPECTED_ON_404 = [
  /status of 404/,
  /^Encountered a script tag while rendering React component/,
];

/** A browser context with no cookies at all (a stranger who got the link). */
async function stranger(browser: Browser, options?: Parameters<Browser['newContext']>[0]) {
  const context = await browser.newContext(options);
  const page = hydrationAware(await context.newPage());
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !EXPECTED_ON_404.some((re) => re.test(m.text()))) {
      errors.push(m.text());
    }
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page, errors };
}

test('share via link → a stranger reads it, can’t edit; link off → 404; back on → new link', async ({
  page,
  browser,
}) => {
  const doc = await apiCreateDocument(page, { title: 'Quarterly plan' });
  expect(
    (await apiUpdateDocument(page, doc.id, { baseVersion: 0, contentJson: NOTE })).status(),
  ).toBe(200);
  await page.goto(`/d/${doc.id}`);
  await expect(page.getByTestId('document-title')).toHaveValue('Quarterly plan');

  let dialog = await openShare(page);
  await expect(page.getByTestId('share-summary')).toHaveText('Only you can open this.');
  await expect(dialog.getByRole('radio', { name: /Private/ })).toBeChecked();
  await evidence(page, 'share-dialog-private');

  await dialog.getByText('Anyone with the link', { exact: true }).click();
  const linkInput = dialog.getByTestId('share-link');
  await expect(linkInput).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /Anyone with the link/ })).toBeChecked();
  await expect(page.getByTestId('share-summary')).toContainText('anyone with the link can view');
  const link = await linkInput.inputValue();
  expect(link).toMatch(/\/share\/[A-Za-z0-9_-]{22,}$/);
  await evidence(page, 'share-dialog-link');
  await page.keyboard.press('Escape');
  // The page reflects the change, and the editor keeps saving (sharing doesn't touch the content version).
  // What the note's visibility is — not "Only you", although nobody else is in the workspace yet (D-36).
  await expect(page.getByTestId('visibility-badge')).toHaveText('Everyone in My workspace + link');
  const title = page.getByTestId('document-title');
  await title.fill('Quarterly plan v2');
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved');

  // A stranger with no cookies.
  const anon = await stranger(browser);
  const res = await anon.page.goto(link);
  expect(res?.status()).toBe(200);
  const headers = res!.headers();
  expect(headers['content-security-policy']).toContain(`script-src 'self' 'nonce-`);
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['x-robots-tag']).toBe('noindex, nofollow');
  const view = anon.page.getByTestId('shared-document');
  await expect(view.getByRole('heading', { level: 1, name: 'Quarterly plan v2' })).toBeVisible();
  await expect(view.getByRole('heading', { level: 2, name: 'Decisions' })).toBeVisible();
  await expect(view.getByText('Ship the share viewer this week.')).toBeVisible();
  await expect(view.getByText('<img src=x onerror="window.__pwned=1"> stays text')).toBeVisible();
  expect(await anon.page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(view.getByRole('link', { name: 'example.com' })).toHaveAttribute(
    'rel',
    'noopener noreferrer nofollow',
  );
  await expect(view.getByRole('checkbox')).toHaveCount(2);
  await expect(view.getByRole('checkbox').first()).toBeDisabled();
  await expect(anon.page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  // Read-only: no editor, no title field, no app chrome.
  await expect(anon.page.locator('[contenteditable="true"], textarea')).toHaveCount(0);
  await expect(anon.page.getByTestId('share-button')).toHaveCount(0);
  await expect(anon.page.getByTestId('app-sidebar')).toHaveCount(0);
  await expect(anon.page.getByText('Read-only', { exact: true })).toBeVisible();
  await evidence(anon.page, 'share-view');
  // Hydrated under the CSP: the theme menu works.
  await anon.page.getByTestId('theme-menu').click();
  await expect(anon.page.getByRole('menu')).toBeVisible();
  await anon.page.keyboard.press('Escape');

  // The link opens nothing else: the API still wants a session.
  const api = anon.context.request;
  const origin = new URL(link).origin;
  expect((await api.get(`${origin}/api/documents/${doc.id}`)).status()).toBe(401);
  expect(
    (
      await api.patch(`${origin}/api/documents/${doc.id}`, {
        data: { baseVersion: 2, title: 'pwned' },
        headers: { origin },
      })
    ).status(),
  ).toBe(401);
  expect((await api.get(`${origin}/api/documents/${doc.id}/share`)).status()).toBe(401);

  // Turn the link off → 404 for the stranger.
  dialog = await openShare(page);
  await dialog.getByText('Workspace', { exact: true }).click();
  await expect(dialog.getByTestId('share-link')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const off = await anon.page.goto(link);
  expect(off?.status()).toBe(404);
  await expect(anon.page.getByRole('heading', { name: 'This link isn’t available' })).toBeVisible();
  await expect(anon.page.getByText('Ship the share viewer this week.')).toHaveCount(0);
  await evidence(anon.page, 'share-view-disabled');

  // Back on → a new link; the old one stays dead.
  dialog = await openShare(page);
  await dialog.getByText('Anyone with the link', { exact: true }).click();
  const newLink = await dialog.getByTestId('share-link').inputValue();
  expect(newLink).not.toBe(link);
  // Reset link → yet another; the previous one stops working.
  await dialog.getByRole('button', { name: 'Reset link' }).click();
  await expect(dialog.getByTestId('share-link')).toBeEnabled();
  await expect(dialog.getByTestId('share-link')).not.toHaveValue(newLink);
  const resetLink = await dialog.getByTestId('share-link').inputValue();
  await page.keyboard.press('Escape');
  expect((await anon.page.goto(link))?.status()).toBe(404);
  expect((await anon.page.goto(newLink))?.status()).toBe(404);
  expect((await anon.page.goto(resetLink))?.status()).toBe(200);
  await expect(anon.page.getByText('Ship the share viewer this week.')).toBeVisible();
  await anon.page.emulateMedia({ colorScheme: 'dark' });
  await anon.page.reload();
  await expect(anon.page.locator('html')).toHaveClass(/\bdark\b/); // theme script allowed by CSP hash
  await evidence(anon.page, 'share-view-dark');

  expect(anon.errors, 'console errors in the public viewer').toEqual([]);
  await anon.context.close();
});

test('reopening Share waits for a fresh link after rotation in another session', async ({
  page,
  browser,
  baseURL,
}) => {
  const doc = await apiCreateDocument(page, { title: 'Quarterly plan' });
  await page.goto(`/d/${doc.id}`);
  const dialog = await openShare(page);
  await dialog.getByText('Anyone with the link', { exact: true }).click();
  const link = dialog.getByTestId('share-link');
  await expect(link).toBeVisible();
  const oldLink = await link.inputValue();
  await dialog.getByRole('button', { name: 'Done' }).click();

  const owner = await browser.newContext({ storageState: await page.context().storageState() });
  const guest = await browser.newContext();
  const shareApi = `${baseURL}/api/documents/${doc.id}/share`;
  try {
    expect((await guest.request.get(oldLink)).status()).toBe(200);
    const rotation = await owner.request.patch(shareApi, {
      data: { rotateLink: true },
      headers: { origin: baseURL! },
    });
    expect(rotation.status()).toBe(200);
    expect((await guest.request.get(oldLink)).status()).toBe(404);

    let resume!: () => void;
    const held = new Promise<void>((resolve) => (resume = resolve));
    await page.route(shareApi, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await held;
      await route.continue();
    });

    const reopenRead = page.waitForRequest(
      (request) => request.url() === shareApi && request.method() === 'GET',
    );
    await page.getByTestId('share-button').click();
    await reopenRead;
    try {
      if (process.env.E2E_SCREENSHOTS) {
        await dialog.screenshot({
          path: test.info().outputPath('share-reopen-pending.png'),
          mask: [link],
        });
      }
      await expect(dialog.getByRole('button', { name: 'Copy link' })).toBeHidden();
      await expect(link).toBeHidden();
      await expect(dialog.getByRole('status', { name: 'Loading sharing settings' })).toBeVisible();
    } finally {
      resume();
    }

    await expect(link).toBeVisible();
    const newLink = await link.inputValue();
    expect(newLink).not.toBe(oldLink);
    expect((await guest.request.get(newLink)).status()).toBe(200);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await dialog.getByRole('button', { name: 'Copy link' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(newLink);
  } finally {
    await owner.close();
    await guest.close();
  }
});

test('an unknown or malformed link is a 404 in the public layout', async ({ browser }) => {
  const anon = await stranger(browser);
  for (const path of ['/share/abc123token', `/share/${'A'.repeat(32)}`, '/share/%3Cscript%3E']) {
    const res = await anon.page.goto(path);
    expect(res?.status()).toBe(404);
    await expect(
      anon.page.getByRole('heading', { level: 1, name: 'This link isn’t available' }),
    ).toBeVisible();
    // The public layout (header with "Try Oat"), minus the read-only badge: there is nothing to read (9.3).
    await expect(anon.page.getByRole('link', { name: 'Try Oat' })).toBeVisible();
    await expect(anon.page.getByText('Read-only', { exact: true })).toBeHidden();
    await expect(anon.page.getByTestId('app-sidebar')).toHaveCount(0);
  }
  await evidence(anon.page, 'share-view-unknown');
  expect(anon.errors).toEqual([]);
  await anon.context.close();
});

test('copy link during reset waits for the new link', async ({ page, context, browser }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const doc = await apiCreateDocument(page, { title: 'Design review', kind: 'meeting' });
  await page.goto(`/d/${doc.id}`);
  const dialog = await openShare(page);
  await dialog.getByText('Anyone with the link', { exact: true }).click();
  const input = dialog.getByTestId('share-link');
  const copy = dialog.getByRole('button', { name: 'Copy link' });
  await expect(input).toHaveValue(/\/share\//);
  const oldLink = await input.inputValue();
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const guest = await browser.newContext();
  expect((await guest.request.get(oldLink)).status()).toBe(200);

  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const path = `**/api/documents/${doc.id}/share`;
  await page.route(path, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    await held;
    await route.continue();
  });

  const resetRequest = page.waitForRequest(
    (request) =>
      request.url().endsWith(`/api/documents/${doc.id}/share`) && request.method() === 'PATCH',
  );
  await dialog.getByRole('button', { name: 'Reset link' }).click();
  expect((await resetRequest).postDataJSON()).toEqual({ rotateLink: true });
  try {
    await expect(copy).toBeDisabled();
    await expect(input).toBeDisabled();
    await expect(input).toHaveValue('');
    await expect(
      dialog.locator('[aria-busy="true"]').filter({ has: page.getByTestId('share-link') }),
    ).toBeVisible();
  } finally {
    release();
  }

  await expect(copy).toBeEnabled();
  await expect(input).toBeEnabled();
  const newLink = await input.inputValue();
  expect(newLink).not.toBe(oldLink);
  expect((await guest.request.get(oldLink)).status()).toBe(404);
  expect((await guest.request.get(newLink)).status()).toBe(200);
  await guest.close();
  await copy.click();
  await expect(copy).toHaveText('Copied');
  expect(await clipboard()).toBe(newLink);
});

async function switchContrast(toggle: Locator) {
  return toggle.evaluate((element) => {
    const track = getComputedStyle(element);
    const thumb = getComputedStyle(element.querySelector('[data-slot="switch-thumb"]')!);
    const backgrounds = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      backgrounds.unshift(getComputedStyle(parent).backgroundColor);
    }

    // Use Chromium's sRGB canvas to resolve theme colors and composite translucent layers.
    const canvas = document.createElement('canvas');
    canvas.width = 5;
    canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    const paint = (color: string, x: number, width = 1) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, 0, width, 1);
    };
    paint('white', 0, 5);
    for (const background of backgrounds) paint(background, 0, 5);
    paint(track.backgroundColor, 1, 3);
    if (parseFloat(track.borderTopWidth) > 0) paint(track.borderTopColor, 2);
    paint(thumb.backgroundColor, 3);
    if (track.outlineStyle !== 'none' && parseFloat(track.outlineWidth) > 0) {
      paint(track.outlineColor, 4);
    }

    const luminance = (x: number) => {
      const [r = 0, g = 0, b = 0] = Array.from(ctx.getImageData(x, 0, 1, 1).data, (value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    return {
      boundary: contrast(luminance(2), luminance(0)),
      thumb: contrast(luminance(3), luminance(1)),
      thumbMatchesBorder: thumb.backgroundColor === track.borderTopColor,
      outline: contrast(luminance(4), luminance(0)),
    };
  });
}

test('meeting notes: the transcript toggle (off by default) appears for link sharing', async ({
  page,
}) => {
  const doc = await apiCreateDocument(page, { title: 'Design review', kind: 'meeting' });
  await page.goto(`/d/${doc.id}`);
  const dialog = await openShare(page);
  await expect(dialog.getByTestId('share-transcript')).toHaveCount(0);
  await dialog.getByText('Anyone with the link', { exact: true }).click();
  const toggle = dialog.getByTestId('share-transcript');
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();

  const checkContrast = async (state: string) => {
    await expect(toggle).toBeEnabled();
    await page.mouse.move(0, 0);
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const html = page.locator('html');
      if (theme === 'dark') await expect(html).toHaveClass(/\bdark\b/);
      else await expect(html).not.toHaveClass(/\bdark\b/);
      const { boundary, thumb, thumbMatchesBorder } = await switchContrast(toggle);
      expect(boundary, `${theme} ${state}: track contrast`).toBeGreaterThanOrEqual(3);
      expect(thumb, `${theme} ${state}: thumb contrast`).toBeGreaterThanOrEqual(3);
      if (state === 'unchecked') expect(thumbMatchesBorder, `${theme}: off thumb shade`).toBe(true);

      await page.keyboard.press('Tab');
      await toggle.focus();
      const { outline } = await switchContrast(toggle);
      expect(outline, `${theme} ${state}: focus contrast`).toBeGreaterThanOrEqual(3);
      await toggle.blur();
    }
  };
  await checkContrast('unchecked');
  await toggle.click();
  await expect(toggle).toBeChecked();
  await evidence(page, 'share-dialog-meeting');
  await checkContrast('checked');
  // Persisted: reopen the dialog.
  await page.keyboard.press('Escape');
  const again = await openShare(page);
  await expect(again.getByTestId('share-transcript')).toBeChecked();
});

test('anonymous readers can reach transcript line 5,001 in bounded pages', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const doc = await apiCreateDocument(page, { title: 'Lakeside clinic rollout', kind: 'meeting' });
  const db = createDb(readFileSync(databaseUrlFile(new URL(baseURL!).port), 'utf8').trim(), {
    max: 1,
  });
  const total = 5_001;
  const pageSize = 500;
  const lastText = 'I’ll send the updated clinic checklist to the pilot team tomorrow.';
  const lines = Array.from({ length: total }, (_, i) => {
    const n = i + 1;
    const text =
      n === total
        ? lastText
        : n === total - 1
          ? 'That confirms the Lakeside clinic dates. Thanks, everyone.'
          : `Follow-up ${n}: confirm the handoff with the clinic team.`;
    return { n, text };
  });
  try {
    const [recording] = await db
      .insert(meeting)
      .values({
        documentId: doc.id,
        startedAt: new Date('2026-11-12T15:00:00Z'),
        endedAt: new Date('2026-11-12T17:00:00Z'),
      })
      .returning({ id: meeting.id });
    const rows = lines.map(({ n, text }) => ({
      id: `${doc.id}-${String(n).padStart(4, '0')}`,
      meetingId: recording!.id,
      source: n % 2 === 0 ? ('mic' as const) : ('system' as const),
      speakerLabel: n % 2 === 0 ? 'Riley' : 'Dana',
      startMs: Math.floor(n / 2) * 2_000,
      endMs: Math.floor(n / 2) * 2_000 + 500,
      text,
    }));
    for (let i = 0; i < rows.length; i += 1_000) {
      await db.insert(transcriptSegment).values(rows.slice(i, i + 1_000));
    }
    await db.insert(transcriptSegment).values({
      ...rows[0]!,
      id: `${doc.id}-draft`,
      isFinal: false,
      text: 'Unfinished words',
    });
  } finally {
    await db.$client.end();
  }

  async function share(data: UpdateSharingInput) {
    const res = await page.request.patch(`/api/documents/${doc.id}/share`, {
      data,
      headers: { origin: baseURL! },
    });
    expect(res.status()).toBe(200);
    return (await res.json()) as DocumentSharing;
  }

  const { sharePath } = await share({ visibility: 'link', shareTranscript: true });
  const anon = await stranger(browser);
  const initial = await anon.page.goto(new URL(sharePath!, baseURL).href);
  expect(initial?.status()).toBe(200);
  const transcript = anon.page.getByTestId('shared-transcript');
  const items = transcript.getByRole('listitem');
  const more = transcript.getByRole('button', { name: 'Load more transcript' });
  const initialBytes = (await initial!.body()).byteLength;
  console.log(
    `Public transcript initial response: ${await items.count()} rows, ${initialBytes} decoded bytes`,
  );
  await expect(transcript.getByText(lastText)).toHaveCount(0);
  await expect(more).toBeVisible();
  await expect(items).toHaveCount(pageSize);
  expect(initialBytes).toBeLessThan(500_000);

  const pageBytes: number[] = [];
  let continuationUrl = '';
  for (let loaded = pageSize; loaded < total; loaded += pageSize) {
    const [response] = await Promise.all([
      anon.page.waitForResponse((res) => new URL(res.url()).pathname === `${sharePath}/transcript`),
      more.click(),
    ]);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('no-store');
    expect(response.headers()['referrer-policy']).toBe('no-referrer');
    continuationUrl ||= response.url();
    const bytes = (await response.body()).byteLength;
    pageBytes.push(bytes);
    expect(bytes).toBeLessThan(100_000);
    expect(await response.text()).not.toContain(doc.id);
    await expect(items).toHaveCount(Math.min(total, loaded + pageSize));
    await expect(items.nth(loaded)).toBeFocused();
  }
  console.log(`Public transcript continuation decoded bytes: ${pageBytes.join(', ')}`);
  await expect(transcript.getByText(lastText)).toBeVisible();
  await expect(more).toHaveCount(0);
  expect(await items.locator('p').allTextContents()).toEqual(lines.map(({ text }) => text));
  if (process.env.E2E_SCREENSHOTS) {
    await transcript.getByText(lastText).scrollIntoViewIfNeeded();
    await anon.page.screenshot({
      path: testInfo.outputPath('public-transcript-line-5001.png'),
      style: 'nextjs-portal { display: none !important; }',
    });
  }

  const malformed = new URL(continuationUrl);
  malformed.searchParams.set('cursor', 'invalid');
  expect((await anon.context.request.get(malformed.href)).status()).toBe(404);
  await share({ shareTranscript: false });
  expect((await anon.context.request.get(continuationUrl)).status()).toBe(404);
  expect((await anon.page.reload())?.status()).toBe(200);
  await expect(transcript).toHaveCount(0);
  const rotated = await share({ shareTranscript: true, rotateLink: true });
  expect((await anon.context.request.get(continuationUrl)).status()).toBe(404);
  await share({ visibility: 'workspace' });
  const disabled = new URL(continuationUrl);
  disabled.pathname = `${rotated.sharePath}/transcript`;
  expect((await anon.context.request.get(disabled.href)).status()).toBe(404);
  expect(anon.errors).toEqual([]);
  await anon.context.close();
});

test('public transcript wraps a long URL without widening the phone viewport', async ({
  page,
  baseURL,
  browser,
}, testInfo) => {
  const doc = await apiCreateDocument(page, { title: 'Clinic pilot handoff', kind: 'meeting' });
  const note = 'The Lakeside team will test patient reminders before the Tuesday launch.';
  expect(
    (
      await apiUpdateDocument(page, doc.id, {
        baseVersion: doc.version,
        contentJson: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: note }] }],
        },
      })
    ).status(),
  ).toBe(200);

  const url =
    'https://example.com/pilots/lakeside?campaign=patient-reminder-dry-run&' +
    'tracking=eyJjbGluaWMiOiJsYWtlc2lkZSIsInBpbG90IjoicGF0aWVudC1yZW1pbmRlcnMiLCJwaGFzZSI6ImRyeS1ydW4iLCJhdWRpZW5jZSI6ImZyb250LWRlc2sifQ';
  const lines = [
    { speakerLabel: 'Dana', text: 'Let’s run through the reminder flow on Monday.' },
    { speakerLabel: 'Riley', text: url },
    { speakerLabel: 'Dana', text: 'I’ll send the checklist to the front desk.' },
  ];
  const db = createDb(readFileSync(databaseUrlFile(new URL(baseURL!).port), 'utf8').trim(), {
    max: 1,
  });
  try {
    const [recording] = await db
      .insert(meeting)
      .values({
        documentId: doc.id,
        startedAt: new Date('2026-12-04T15:00:00Z'),
        endedAt: new Date('2026-12-04T15:18:00Z'),
      })
      .returning({ id: meeting.id });
    await db.insert(transcriptSegment).values(
      lines.map((line, index) => ({
        ...line,
        id: `${doc.id}-${index}`,
        meetingId: recording!.id,
        source: index === 1 ? ('mic' as const) : ('system' as const),
        startMs: (index + 1) * 9_000,
        endMs: (index + 1) * 9_000 + 3_000,
      })),
    );
  } finally {
    await db.$client.end();
  }

  const shared = await page.request.patch(`/api/documents/${doc.id}/share`, {
    headers: { origin: baseURL! },
    data: { visibility: 'link', shareTranscript: true } satisfies UpdateSharingInput,
  });
  expect(shared.status()).toBe(200);
  const { sharePath } = (await shared.json()) as DocumentSharing;
  for (const width of [320, 390]) {
    const anon = await stranger(browser, {
      viewport: { width, height: 820 },
      isMobile: true,
      hasTouch: true,
      colorScheme: 'light',
    });
    try {
      expect((await anon.page.goto(new URL(sharePath!, baseURL).href))?.status()).toBe(200);
      await expect(anon.page.getByTestId('shared-content')).toContainText(note);
      const transcript = anon.page.getByTestId('shared-transcript');
      await expect(transcript.getByRole('listitem').locator('p')).toHaveText(
        lines.map(({ text }) => text),
      );
      await anon.page.evaluate(() => document.fonts.ready);
      const { viewport, documentWidth } = await anon.page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        documentWidth: document.documentElement.scrollWidth,
      }));
      expect(viewport).toBe(width);
      expect
        .soft(documentWidth, `document width at a ${width}px viewport`)
        .toBeLessThanOrEqual(width);

      if (process.env.E2E_SCREENSHOTS) {
        for (const theme of ['light', 'dark'] as const) {
          await anon.page.emulateMedia({ colorScheme: theme });
          const html = anon.page.locator('html');
          if (theme === 'dark') await expect(html).toHaveClass(/\bdark\b/);
          else await expect(html).not.toHaveClass(/\bdark\b/);
          await anon.page.screenshot({
            path: testInfo.outputPath(`public-transcript-${width}-${theme}.png`),
            style: 'nextjs-portal { display: none !important; }',
          });
        }
      }
      expect(anon.errors).toEqual([]);
    } finally {
      await anon.context.close();
    }
  }
});

test.describe('optimistic sharing', () => {
  // The refused PATCH logs a 500 in the console; that is the point of the test.
  test.use({ allowConsoleErrors: true });

  test('a failed link reset restores the previous link and Copy', async ({ page }) => {
    const doc = await apiCreateDocument(page, { title: 'Failed link reset' });
    await page.goto(`/d/${doc.id}`);
    const dialog = await openShare(page);
    await dialog.getByText('Anyone with the link', { exact: true }).click();
    const input = dialog.getByTestId('share-link');
    const copy = dialog.getByRole('button', { name: 'Copy link' });
    await expect(input).toHaveValue(/\/share\//);
    const oldLink = await input.inputValue();

    let held: Route | undefined;
    await page.route(`**/api/documents/${doc.id}/share`, (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      held = route;
    });
    await dialog.getByRole('button', { name: 'Reset link' }).click();
    await expect.poll(() => held?.request().postDataJSON()).toEqual({ rotateLink: true });
    try {
      await expect(copy).toBeDisabled();
    } finally {
      await held!.fulfill({
        status: 503,
        json: { error: { code: 'unavailable', message: 'Couldn’t reset the link.' } },
      });
    }
    await expect(page.getByText('Couldn’t reset the link.')).toBeVisible();
    await expect(copy).toBeEnabled();
    await expect(input).toBeEnabled();
    await expect(input).toHaveValue(oldLink);
    await expect(
      dialog.locator('[aria-busy="true"]').filter({ has: page.getByTestId('share-link') }),
    ).toHaveCount(0);
  });

  test('access changes apply at once and roll back with a toast when the server refuses', async ({
    page,
  }) => {
    const doc = await apiCreateDocument(page, { title: 'Optimistic sharing' });
    await page.goto(`/d/${doc.id}`);
    await expect(page.getByTestId('document-title')).toHaveValue('Optimistic sharing');

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/documents/${doc.id}/share`, async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      await held;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'internal', message: 'Sharing is down.' } }),
      });
    });

    const dialog = await openShare(page);
    await expect(dialog.getByRole('radio', { name: /Private/ })).toBeChecked();
    await dialog.getByText('Workspace', { exact: true }).click();
    // Checked before the server has answered.
    await expect(dialog.getByRole('radio', { name: /^Workspace/ })).toBeChecked();

    release();
    await expect(page.getByText('Sharing is down.')).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /Private/ })).toBeChecked();
    await expect(page.getByTestId('share-summary')).toHaveText('Only you can open this.');
  });

  test('two overlapping changes that both fail leave the access the server kept', async ({
    page,
  }) => {
    const doc = await apiCreateDocument(page, { title: 'Two failed changes' });
    await page.goto(`/d/${doc.id}`);
    await expect(page.getByTestId('document-title')).toHaveValue('Two failed changes');

    const held: Route[] = [];
    await page.route(`**/api/documents/${doc.id}/share`, (route) =>
      route.request().method() === 'PATCH' ? held.push(route) : route.fallback(),
    );
    const unavailable = {
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'unavailable', message: 'Sharing is down.' } }),
    };

    let dialog = await openShare(page);
    await dialog.getByText('Workspace', { exact: true }).click();
    await expect.poll(() => held.length).toBe(1);
    // Chosen while the first write is still pending; it waits its turn behind it.
    await dialog.getByText('Anyone with the link', { exact: true }).click();
    await held[0]!.fulfill(unavailable);
    await expect.poll(() => held.length).toBe(2);
    await held[1]!.fulfill(unavailable);

    await expect(dialog.getByRole('radio', { name: /Private/ })).toBeChecked();
    await expect(page.getByTestId('share-summary')).toHaveText('Only you can open this.');
    await evidence(page, 'share-dialog-two-failures');

    await page.keyboard.press('Escape');
    dialog = await openShare(page);
    await expect(dialog.getByRole('radio', { name: /Private/ })).toBeChecked();
  });
});
