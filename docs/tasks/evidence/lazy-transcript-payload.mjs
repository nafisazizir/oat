import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('../../../apps/web/package.json', import.meta.url))(
  '@playwright/test',
);
const [label = 'after', port = '3107'] = process.argv.slice(2);
const base = `http://localhost:${Number(port)}`;
const database =
  process.env.BENCH_DATABASE_URL ?? 'postgres://oat:oat@127.0.0.1:54329/oat_transcript_bench';
if (!['localhost', '127.0.0.1'].includes(new URL(database).hostname)) {
  throw new Error('Use a local benchmark database.');
}
const mailpit = 'http://localhost:18025';
const run = randomUUID();
const email = `transcript-${run}@benchmark.test`;
const browser = await chromium.launch();
const options = { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' };
const segment = 'transcript-segment';
const panel = 'transcript-panel';
const toggle = 'transcript-toggle';
const repetitions = 7;

const median = (samples, key) => {
  const sorted = samples.map((row) => row[key]).sort((a, b) => a - b);
  return Math.round(sorted[Math.floor(sorted.length / 2)]);
};
function print(lines, scenario, samples) {
  const medians = Object.fromEntries(
    Object.keys(samples[0]).map((key) => [key, median(samples, key)]),
  );
  console.log(JSON.stringify({ label, lines, scenario, n: samples.length, ...medians }));
}

async function load(page, path) {
  const response = await page.goto(base + path, { waitUntil: 'load' });
  if (!response?.ok()) throw new Error(`Navigation failed: ${path} (${response?.status()})`);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId(toggle).filter({ visible: true }).waitFor();
  const body = await response.body();
  const timing = await page.evaluate(() => {
    const entry = performance.getEntriesByType('navigation')[0];
    return { encoded: entry.encodedBodySize, loadMs: entry.loadEventEnd || entry.loadEventStart };
  });
  return {
    ...timing,
    decoded: body.length,
    lineMarkers: [...body.toString().matchAll(/benchmark-line-\d{5}/g)].length,
    encoding: response.headers()['content-encoding'],
  };
}

async function open(page) {
  return page
    .getByTestId(toggle)
    .filter({ visible: true })
    .evaluate(
      (button, { panel, segment }) =>
        new Promise((resolve, reject) => {
          const start = performance.now();
          const observer = new MutationObserver(() => {
            const line = document.querySelector(
              `[data-testid="${panel}"] [data-testid="${segment}"]`,
            );
            if (!line?.getClientRects().length) return;
            observer.disconnect();
            clearTimeout(timeout);
            resolve(performance.now() - start);
          });
          const timeout = setTimeout(() => {
            observer.disconnect();
            reject(new Error('Transcript did not become visible'));
          }, 15_000);
          observer.observe(document.body, { childList: true, subtree: true, attributes: true });
          button.click();
        }),
      { panel, segment },
    );
}

try {
  const warm = await browser.newContext(options);
  const page = await warm.newPage();
  page.setDefaultTimeout(60_000);
  await page.goto(`${base}/sign-in`);
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor();
  const { messages } = await (await fetch(`${mailpit}/api/v1/search?query=to:${email}`)).json();
  const { Text } = await (await fetch(`${mailpit}/api/v1/message/${messages[0].ID}`)).json();
  const link = Text.match(/http:\/\/localhost:\d+\/sign-in\/confirm\?[^\s]+/)[0];
  await page.goto(link);
  await page.getByRole('button', { name: 'Continue to Oat' }).click();
  await page.waitForURL('**/home');
  const workspaceId = await page.getByTestId('app-sidebar').getAttribute('data-workspace-id');
  const state = await warm.storageState();
  const closed = () =>
    localStorage.removeItem(
      Object.keys(localStorage).find((key) => key.startsWith('oat.transcript.open:')),
    );
  await warm.addInitScript(closed);

  for (const lines of [20, 5000]) {
    const created = await page.request.post(`${base}/api/documents`, {
      headers: { origin: base },
      data: { workspaceId, kind: 'meeting', title: `Transcript benchmark (${lines} lines)` },
    });
    if (!created.ok()) throw new Error(`Cannot create benchmark note: ${await created.text()}`);
    const { id } = await created.json();
    if (!/^[\w-]+$/.test(id)) throw new Error('Unexpected document ID');
    const meeting = `benchmark-${id}`;
    execFileSync('psql', [
      database,
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `
      INSERT INTO meeting (id, document_id, started_at, ended_at)
      VALUES ('${meeting}', '${id}', now() - interval '3 hours', now() - interval '1 hour');
      INSERT INTO transcript_segment (id, meeting_id, source, start_ms, end_ms, text)
      SELECT '${meeting}-' || n, '${meeting}',
             (CASE WHEN n % 2 = 0 THEN 'mic' ELSE 'system' END)::transcript_source,
             n * 1000, n * 1000 + 500,
             'benchmark-line-' || lpad(n::text, 5, '0') ||
             ': Let us review the updated timeline, confirm the scope with the team, and take questions. ' ||
             md5(n::text) || md5((n + 5000)::text)
      FROM generate_series(1, ${lines}) AS n
    `,
    ]);
    const path = `/d/${id}`;
    await load(page, path); // Warm the Next route and the reused browser context.
    const samples = { cold: [], warm: [], deepLink: [] };
    for (let i = 0; i < repetitions; i++) {
      const cold = await browser.newContext({ ...options, storageState: state });
      try {
        const { encoding, ...stats } = await load(await cold.newPage(), path);
        if (i === 0) console.log(JSON.stringify({ label, lines, contentEncoding: encoding }));
        samples.cold.push(stats);
      } finally {
        await cold.close();
      }
      const { encoding, ...stats } = await load(page, path);
      if (await page.getByTestId(panel).filter({ visible: true }).count()) {
        throw new Error('Note opened with transcript visible');
      }
      samples.warm.push({ ...stats, openMs: await open(page) });
      const target = Math.floor(lines / 2);
      await load(page, `${path}?t=${target}&seg=${meeting}-${target}`);
      await page
        .locator(`[data-focused][data-segment-id="${meeting}-${target}"]`)
        .filter({ visible: true })
        .waitFor();
      const focusMs = await page.evaluate(() => performance.now());
      samples.deepLink.push({ focusMs });
    }
    for (const [scenario, rows] of Object.entries(samples)) print(lines, scenario, rows);
  }
} finally {
  await browser.close();
}
