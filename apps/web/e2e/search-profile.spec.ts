import { randomBytes } from 'node:crypto';

import type { CDPSession, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { seedMatchingNotes } from './search-helpers';

/**
 * Opt-in profile of the /search page at 20 and ~1,000 loaded notes (batch 10 finding 7): input
 * latency (Event Timing, as INP measures it), tab switches, Load more and wheel scrolling, under
 * 4x and 6x CPU throttling. Prints a JSON table; asserts nothing about timings.
 * `OAT_PROFILE_SEARCH=1 OAT_E2E_PROD=1 pnpm --filter @oat/web e2e search-profile.spec.ts`
 */
const TOTAL = 1040;
const RATES = [4, 6];
const SAMPLES = 8;

type ProfileWindow = Window & {
  __ev: { interactionId: number; duration: number }[];
  __frames: number[];
  __long: number[];
  __stop: boolean;
};

/** Event Timing (INP's source): the longest entry of the next interaction, in ms (< 16 is reported as 16). */
async function interaction(page: Page, act: () => Promise<void>) {
  await page.evaluate(() => {
    (window as unknown as ProfileWindow).__ev = [];
  });
  await act();
  await page.waitForTimeout(400);
  const durations: number[] = await page.evaluate(() =>
    (window as unknown as ProfileWindow).__ev.filter((e) => e.interactionId).map((e) => e.duration),
  );
  return Math.max(16, ...durations);
}

/** Loaded rows, read from the Notes tab's count: a windowed list mounts only the rows in view. */
async function loaded(page: Page) {
  const label = await page
    .getByRole('main')
    .getByRole('tab', { name: /^Notes/ })
    .textContent();
  return Number(label?.match(/\d+/)?.[0] ?? 0);
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const max = (xs: number[]) => Math.max(...xs);

async function scrollFrames(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as ProfileWindow;
    w.__frames = [];
    w.__long = [];
    w.__stop = false;
    let last = performance.now();
    const tick = (t: number) => {
      w.__frames.push(t - last);
      last = t;
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const main = page.getByRole('main');
  const box = (await main.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 300);
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(16);
  }
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(300);
  const { frames, long } = await page.evaluate(() => {
    const w = window as unknown as ProfileWindow;
    w.__stop = true;
    return { frames: w.__frames.slice(1) as number[], long: w.__long as number[] };
  });
  const sorted = [...frames].sort((a, b) => a - b);
  return {
    frames: frames.length,
    p95FrameMs: +sorted[Math.floor(sorted.length * 0.95)]!.toFixed(1),
    over50ms: frames.filter((f) => f > 50).length,
    longTasks: long.length,
    longestTaskMs: long.length ? Math.max(...long) : 0,
  };
}

async function measure(page: Page, cdp: CDPSession, rows: number) {
  const input = page.getByRole('searchbox', { name: 'Search notes and transcripts' });
  const notes = page.getByRole('main').getByTestId('search-page-note');
  const out: Record<string, unknown> = {
    rows,
    domNodes: await page.evaluate(() => document.getElementsByTagName('*').length),
    mountedRows: await notes.count(),
  };
  for (const rate of RATES) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    await input.click();
    await page.keyboard.press('End');
    const keys: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      keys.push(await interaction(page, () => page.keyboard.press(i % 2 ? 'Backspace' : 'Space')));
    }
    await expect.poll(() => loaded(page)).toBe(rows);
    const tabs: number[] = [];
    for (let i = 0; i < 4; i++) {
      const name = i % 2 ? /^Notes/ : /^Transcripts/;
      tabs.push(await interaction(page, () => page.getByRole('tab', { name }).click()));
    }
    await expect.poll(() => loaded(page)).toBe(rows);
    const focus: number[] = [];
    await notes.first().focus();
    for (let i = 0; i < SAMPLES; i++) {
      focus.push(await interaction(page, () => page.keyboard.press('Tab')));
    }
    out[`${rate}x`] = {
      keystrokeMedianMs: median(keys),
      keystrokeMaxMs: max(keys),
      tabSwitchMedianMs: median(tabs),
      tabSwitchMaxMs: max(tabs),
      tabKeyMedianMs: median(focus),
      scroll: await scrollFrames(page),
    };
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
  return out;
}

test('profile full search at 20 and ~1,000 loaded rows', async ({ page }) => {
  test.skip(process.env.OAT_PROFILE_SEARCH !== '1', 'opt-in: OAT_PROFILE_SEARCH=1');
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1360, height: 860 });
  const word = `zq${randomBytes(4).toString('hex')}`;
  await page.goto('/');
  await seedMatchingNotes(page, word, TOTAL - 1);
  await page.addInitScript(() => {
    const w = window as unknown as ProfileWindow;
    w.__ev = [];
    w.__long = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const { interactionId = 0 } = e as PerformanceEntry & { interactionId?: number };
        w.__ev.push({ interactionId, duration: e.duration });
      }
    }).observe({ type: 'event', buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__long.push(e.duration);
    }).observe({ type: 'longtask', buffered: true });
  });
  await page.goto(`/search?q=${word}`);
  const cdp = await page.context().newCDPSession(page);
  const main = page.getByRole('main');
  await expect.poll(() => loaded(page)).toBe(20);
  const results: Record<string, unknown>[] = [await measure(page, cdp, 20)];

  const more = main.getByRole('button', { name: 'Load more' });
  const loadMore: Array<{ rows: number; rate: number; ms: number }> = [];
  for (let i = 0; i < 60 && (await more.count()); i++) {
    const before = await loaded(page);
    const throttled = before === 20 || before >= 980;
    if (throttled) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const ms = await interaction(page, async () => {
      await more.click();
      await expect.poll(() => loaded(page)).toBeGreaterThan(before);
    });
    if (throttled) {
      loadMore.push({ rows: before, rate: 4, ms });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }
  }
  const rows = await loaded(page);
  await main.getByRole('tab', { name: /^Notes/ }).scrollIntoViewIfNeeded();
  results.push(await measure(page, cdp, rows));
  const out = { total: TOTAL, results, loadMore };
  console.log(JSON.stringify(out, null, 2));
});
