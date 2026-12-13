import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';

import AxeBuilder from '@axe-core/playwright';
import { createDb, meeting, newId, transcriptSegment } from '@oat/db';
import type { Page } from '@playwright/test';

import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { apiCreateDocument, apiUpdateDocument } from './docs-helpers';
import { expect, test } from './fixtures';
import { databaseUrlFile, EVIDENCE_3_6 } from './paths';
import { verifyFeatureSurface } from './feature-surfaces';
import { seedMatchingNotes } from './search-helpers';

/**
 * Task 3.6 in the browser: ⌘K shows ranked note + transcript hits and opens them from the keyboard; the
 * /search page has Notes / Transcripts tabs. Transcript segments have no API yet (desktop sync, 3.5), so
 * they are written straight into the e2e server's throwaway database. Each test signs up its own user, so
 * its meeting notes never show up in other specs' Home.
 */

/** A unique identifier term, without natural-language stemming of random prefixes. */
const uniqueWord = () => `zq${randomBytes(4).toString('hex')}`;

const paragraph = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

async function addTranscript(
  page: Page,
  documentId: string,
  lines: Array<[startMs: number, text: string, speakerLabel?: string]>,
) {
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  try {
    const meetingId = newId();
    await db.insert(meeting).values({ id: meetingId, documentId });
    const segments = lines.map(([startMs, text, speakerLabel], i) => ({
      id: newId(),
      meetingId,
      source: i % 2 ? ('system' as const) : ('mic' as const),
      startMs,
      endMs: startMs + 4000,
      text,
      speakerLabel,
    }));
    await db.insert(transcriptSegment).values(segments);
    return segments;
  } finally {
    await db.$client.end();
  }
}

async function evidence(page: Page, name: string) {
  if (!process.env.E2E_SCREENSHOTS) return;
  mkdirSync(EVIDENCE_3_6, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `${EVIDENCE_3_6}${name}.png`,
    style: 'nextjs-portal { display: none !important; }',
  });
}

test.use({ viewport: { width: 1280, height: 800 }, storageState: SIGNED_OUT });

test.beforeEach(async ({ page, baseURL }) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('e2e-search'), baseURL!);
  await expect(page).toHaveURL(/\/home$/);
});

for (const surface of ['full Search', 'command palette'] as const) {
  test(`${surface} highlights the clicked transcript line within the same second`, async ({
    page,
  }, testInfo) => {
    const match = 'Brightsmile will publish the timeline on Friday.';
    const note = await apiCreateDocument(page, {
      title: 'Regional planning workshop',
      kind: 'meeting',
    });
    const response = await apiUpdateDocument(page, note.id, {
      baseVersion: note.version,
      contentJson: paragraph('Review the rollout and confirm the publication schedule.'),
    });
    expect(response.ok()).toBe(true);
    const [, segment] = await addTranscript(page, note.id, [
      [30_050, 'Let’s get started.'],
      [30_650, match],
    ]);

    if (surface === 'full Search') {
      await page.goto('/search?q=Brightsmile');
      await page.getByRole('tab', { name: /Transcripts/ }).click();
      await page.getByTestId('search-page-transcript').click();
    } else {
      await page.keyboard.press('ControlOrMeta+k');
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await palette.getByRole('combobox').fill('Brightsmile');
      await palette.getByTestId('search-result-transcript').click();
    }

    const panel = page.getByTestId('transcript-panel');
    await expect(panel).toContainText(match);
    const focused = panel.locator('[data-focused=true]');
    await expect(focused).toHaveCount(1);
    if (process.env.E2E_SCREENSHOTS) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: testInfo.outputPath('transcript-hit.png'),
        style: 'nextjs-portal { display: none !important; }',
      });
    }
    await expect(focused).toContainText(match);
    await expect(page).toHaveURL(`/d/${note.id}?t=30&seg=${segment!.id}`);
  });
}

test('command palette exposes a named combobox and accessible listbox', async ({ page }) => {
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('combobox', { name: 'Search notes, transcripts and commands', exact: true }),
  ).toBeVisible();
  await expect(dialog.locator('[cmdk-separator]')).toHaveAttribute('aria-hidden', 'true');
  const { violations } = await new AxeBuilder({ page })
    .include('[role=dialog]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('the palette explains a long paste and accepts a shorter query', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const input = palette.getByRole('combobox');
  const pasted = 'word '.repeat(210);
  const queries: (string | null)[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/search') queries.push(url.searchParams.get('q'));
  });
  await input.click();
  await page.evaluate((text) => navigator.clipboard.writeText(text), pasted);
  await input.press('Control+v');
  await expect(palette.getByRole('alert')).toHaveText(
    'Search queries can be up to 200 characters.',
  );
  await expect(input).toHaveValue(pasted);
  await expect(palette.getByRole('option', { name: 'Try again' })).toHaveCount(0);

  const response = page.waitForResponse((res) => {
    const url = new URL(res.url());
    return url.pathname === '/api/search' && url.searchParams.get('q') === 'word';
  });
  await input.fill('word');
  expect((await response).status()).toBe(200);
  await expect(palette.getByRole('alert')).toHaveCount(0);
  expect(queries).toEqual(['word']);
});

test('the palette announces settled matches and empty results', async ({ page }) => {
  const word = uniqueWord();
  await apiCreateDocument(page, { title: `Notes ${word}` });
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const input = palette.getByRole('combobox');
  const status = palette.getByRole('status');
  await expect(input).toBeFocused();
  await input.fill(word);
  await expect(palette.getByTestId('search-result-note')).toHaveCount(1);
  await expect(status).toHaveText('1 note shown.');
  await input.fill(`${word}missing`);
  await expect(palette.getByText(`No notes or transcripts match “${word}missing”.`)).toBeVisible();
  await expect(status).toHaveText('No notes or transcripts match.');
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
});

test('⌘K reopens the command palette while the exit animation is running', async ({ page }) => {
  const pauseExit = await page.addStyleTag({
    content:
      '[data-closed][data-slot="dialog-content"]:has([cmdk-root]) { animation-play-state: paused; }',
  });
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const input = palette.getByRole('combobox');
  await expect(input).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(palette).toHaveAttribute('data-closed', '');
  await expect(input).toBeFocused();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette).toHaveAttribute('data-open', '');
  await pauseExit.evaluate((style) => {
    style.parentNode?.removeChild(style);
  });

  await input.fill('Templates');
  await expect(
    palette.getByRole('option', { name: 'Templates', exact: true, selected: true }),
  ).toBeVisible();
  await evidence(page, 'palette-reopened-during-exit');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/templates$/);
});

test('shared host commands include pages, sidebar, settings and checked themes', async ({
  page,
}) => {
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.getByRole('option', { name: 'New page', exact: true })).toBeVisible();
  const toggleSidebar = palette.getByRole('option', { name: /Toggle sidebar/ });
  await expect(toggleSidebar).toBeVisible();
  const mac = await page.evaluate(() => /^Mac/.test(navigator.platform));
  await expect(toggleSidebar.getByText(mac ? '⌘B' : 'Ctrl+B', { exact: true })).toBeVisible();
  await palette.getByRole('option', { name: 'Templates', exact: true }).click();
  await expect(page).toHaveURL(/\/templates$/);
  await page.keyboard.press('ControlOrMeta+k');
  await palette.getByRole('option', { name: 'Members', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/workspace\/members$/);
  await page.keyboard.press('ControlOrMeta+k');
  await palette.getByRole('option', { name: 'Dark theme', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette.getByRole('option', { name: /Dark theme/ })).toHaveAttribute(
    'data-checked',
    'true',
  );
  await expect(palette.getByLabel('Selected')).toBeVisible();
});

test('⌘K finds notes and transcript lines; Enter opens the hit; /search has tabs', async ({
  page,
}) => {
  const word = uniqueWord();
  // Created first so it is never the most recent: ranking includes a recency boost, and the Pricing note
  // (title + body match, newest) must rank first deterministically.
  await apiCreateDocument(page, { title: `Older ${word} notes` });
  const note = await apiCreateDocument(page, {
    title: `Pricing ${word} plan`,
    visibility: 'workspace',
  });
  const res = await page.request.patch(`/api/documents/${note.id}`, {
    data: {
      baseVersion: note.version,
      contentJson: paragraph(`We agreed the ${word} tier costs less & ships <b>soon</b>.`),
    },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(res.status(), await res.text()).toBe(200);
  const call = await apiCreateDocument(page, { title: 'Customer call', kind: 'meeting' });
  const [, match] = await addTranscript(page, call.id, [
    [12_000, 'Thanks for joining, let me share my screen.'],
    [65_400, `The ${word} discount only applies to annual plans.`],
  ]);

  await page.goto('/home');
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await page.keyboard.type(word.slice(0, 5)); // prefix while typing
  const notes = palette.getByTestId('search-result-note');
  await expect(notes.first()).toContainText(`Pricing ${word} plan`);
  await expect(notes).toHaveCount(2);
  const transcript = palette.getByTestId('search-result-transcript');
  await expect(transcript).toHaveCount(1);
  await expect(transcript).toContainText('1:05');
  await expect(transcript).toContainText('Customer call');
  // The highlight is a <mark>, and note text stays text.
  await expect(notes.first().locator('mark').first()).toHaveText(new RegExp(word, 'i'));
  await expect(notes.first()).toContainText('less & ships');
  await expect(notes.first().locator('b')).toHaveCount(0);
  // The best hit is selected: Enter opens it.
  await expect(notes.first()).toHaveAttribute('data-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(notes.nth(1)).toHaveAttribute('data-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(notes.first()).toHaveAttribute('data-selected', 'true');
  await evidence(page, 'palette-results');
  await verifyFeatureSurface(page, 'search-dialog');
  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    notes.first().click({ modifiers: ['ControlOrMeta'] }),
  ]);
  await expect(tab).toHaveURL(new RegExp(`/d/${note.id}$`));
  await tab.close();
  await expect(palette).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/d/${note.id}$`));
  await expect(page.getByTestId('document-title')).toHaveValue(`Pricing ${word} plan`);

  // Keyboard navigation down to the transcript hit.
  await page.keyboard.press('ControlOrMeta+k');
  await palette.getByRole('combobox').fill(`${word} discount`);
  await expect(transcript).toHaveCount(1);
  await expect(palette.getByTestId('search-result-note')).toHaveCount(0);
  await expect(transcript).toHaveAttribute('data-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`/d/${call.id}?t=65&seg=${match!.id}`);

  // "Search all results" → /search, then the Transcripts tab.
  await page.keyboard.press('ControlOrMeta+k');
  await palette.getByRole('combobox').fill(word);
  await expect(notes).toHaveCount(2);
  await palette.getByRole('option', { name: /Search all results/ }).click();
  await expect(page).toHaveURL(new RegExp(`/search\\?q=${word}$`));
  const main = page.getByRole('main');
  await expect(main.getByTestId('search-page-note')).toHaveCount(2);
  await expect(main.getByRole('tab', { name: /Notes/ })).toContainText('2');
  await evidence(page, 'search-page-notes');
  await verifyFeatureSurface(page, 'search-results');
  await main.getByRole('tab', { name: /Transcripts/ }).click();
  await expect(page).toHaveURL(/tab=transcripts/);
  const line = main.getByTestId('search-page-transcript');
  await expect(line).toHaveCount(1);
  await expect(line).toContainText('1:05');
  await expect(line).toContainText('Them');
  await evidence(page, 'search-page-transcripts');

  // Reload keeps query + tab; no match → empty state.
  await page.reload();
  await expect(main.getByRole('tab', { name: /Transcripts/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await main.getByRole('searchbox').fill(`${word}nothing`);
  await expect(main.getByRole('heading', { name: /No transcript lines match/ })).toBeVisible();
  await expect(main.getByRole('status')).toHaveText('No transcript lines match.');
  await main.getByRole('searchbox').fill('');
  await expect(main.getByText('Search your workspace')).toBeVisible();
  await evidence(page, 'search-page-empty');
});

test('transcript excerpts stay visible beside long speaker labels on phones', async ({ page }) => {
  const call = await apiCreateDocument(page, {
    title: 'Regional planning workshop',
    kind: 'meeting',
  });
  const longName = 'Elizabeth Montgomery-Sutherland (Regional Implementation Lead)';
  await addTranscript(page, call.id, [
    [30_000, 'Brightsmile is launching the first clinic in March.', longName],
    [40_000, 'Brightsmile will publish the timeline on Friday.', 'Riley'],
  ]);

  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/search?q=Brightsmile');
  await page.getByRole('tab', { name: /Transcripts/ }).click();
  const rows = page.getByTestId('search-page-transcript');
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);
  for (const speaker of [longName, 'Riley']) {
    const row = rows.filter({ has: page.getByText(speaker, { exact: true }) });
    const match = row.locator('mark');
    await expect(match).toHaveText('Brightsmile');
    const { excerptWidth, matchEnd, excerptEnd } = await match.evaluate((mark) => {
      const excerpt = mark.parentElement!.getBoundingClientRect();
      return {
        excerptWidth: excerpt.width,
        matchEnd: mark.getBoundingClientRect().right,
        excerptEnd: excerpt.right,
      };
    });
    expect(excerptWidth, `excerpt width for ${speaker}`).toBeGreaterThanOrEqual(210);
    expect(matchEnd, `highlight fits for ${speaker}`).toBeLessThanOrEqual(excerptEnd);
  }

  const { clientWidth, scrollWidth } = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(clientWidth).toBe(320);
  expect(scrollWidth).toBe(clientWidth);
});

test('switching URL tabs retains loaded pages without refetching the first page', async ({
  page,
}) => {
  const word = uniqueWord();
  const documents = await Promise.all(
    ['First', 'Second', 'Extra'].map((title) =>
      apiCreateDocument(page, { title: `${title} ${word}` }),
    ),
  );
  const hits = documents.map((doc) => ({
    id: doc.id,
    workspaceId: doc.workspaceId,
    kind: doc.kind,
    title: doc.title,
    titleHtml: doc.title,
    snippetHtml: 'A paginated result',
    visibility: doc.visibility,
    updatedAt: doc.updatedAt,
  }));
  const requests: string[] = [];
  await page.route(/\/api\/search\?/, async (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get('cursor');
    requests.push(cursor ?? 'first');
    await route.fulfill({
      json: {
        query: word,
        notes: {
          items: cursor ? hits.slice(2) : hits.slice(0, 2),
          nextCursor: cursor ? null : 'next',
        },
        ...(!cursor
          ? {
              transcripts: {
                items: [
                  {
                    id: newId(),
                    documentId: documents[0]!.id,
                    documentTitle: documents[0]!.title,
                    workspaceId: documents[0]!.workspaceId,
                    source: 'system',
                    speakerLabel: null,
                    startMs: 65000,
                    snippetHtml: 'A transcript result',
                    updatedAt: documents[0]!.updatedAt,
                  },
                ],
                nextCursor: null,
              },
            }
          : {}),
      },
    });
  });
  await page.clock.install();
  await page.goto(`/search?q=${word}`);
  const main = page.getByRole('main');
  const notes = main.getByTestId('search-page-note');
  const status = main.getByRole('status');
  await expect(notes).toHaveCount(2);
  await expect(status).toHaveText('2 notes shown.');
  await main.getByRole('button', { name: 'Load more' }).press('Enter');
  await expect(notes).toHaveCount(3);
  await expect(status).toHaveText('1 more note loaded. 3 notes shown.');
  await expect(main.getByRole('button', { name: 'Load more' })).toHaveCount(0);
  const notesTab = main.getByRole('tab', { name: /Notes/ });
  const transcriptsTab = main.getByRole('tab', { name: /Transcripts/ });
  await notesTab.press('ArrowRight');
  await expect(transcriptsTab).toBeFocused();
  await expect(page).toHaveURL(/tab=transcripts/);
  await page.clock.runFor(300);
  await expect(main.getByTestId('search-page-transcript')).toHaveCount(1);
  await expect(status).toHaveText('1 transcript line shown.');
  await transcriptsTab.press('ArrowLeft');
  await expect(notesTab).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`/search\\?q=${word}$`));
  await page.clock.runFor(300);
  await expect(notes).toHaveCount(3);
  await expect(status).toHaveText('3 notes shown.');
  await expect(notes.last()).toContainText(`Extra ${word}`);
  expect(requests).toEqual(['first', 'next']);
});

test('Load more still finds the next note after a note on screen is trashed', async ({ page }) => {
  const word = uniqueWord();
  const documents = [];
  for (let i = 1; i <= 21; i++) {
    documents.push(await apiCreateDocument(page, { title: `Note ${i} ${word}` }));
  }
  await page.goto(`/search?q=${word}`);
  const main = page.getByRole('main');
  const notes = main.getByTestId('search-page-note');
  await expect(notes).toHaveCount(20);
  await expect(notes.first()).toContainText(`Note 21 ${word}`);
  await expect(notes.last()).toContainText(`Note 2 ${word}`);

  const newest = documents.at(-1)!;
  const trashed = await page.request.delete(`/api/documents/${newest.id}`, {
    headers: { origin: new URL(page.url()).origin },
  });
  expect(trashed.status()).toBe(200);

  await main.getByRole('button', { name: 'Load more' }).click();
  await expect(notes).toHaveCount(21);
  await expect(notes.last()).toContainText(`Note 1 ${word}`);
});

test('a windowed result list keeps Load more, announcements, Tab order and tabs intact', async ({
  page,
}) => {
  const word = uniqueWord();
  await page.goto('/home');
  await seedMatchingNotes(page, word, 130);
  await page.goto(`/search?q=${word}`);
  const main = page.getByRole('main');
  const notes = main.getByTestId('search-page-note');
  const status = main.getByRole('status');
  const more = main.getByRole('button', { name: 'Load more' });
  await expect(status).toHaveText('20 notes shown.');
  for (let shown = 40; shown <= 120; shown += 20) {
    await more.click();
    await expect(status).toHaveText(`20 more notes loaded. ${shown} notes shown.`);
  }
  await more.press('Enter');
  await expect(status).toHaveText('10 more notes loaded. 130 notes shown.');
  await expect(more).toHaveCount(0);

  // Only rows near the viewport are mounted; each still names its place in the whole list.
  expect(await notes.count()).toBeLessThan(60);
  const rows = main.getByRole('listitem').filter({ has: page.getByTestId('search-page-note') });
  await expect(rows.first()).toHaveAttribute('aria-setsize', '130');
  // Load more left the page scrolled to the end; the top rows mount again when scrolled back.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(rows.first()).toHaveAttribute('aria-posinset', '1');

  const focusedRow = () =>
    page.evaluate(() => {
      const row = document.activeElement?.closest('li');
      return {
        pos: row?.getAttribute('aria-posinset'),
        title: document.activeElement?.textContent,
      };
    });
  await notes.first().focus();
  // Scrolled far from the focused row, Tab and Shift+Tab still move to its neighbours.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(rows.nth(2)).not.toHaveAttribute('aria-posinset', '3');
  await page.keyboard.press('Tab');
  expect((await focusedRow()).pos).toBe('2');
  await page.keyboard.press('Shift+Tab');
  expect((await focusedRow()).pos).toBe('1');

  const titles = new Set<string>();
  for (let pos = 1; pos <= 130; pos++) {
    if (pos > 1) await page.keyboard.press('Tab');
    const row = await focusedRow();
    expect(row.pos).toBe(String(pos));
    titles.add(row.title ?? '');
  }
  expect(titles.size).toBe(130);
  await expect(page.locator(':focus')).toBeInViewport();
  for (let pos = 129; pos >= 110; pos--) {
    await page.keyboard.press('Shift+Tab');
    expect((await focusedRow()).pos).toBe(String(pos));
  }
  await expect(page.locator(':focus')).toBeInViewport();

  const notesTab = main.getByRole('tab', { name: /^Notes/ });
  await main.getByRole('tab', { name: /^Transcripts/ }).click();
  await expect(status).toHaveText('No transcript lines match.');
  await notesTab.click();
  await expect(status).toHaveText('130 notes shown.');
  await expect(notesTab).toContainText('130');
  await expect(rows.first()).toHaveAttribute('aria-setsize', '130');
});

test('⌘K Enter does not open a stale search hit while a new query is pending', async ({ page }) => {
  const word = uniqueWord();
  const note = await apiCreateDocument(page, { title: `Orchid Planning ${word}` });
  await page.goto('/home');
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  const input = palette.getByRole('combobox');
  await input.fill(`Orchid ${word}`);
  const noteHit = palette.getByTestId('search-result-note');
  await expect(noteHit).toContainText(`Orchid Planning ${word}`);
  await expect(noteHit).toHaveAttribute('aria-selected', 'true');

  let releaseSearch!: () => void;
  const searchPending = new Promise<void>((resolve) => {
    releaseSearch = resolve;
  });
  await page.route(/\/api\/search\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    if (q === 'zzzxxyy') {
      await searchPending;
    }
    await route.continue();
  });

  await input.fill('zzzxxyy');
  await expect(noteHit).toHaveCount(0);
  const searchAll = palette.getByRole('option', { name: 'Search all results for “zzzxxyy”' });
  await expect(searchAll).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=zzzxxyy$/);
  expect(page.url()).not.toContain(`/d/${note.id}`);
  releaseSearch();
});

test.describe('⌘K search failure', () => {
  // The injected 503 logs a failed-resource console error.
  test.use({ allowConsoleErrors: true });

  test('recovers in place with Try again, keeping local pages listed', async ({ page }) => {
    const word = uniqueWord();
    await apiCreateDocument(page, { title: `Orchid Planning ${word}` });
    let failures = 1;
    await page.route(/\/api\/search\?/, async (route) => {
      if (failures > 0) {
        failures -= 1;
        await route.fulfill({ status: 503, json: { error: 'unavailable' } });
        return;
      }
      await route.continue();
    });
    await page.goto('/home');
    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill(`Orchid ${word}`);
    await expect(palette.getByRole('alert')).toHaveText('Search isn’t available right now.');
    await expect(palette.getByRole('option', { name: `Orchid Planning ${word}` })).toBeVisible();
    await expect(
      palette.getByRole('option', { name: `Search all results for “Orchid ${word}”` }),
    ).toBeVisible();
    await evidence(page, 'palette-search-error');

    await palette.getByRole('option', { name: 'Try again' }).click();
    await expect(palette.getByTestId('search-result-note')).toContainText(
      `Orchid Planning ${word}`,
    );
    await expect(palette.getByRole('alert')).toHaveCount(0);
    await expect(palette.getByRole('option', { name: 'Try again' })).toHaveCount(0);
    await expect(palette).toBeVisible();
    await expect(palette.getByRole('combobox')).toBeFocused();
    await expect(page).toHaveURL(/\/home$/);
    await evidence(page, 'palette-search-recovered');
  });
});

test('the palette spinner respects reduced motion while searching', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const query = uniqueWord();
  const title = `Roadmap ${query}`;
  await apiCreateDocument(page, { title });

  let releaseSearch!: () => void;
  const searchPending = new Promise<void>((resolve) => {
    releaseSearch = resolve;
  });
  await page.route(/\/api\/search\?/, async (route) => {
    if (new URL(route.request().url()).searchParams.get('q') === query) await searchPending;
    await route.continue();
  });

  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const status = palette.getByRole('status');
  const loading = palette.getByText('Searching…', { exact: true }).filter({
    has: page.locator('[data-slot="spinner"]'),
  });
  const spinner = loading.locator('[data-slot="spinner"]');
  try {
    await palette.getByRole('combobox').fill(query);
    await expect(status).toHaveText('Searching…');
    await expect(spinner).toBeVisible();
    await expect(spinner).toHaveCSS('animation-name', 'none');
    const [first, second] = await spinner.evaluate(async (icon) => {
      const before = getComputedStyle(icon).transform;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return [before, getComputedStyle(icon).transform];
    });
    expect(second).toBe(first);

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(spinner).toHaveCSS('animation-name', 'spin');
  } finally {
    releaseSearch();
  }

  await expect(spinner).toHaveCount(0);
  await expect(status).toHaveText('1 note shown.');
  await expect(palette.getByTestId('search-result-note')).toContainText(title);
});

test('search results in dark mode (evidence only)', async ({ page }) => {
  test.skip(!process.env.E2E_SCREENSHOTS, 'screenshots only');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('oat-theme', 'dark'));
  const word = uniqueWord();
  await apiCreateDocument(page, { title: `Roadmap ${word}`, visibility: 'workspace' });
  const call = await apiCreateDocument(page, { title: 'Weekly sync', kind: 'meeting' });
  await addTranscript(page, call.id, [
    [3_723_000, `Let us revisit the ${word} roadmap next week.`],
  ]);
  await page.goto('/home');
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type(word);
  await expect(page.getByTestId('search-result-transcript')).toContainText('1:02:03');
  await evidence(page, 'palette-results-dark');
  await page.goto(`/search?q=${word}&tab=transcripts`);
  await expect(page.getByTestId('search-page-transcript')).toHaveCount(1);
  await evidence(page, 'search-page-transcripts-dark');
});
