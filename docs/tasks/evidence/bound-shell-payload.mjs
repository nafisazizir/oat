import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const { chromium } = createRequire(`${process.cwd()}/apps/web/package.json`)('@playwright/test');
const [label = 'before', port = '3106'] = process.argv.slice(2);
if (!/^[a-z-]+$/.test(label) || !/^\d{1,5}$/.test(port)) {
  throw new Error('Pass a label containing lowercase letters/hyphens and a numeric local port.');
}
const base = `http://localhost:${port}`;
const run = `${label}-${Date.now()}`;
const email = `shell-${run}@benchmark.test`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(90_000);
try {
  page.on('pageerror', error => console.error(error.message));
  await page.goto(`${base}/sign-in`);
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor();
  const { messages } = await (await fetch(`http://localhost:18025/api/v1/search?query=to:${email}`)).json();
  const { Text } = await (await fetch(`http://localhost:18025/api/v1/message/${messages[0].ID}`)).json();
  await page.goto(Text.match(/http:\/\/localhost:[0-9]+\/sign-in\/confirm\?[^\s]+/)[0]);
  await page.getByRole('button', { name: 'Continue to Oat' }).click();
  await page.waitForURL('**/home');
  const seed = (start, end) => execFileSync('psql', [
    'postgres://oat:oat@127.0.0.1:54329/oat_shell_benchmark', '-v', 'ON_ERROR_STOP=1', '-c',
    `INSERT INTO document (id, workspace_id, owner_id, kind, title, visibility, created_at, updated_at, deleted_at)
      SELECT '${run}-bench-' || n, m.workspace_id, u.id, 'page',
             (CASE WHEN n <= 404 THEN 'Live note ' ELSE 'Trashed note ' END) || lpad(n::text, 3, '0'),
             (CASE WHEN n % 2 = 0 THEN 'workspace' ELSE 'private' END)::document_visibility,
             now() + (n * interval '1 second'), now() + (n * interval '1 second'),
             CASE WHEN n > 404 THEN now() + (n * interval '1 second') END
      FROM "user" u JOIN membership m ON m.user_id = u.id CROSS JOIN generate_series(${start}, ${end}) n
      WHERE u.email = '${email}' ON CONFLICT DO NOTHING`,
  ], { encoding: 'utf8' }).trim();
  const paths = [
    ['/home', 'home-notes'],
    ['/settings/profile', 'settings-content'],
  ];
  async function measure(scale) {
    for (const [path, target] of paths) {
      await page.goto(base + path);
      await page.getByTestId(target).filter({ visible: true }).first().waitFor();
      const samples = [];
      for (let i = 0; i < 7; i++) {
        const response = await page.goto(base + path, { waitUntil: 'domcontentloaded' });
        const bytes = (await response.body()).length;
        await page.getByTestId(target).filter({ visible: true }).first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        const stats = await page.evaluate(() => {
          const entry = performance.getEntriesByType('navigation')[0];
          return {
            elements: document.querySelectorAll('*').length,
            encoded: entry.encodedBodySize,
            ttfbMs: Math.round(entry.responseStart - entry.requestStart),
            domContentLoadedMs: Math.round(entry.domContentLoadedEventEnd - entry.startTime),
          };
        });
        samples.push({ bytes, ...stats });
      }
      console.log(JSON.stringify({ label, scale, path, samples }));
      if (scale === 'large' && path === '/home') {
        const style = 'nextjs-portal { display: none !important; }';
        await page.screenshot({ path: `/home/ubuntu/evidence/${label}-home-sidebar.png`, style });
        await page.keyboard.press('Control+k');
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('combobox').fill('Trash');
        await dialog.getByText('Trash', { exact: true }).click();
        await page.getByTestId('trash-item').first().waitFor();
        await page.screenshot({ path: `/home/ubuntu/evidence/${label}-trash.png`, style });
        await page.keyboard.press('Escape');
      }
    }
  }
  console.log(seed(1, 4));
  if (!process.env.BENCH_SKIP_HARD) await measure('small');
  console.log(seed(5, 804));
  if (!process.env.BENCH_SKIP_HARD) await measure('large');
  await page.goto(`${base}/home`);
  await page.getByTestId('home-notes').waitFor();
  const client = [];
  for (let i = 0; i < 8; i++) {
    await page.getByTestId('workspace-switcher').click();
    let start = performance.now();
    await Promise.all([
      page.getByRole('menuitem', { name: /^Settings/ }).click(),
      page.getByTestId('settings-content').filter({ visible: true }).first().waitFor(),
    ]);
    const homeToSettingsMs = Math.round(performance.now() - start);
    start = performance.now();
    await Promise.all([
      page.getByRole('link', { name: 'Oat', exact: true }).click(),
      page.getByTestId('home-notes').waitFor(),
    ]);
    const settingsToHomeMs = Math.round(performance.now() - start);
    if (i > 0) client.push({ homeToSettingsMs, settingsToHomeMs });
  }
  console.log(JSON.stringify({ label, scale: 'large', path: 'client-navigation', samples: client }));
} finally {
  await browser.close();
}
