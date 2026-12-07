import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { account, createDb, meeting, user } from '@oat/db';
import { type Page } from '@playwright/test';
import { and, eq } from 'drizzle-orm';

import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { apiCreateDocument, unique } from './docs-helpers';
import { expect, test } from './fixtures';
import { databaseUrlFile, EVIDENCE_7_3, EVIDENCE_7_4, mocksUrlFile } from './paths';

/**
 * 7.4: connect Google Calendar (mock OIDC issuer for consent, the in-process gcal mock from
 * `e2e/web-server.ts` for the API) → Home lists the fixture week's next meetings → disconnect. The mock's
 * `next-week` anchor puts the fixture week (Sun-night release window, then Mon 16 – Fri 20 Nov shapes) on the
 * first Monday after now, so the list is the same whenever this runs.
 */
test.use({ storageState: SIGNED_OUT, viewport: { width: 1280, height: 800 } });
// Tests share one in-process mock Google Calendar; keep them serial so inserted events don't race.
test.describe.configure({ mode: 'serial' });

/** A meeting note recorded at `startedAt` for half an hour (recordings come from the desktop: written directly). */
async function seedRecordedNote(page: Page, title: string, startedAt: Date): Promise<string> {
  const doc = await apiCreateDocument(page, { title: unique(title), kind: 'meeting' });
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  try {
    await db.insert(meeting).values({
      documentId: doc.id,
      startedAt,
      endedAt: new Date(startedAt.getTime() + 30 * 60_000),
    });
  } finally {
    await db.$client.end();
  }
  return doc.id;
}

/** Screenshot for docs/tasks/evidence/7.4 — only when `E2E_SCREENSHOTS` is set (tracked files). */
async function evidence(page: Page, name: string, dir = EVIDENCE_7_4) {
  if (!process.env.E2E_SCREENSHOTS) return;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `${dir}${name}.png`,
    style: 'nextjs-portal { display: none !important; }',
  });
}

test('connect Google Calendar → upcoming meetings on Home → disconnect', async ({
  page,
  baseURL,
  playwright,
}) => {
  const email = uniqueAddress('e2e-gcal');
  await page.goto('/sign-in');
  await signInWithMagicLink(page, email, baseURL!);
  await expect(page).toHaveURL(/\/home$/);

  // Not connected: Home invites to connect.
  // Role queries skip the hidden copy React keeps while it swaps in a streamed Suspense boundary.
  const upcoming = page.getByRole('region', { name: 'Coming up' });
  await expect(upcoming).toHaveCount(0);
  await evidence(page, 'home-not-connected');
  await page.getByTestId('home-empty').getByRole('link', { name: 'Connect calendar' }).click();
  await expect(page).toHaveURL(/\/settings\/integrations$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Integrations' })).toBeVisible();
  await expect(page.getByTestId('google-calendar-status')).toHaveText('Not connected');
  await evidence(page, 'integrations-not-connected');

  // Consent at the (mock) Google issuer: calendar.readonly, offline, separate callback.
  await page.getByRole('button', { name: 'Connect Google Calendar' }).click();
  await page.waitForURL(/localhost:18089\/google\/authorize/);
  const authorize = new URL(page.url());
  expect(authorize.searchParams.get('scope')).toContain(
    'https://www.googleapis.com/auth/calendar.readonly',
  );
  expect(authorize.searchParams.get('access_type')).toBe('offline');
  expect(authorize.searchParams.get('redirect_uri')).toBe(
    `${baseURL}/api/auth/callback/google-calendar`,
  );
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await page.waitForURL(/\/settings\/integrations\?connected=google-calendar$/, {
    waitUntil: 'load',
  });
  await expect(page.getByTestId('google-calendar-status')).toHaveText('Connected');
  await expect(page.getByTestId('google-calendar-account')).toHaveText(email);
  await expect(
    page.getByRole('status').filter({ hasText: 'Google Calendar is connected' }),
  ).toBeVisible();
  await evidence(page, 'integrations-connected');

  // Home: the next five events of the fixture week, normalised from the Google API mock.
  await page.goto('/home');
  const rows = upcoming.getByTestId('upcoming-meeting');
  await expect(upcoming.getByTestId('upcoming-meeting-title')).toHaveText([
    'Release window',
    'Daily standup',
    'Product review: onboarding flow',
    'Lunch',
    'Daily standup',
  ]);
  const standup = rows.nth(1);
  await expect(standup).toContainText('Work · 4 people · Google Meet');
  await expect(standup.getByRole('link', { name: /^Join Daily standup/ })).toHaveAttribute(
    'href',
    'https://meet.google.com/abc-defg-hij',
  );
  await expect(rows.nth(2).getByRole('link', { name: /^Join/ })).toHaveAttribute(
    'href',
    'https://us02web.zoom.us/j/81234567890?pwd=Q2FsZW5kYXI',
  );
  await expect(rows.nth(3).getByRole('link', { name: /^Join/ })).toHaveCount(0); // Lunch: no link
  await expect(standup.locator('time')).toContainText(/\d/); // formatted on the client
  await evidence(page, 'home-upcoming');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rows.first()).toBeVisible();
  // Phone width: rows wrap instead of scrolling sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await evidence(page, 'home-upcoming-phone');
  await page.setViewportSize({ width: 1280, height: 800 });

  // 7.3: "Start notes" makes the meeting note from the event (title, attendees but me) and opens it…
  await standup.getByRole('button', { name: /^Start notes/ }).click();
  await page.waitForURL(/\/d\/[^/]+$/);
  const noteUrl = page.url();
  await expect(page.getByTestId('document-title').filter({ visible: true })).toHaveValue(
    'Daily standup',
  );
  await page.getByTestId('attendees-toggle').click();
  const chips = page.getByTestId('participant-chip').filter({ visible: true });
  await expect(chips).toHaveCount(3); // Jordan, Sam, Priya — not Alex (`self`)
  // All from the calendar; order among attendees added together isn't defined.
  await expect(chips.and(page.locator('[data-source=calendar]'))).toHaveCount(3);
  for (const name of ['Jordan Lee', 'Sam Okafor', 'Priya Nair'])
    await expect(chips.filter({ hasText: name })).toHaveCount(1);
  // 9.3 (7.3 follow-up): like the desktop, the note (nothing recorded yet) shows its slot and links the call.
  const eventLine = page.getByTestId('note-calendar-event').filter({ visible: true });
  await expect(eventLine).toContainText(/(Today|Tomorrow|\w{3}, \w{3} \d+), \d+:\d{2}/);
  await expect(eventLine.getByRole('link', { name: 'Join Google Meet' })).toHaveAttribute(
    'href',
    /^https:\/\/meet\.google\.com\//,
  );
  await evidence(page, 'web-start-notes', EVIDENCE_7_3);
  // …and the same event again reopens that note instead of making a second one.
  await page.goto('/home');
  await upcoming
    .getByTestId('upcoming-meeting')
    .nth(1)
    .getByRole('button', { name: /^Start notes/ })
    .click();
  await page.waitForURL(noteUrl);
  await expect(page.getByTestId('document-title').filter({ visible: true })).toHaveValue(
    'Daily standup',
  );
  await page.goto('/home');

  // The same data over the API (session cookie), as the desktop app will read it.
  const api = await page.request.get('/api/calendar/upcoming?limit=3');
  expect(api.status()).toBe(200);
  expect(api.headers()['cache-control']).toContain('no-store');
  const body = (await api.json()) as {
    connected: boolean;
    sources: { kind: string; state: string; email: string }[];
    events: {
      title: string;
      source: string;
      conferenceProvider: string | null;
      id: string;
      start: string;
    }[];
  };
  expect(body.connected).toBe(true);
  expect(body.sources).toEqual([{ kind: 'google', state: 'ok', email }]);
  expect(body.events.map((e) => e.title)).toEqual([
    'Release window',
    'Daily standup',
    'Product review: onboarding flow',
  ]);
  expect(body.events[1]).toMatchObject({ source: 'google', conferenceProvider: 'google_meet' });
  expect(body.events[1]!.id).toMatch(/^google:cal-work\/standup_\d{8}T173000Z$/);
  expect((await page.request.get('/api/calendar/upcoming?limit=0')).status()).toBe(400);
  expect((await page.request.get('/api/calendar/upcoming?days=22')).status()).toBe(400);
  expect((await page.request.get('/api/calendar/upcoming?days=21')).status()).toBe(200);

  const anonymous = await playwright.request.newContext({ baseURL });
  expect((await anonymous.get('/api/calendar/upcoming')).status()).toBe(401);
  await anonymous.dispose();

  // A recorded note's date pill links it to a calendar event around then: the event's attendees come along.
  const recordedId = await seedRecordedNote(
    page,
    'Recorded standup',
    new Date(Date.parse(body.events[1]!.start) + 2 * 60_000),
  );
  await page.goto(`/d/${recordedId}`);
  const when = page.getByTestId('meeting-time').filter({ visible: true });
  await expect(page.getByTestId('attendees-toggle')).toHaveCount(0);
  await when.click();
  const picker = page.getByTestId('event-picker');
  const options = picker.getByTestId('event-option');
  await expect(options.filter({ hasText: 'Daily standup' })).toHaveCount(1);
  await expect(picker.getByTestId('event-unlink')).toHaveCount(0);
  await evidence(page, 'web-link-event', EVIDENCE_7_3);
  await options.filter({ hasText: 'Daily standup' }).click();
  await expect(picker).toHaveCount(0);
  await page.getByTestId('attendees-toggle').click();
  await expect(page.getByTestId('participant-chip').filter({ visible: true })).toHaveCount(3);
  await page.keyboard.press('Escape');
  // Still linked after a reload; unlinking keeps the attendees.
  await page.reload();
  await when.click();
  await expect(options.filter({ hasText: 'Daily standup' })).toHaveAttribute('data-linked', 'true');
  await picker.getByTestId('event-unlink').click();
  await expect(picker).toHaveCount(0);
  await when.click();
  await expect(options.filter({ hasText: 'Daily standup' })).not.toHaveAttribute('data-linked');
  await expect(picker.getByTestId('event-unlink')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('attendees-toggle')).toHaveAttribute('data-count', '3');
  // A recording from long before the calendar's synced window is read on its own: nothing was on then.
  const oldId = await seedRecordedNote(page, 'Old call', new Date('2026-01-05T15:04:00Z'));
  await page.goto(`/d/${oldId}`);
  await when.click();
  await expect(picker.getByTestId('event-picker-hint')).toHaveText(
    'No calendar events around this time.',
  );
  await page.keyboard.press('Escape');

  // Disconnect → back to the invitation.
  await page.goto('/settings/integrations');
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByTestId('google-calendar-status')).toHaveText('Not connected');
  await page.goto('/home');
  await expect(upcoming).toHaveCount(0);
  const after = (await (await page.request.get('/api/calendar/upcoming')).json()) as {
    connected: boolean;
  };
  expect(after.connected).toBe(false);
});

test('reconnect a broken Google Calendar grant without disconnecting', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = uniqueAddress('e2e-gcal-reconnect');
  const settings = '/settings/integrations';
  const authorized = /\/settings\/integrations\?connected=google-calendar$/;
  async function authorize(button: string) {
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.waitForURL(/localhost:18089\/google\/authorize/);
    const params = new URL(page.url()).searchParams;
    expect(params.get('scope')).toContain('https://www.googleapis.com/auth/calendar.readonly');
    expect(params.get('access_type')).toBe('offline');
    return params;
  }
  async function finishConsent() {
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(authorized);
  }
  async function screenshot(name: string) {
    const dir = process.env.OAT_CALENDAR_EVIDENCE_DIR;
    if (!dir) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: join(dir, `${name}.png`),
      style: 'nextjs-portal { display: none !important; }',
    });
  }

  await page.goto('/sign-in');
  await signInWithMagicLink(page, email, baseURL!);
  await page.goto(settings);
  await authorize('Connect Google Calendar');
  await finishConsent();

  const port = new URL(baseURL!).port || '3000';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  try {
    const [actor] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
    const grant = and(eq(account.userId, actor!.id), eq(account.providerId, 'google-calendar'));
    const [broken] = await db
      .update(account)
      .set({ accessToken: null, refreshToken: null, accessTokenExpiresAt: new Date(0) })
      .where(grant)
      .returning({ id: account.id, scope: account.scope });
    expect(broken?.scope).toContain('https://www.googleapis.com/auth/calendar.readonly');

    await page.goto('/home');
    const notice = page.getByTestId('upcoming-reconnect').filter({ visible: true });
    await expect(notice).toContainText('Google Calendar needs reconnecting');
    await expect(notice.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await screenshot('home');
    await notice.getByRole('link', { name: 'Reconnect', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/integrations$/);
    const status = page.getByTestId('google-calendar-status');
    await expect(status).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Auto-enhance after meetings' })).toBeVisible();
    await screenshot('settings');
    await expect(status).toHaveText('Needs reconnecting');
    await expect(page.getByTestId('google-calendar-account')).toHaveText(email);
    await page.reload();
    await expect(status).toHaveText('Needs reconnecting');

    const params = await authorize('Connect again');
    expect(params.get('prompt')).toBe('consent');
    await screenshot('oauth');
    await finishConsent();
    await expect(status).toHaveText('Connected');
    const [repaired] = await db.select({ id: account.id }).from(account).where(grant);
    expect(repaired?.id).toBe(broken!.id);

    await page.goto('/home');
    await expect(page.getByTestId('upcoming-meeting').filter({ visible: true })).toHaveCount(5);
    await expect(notice).toHaveCount(0);
    await screenshot('home-restored');
  } finally {
    await db.$client.end();
  }
});

test.describe('Google Calendar outage', () => {
  test.use({ allowConsoleErrors: true });

  test('retry a transient Calendar API failure on Home without prompting for consent', async ({
    page,
    baseURL,
  }) => {
    const port = new URL(baseURL!).port || '3000';
    const mocksUrl = readFileSync(mocksUrlFile(port), 'utf8').trim();
    const email = uniqueAddress('e2e-gcal-unavailable');
    const setUnavailable = async (unavailable: boolean) => {
      const response = await page.request.post(`${mocksUrl}/gcal/_mock/unavailable`, {
        data: { subject: email, unavailable },
      });
      expect(response.ok()).toBe(true);
    };
    await setUnavailable(true);
    try {
      await page.goto('/sign-in');
      await signInWithMagicLink(page, email, baseURL!);
      await page.goto('/settings/integrations');
      await page.getByRole('button', { name: 'Connect Google Calendar' }).click();
      await page.waitForURL(/localhost:18089\/google\/authorize/);
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.waitForURL(/\/settings\/integrations\?connected=google-calendar$/);
      await expect(page.getByTestId('google-calendar-status')).toHaveText('Connected');
      await expect(page.getByRole('button', { name: 'Connect again' })).toHaveCount(0);

      await page.goto('/home');
      const upcoming = page.getByRole('region', { name: 'Coming up' });
      const notice = upcoming.getByTestId('upcoming-error');
      const retry = notice.getByRole('button', { name: 'Retry', exact: true });
      await expect(notice).toBeVisible();
      await expect(page.getByRole('link', { name: 'Reconnect' })).toHaveCount(0);

      const navigations: string[] = [];
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigations.push(frame.url());
      });

      // Hold the first request rather than replacing its response: Google is still returning 503.
      let releaseRequest!: () => void;
      const requestGate = new Promise<void>((resolve) => {
        releaseRequest = resolve;
      });
      await page.route(
        '**/api/calendar/upcoming',
        async (route) => {
          await requestGate;
          await route.continue();
        },
        { times: 1 },
      );
      try {
        await retry.click();
        await expect(notice.getByRole('button', { name: 'Retrying…' })).toBeDisabled();
      } finally {
        releaseRequest();
      }
      await expect(retry).toBeEnabled();
      await expect(notice).toBeVisible();

      await setUnavailable(false);
      await retry.click();
      await expect(upcoming.getByTestId('upcoming-meeting-title').first()).toHaveText(
        'Release window',
      );
      await expect(notice).toHaveCount(0);
      expect(navigations).toEqual([]);
    } finally {
      await setUnavailable(false);
    }
  });
});

test('a Google account with another email is refused with a clear message', async ({
  page,
  baseURL,
}) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('e2e-gcal-me'), baseURL!);
  await page.goto('/settings/integrations');
  await page.getByRole('button', { name: 'Connect Google Calendar' }).click();
  await page.waitForURL(/localhost:18089\/google\/authorize/);
  await page.getByLabel('Email', { exact: true }).fill(uniqueAddress('e2e-gcal-other'));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/settings\/integrations\?error=email_does_not_match$/, {
    waitUntil: 'load',
  });
  await expect(
    page.getByRole('alert').filter({ hasText: 'uses a different email address' }),
  ).toBeVisible();
  await expect(page.getByTestId('google-calendar-status')).toHaveText('Not connected');
  await evidence(page, 'integrations-email-mismatch');
});

test('Home Coming up switches a meeting to Now on start and removes it when it ends', async ({
  page,
  baseURL,
}) => {
  const port = new URL(baseURL!).port || '3000';
  const mocksUrl = readFileSync(mocksUrlFile(port), 'utf8').trim();
  const email = uniqueAddress('e2e-gcal-live');

  await page.goto('/sign-in');
  await signInWithMagicLink(page, email, baseURL!);
  await expect(page).toHaveURL(/\/home$/);

  await page.goto('/settings/integrations');
  await page.getByRole('button', { name: 'Connect Google Calendar' }).click();
  await page.waitForURL(/localhost:18089\/google\/authorize/);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/settings\/integrations\?connected=google-calendar$/, {
    waitUntil: 'load',
  });

  const startMs = Date.now() + 5_000;
  const endMs = startMs + 6_000;
  const created = (await (
    await fetch(`${mocksUrl}/gcal/calendar/v3/calendars/primary/events`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary: 'Quick check-in',
        start: { dateTime: new Date(startMs).toISOString() },
        end: { dateTime: new Date(endMs).toISOString() },
      }),
    })
  ).json()) as { id: string };

  try {
    await page.goto('/home');
    const upcoming = page.getByRole('region', { name: 'Coming up' });
    const row = upcoming.getByTestId('upcoming-meeting').filter({ hasText: 'Quick check-in' });
    await expect(row).toBeVisible();
    await expect(row.getByText('Now', { exact: true })).toHaveCount(0);

    // Without reloading, Now appears once the meeting starts.
    await expect(row.getByText('Now', { exact: true })).toBeVisible({ timeout: 15_000 });

    // Without reloading, the ended meeting disappears and the 5-item list refills from the server.
    await expect(row).toHaveCount(0, { timeout: 15_000 });
    await expect(upcoming.getByTestId('upcoming-meeting-title')).toHaveText(
      [
        'Release window',
        'Daily standup',
        'Product review: onboarding flow',
        'Lunch',
        'Daily standup',
      ],
      { timeout: 15_000 },
    );
  } finally {
    await fetch(`${mocksUrl}/gcal/calendar/v3/calendars/primary/events/${created.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer test-token' },
    });
  }
});
