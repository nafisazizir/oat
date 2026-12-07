import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb, folder } from '@oat/db';

import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { apiCreateDocument, apiCreateFolder, rowAction } from './docs-helpers';
import { expect, test } from './fixtures';
import { databaseUrlFile } from './paths';

const after = process.env.MOVE_BENCH === 'after';
const phase = after ? 'after' : 'before';
const evidence = resolve(process.env.MOVE_BENCH_OUTPUT ?? 'test-results/move-bench');
test.skip(!['before', 'after'].includes(process.env.MOVE_BENCH ?? ''), 'set MOVE_BENCH');
test.use({ storageState: SIGNED_OUT });

for (const depth of [0, 16]) {
  test(`Move picker benchmark (depth ${depth})`, async ({ page, baseURL }) => {
    test.setTimeout(180_000);
    mkdirSync(evidence, { recursive: true });
    await page.goto('/sign-in');
    await signInWithMagicLink(page, uniqueAddress('bench-move'), baseURL!);
    const note = await apiCreateDocument(page, {
      title: 'Referral process notes',
      kind: 'meeting',
    });
    const root = await apiCreateFolder(page, { name: 'Clinic operations' });
    const db = createDb(readFileSync(databaseUrlFile(new URL(page.url()).port), 'utf8').trim());
    const ids = Array.from({ length: 800 + depth }, () => crypto.randomUUID());
    const query = depth ? 'Referral archive' : 'Workflow 0799';
    const levels = Array.from({ length: depth }, (_, i) =>
      i + 1 === depth ? query : `Level ${String(i + 1).padStart(2, '0')}`,
    );
    try {
      await db.insert(folder).values(
        ids.map((id, i) => ({
          id,
          name: i < 800 ? `Workflow ${String(i).padStart(4, '0')}` : levels[i - 800]!,
          workspaceId: root.workspaceId,
          ownerId: root.ownerId,
          parentId: i < 800 ? root.id : ids[i - 1]!,
          visibility: 'private' as const,
        })),
      );
    } finally {
      await db.$client.end();
    }

    await page.goto('/home');
    const list = page.getByTestId('move-dialog');
    const wanted = list.getByRole('option', {
      name: ['Clinic operations', 'Workflow 0799', ...levels].join(' / '),
    });
    await page.evaluate(() => {
      addEventListener(
        'click',
        (event) => {
          const item = (event.target as Element).closest('[role=menuitem]');
          if (item?.textContent?.includes('Move to')) performance.mark('move-open');
        },
        { capture: true },
      );
      addEventListener(
        'input',
        (event) => {
          if ((event.target as Element).matches('[cmdk-input]')) performance.mark('move-query');
        },
        { capture: true },
      );
    });
    const ready = (target: string, mark: string) =>
      page.evaluate(
        async ({ target, mark }) => {
          const start = performance.getEntriesByName(mark).at(-1)!.startTime;
          return new Promise<{ ms: number; rows: number; dom: number }>((resolve, reject) => {
            function sample() {
              if (performance.now() - start > 10_000) return reject(Error('Picker did not settle'));
              const options = Array.from(
                document.querySelectorAll('[data-testid="move-dialog"] [role="option"]'),
              );
              if (options.some((el) => el.textContent === target)) {
                resolve({
                  ms: performance.now() - start,
                  rows: options.length,
                  dom: document.body.querySelectorAll('*').length,
                });
              } else requestAnimationFrame(sample);
            }
            requestAnimationFrame(sample);
          });
        },
        { target, mark },
      );
    const isFolderResponse = (url: string, q: string | null) => {
      const { pathname, searchParams } = new URL(url);
      return (
        pathname === (after ? '/api/folders/destinations' : '/api/folders') &&
        searchParams.get('q') === q
      );
    };
    const results = [];
    for (let i = 0; i < 10; i++) {
      const openResponse = page.waitForResponse((response) =>
        isFolderResponse(response.url(), null),
      );
      await rowAction(page, note.title, 'Move to…');
      const opened = await ready('Clinic operations', 'move-open');
      const openBytes = (await (await openResponse).body()).byteLength;
      if (i === 3) await page.screenshot({ path: `${evidence}/${phase}-open-${depth}.png` });
      const searchResponse = after
        ? page.waitForResponse((response) => isFolderResponse(response.url(), query))
        : null;
      const input = list.locator('..').getByRole('combobox');
      await input.click();
      await input.fill(query);
      await expect(input).toHaveValue(query);
      const searched = await ready(
        ['Clinic operations', 'Workflow 0799', ...levels].join(' / '),
        'move-query',
      );
      const searchBytes = searchResponse ? (await (await searchResponse).body()).byteLength : 0;
      if (i >= 3) results.push({ opened, openBytes, searched, searchBytes });
      if (i < 9) {
        await page.keyboard.press('Escape');
        await expect(list).toBeHidden();
      }
    }
    writeFileSync(`${evidence}/${phase}-${depth}.json`, JSON.stringify(results, null, 2));
    await page.screenshot({ path: `${evidence}/${phase}-search-${depth}.png` });
    const move = page.waitForResponse(
      (res) => new URL(res.url()).pathname === `/api/documents/${note.id}/move`,
    );
    await wanted.click();
    const response = await move;
    expect(response.status()).toBe(200);
    expect((await response.json()).folderId).toBe(ids.at(-1));
    await page.goto(`/d/${ids.at(-1)}`);
    await expect(page.getByRole('main').getByText(query, { exact: true })).toBeVisible();
    await expect(
      page.getByTestId('folder-contents').getByRole('link', { name: new RegExp(note.title) }),
    ).toBeVisible();
    await page.screenshot({ path: `${evidence}/${phase}-moved-${depth}.png` });
  });
}
