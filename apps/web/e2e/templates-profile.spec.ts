import { readFileSync } from 'node:fs';

import { createDb, template } from '@oat/db';

import { expect, test } from './fixtures';
import { databaseUrlFile } from './paths';

const TOPICS = ['Goals', 'Progress', 'Decisions', 'Risks', 'Follow-ups'];
const SUBJECTS = ['delivery', 'product', 'support', 'engineering', 'operations', 'design'];
const GUIDANCE = [
  'Summarize the context that explains why this came up and what the team needs to know.',
  'Distinguish what was agreed from what is still open or needs input from other teams.',
  'Capture concrete examples when they clarify the impact, without repeating the discussion.',
  'Include owners and expected dates only when someone explicitly gave them in the meeting.',
  'Preserve a short quote when it adds useful nuance to a decision or an unresolved concern.',
  'If this was not discussed, say so instead of inventing details or inferring commitments.',
  'Lead with the outcome and describe the reasoning behind it in one or two short sentences.',
  'Call out dependencies between teams and record the next checkpoint if one was established.',
  'Use clear, direct wording that makes sense to someone who did not attend this meeting.',
];
const SAMPLES = 20;

test.skip(!process.env.OAT_PROFILE_TEMPLATES, 'Opt-in gallery load benchmark');

test('measure an authenticated gallery with 100 custom templates', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const workspaces = await page.request.get('/api/workspaces');
  expect(workspaces.ok()).toBe(true);
  const { activeWorkspaceId: workspaceId } = await workspaces.json();
  expect(workspaceId).toBeTruthy();
  const db = createDb(readFileSync(databaseUrlFile(new URL(baseURL!).port), 'utf8').trim());
  let seed = 13;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  try {
    await db.insert(template).values(
      Array.from({ length: 100 }, (_, i) => ({
        workspaceId,
        name: `Project review ${String(i + 1).padStart(3, '0')}`,
        instructions: 'Capture the outcomes and follow-ups from a project review.',
        sectionsJson: TOPICS.map((heading, j) => ({
          heading,
          instructions: [
            `For ${heading.toLowerCase()}, focus on the ${SUBJECTS[next() % SUBJECTS.length]} discussion.`,
            ...Array.from({ length: 7 }, () => GUIDANCE[next() % GUIDANCE.length]),
            `Reference T${i}S${j}.`,
          ].join(' '),
        })),
      })),
    );
  } finally {
    await db.$client.end();
  }

  const list = await page.request.get(`/api/templates?workspaceId=${workspaceId}`);
  expect(list.ok()).toBe(true);
  const jsonBytes = (await list.body()).length;
  const apiBody = await list.json();
  expect(apiBody.custom).toHaveLength(100);
  expect(apiBody.custom[0].sections[0].instructions).toContain('Reference T0S0.');

  await page.setViewportSize({ width: 1280, height: 860 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const samples = [];
  for (let i = -3; i < SAMPLES; i++) {
    const response = (await page.goto('/templates'))!;
    expect(response.ok()).toBe(true);
    const html = await response.text();
    await expect(page.getByTestId('template-card')).toHaveCount(105);
    const times = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      return {
        ttfbMs: nav.responseStart - nav.requestStart,
        documentMs: nav.responseEnd - nav.startTime,
        dclMs: nav.domContentLoadedEventEnd - nav.startTime,
        loadMs: nav.loadEventEnd - nav.startTime,
        wireBodyBytes: nav.encodedBodySize,
      };
    });
    if (i >= 0) {
      samples.push({
        ...times,
        htmlBytes: Buffer.byteLength(html),
        markers: new Set(html.match(/Reference T\d+S\d+\./g)).size,
      });
    }
  }
  console.log('TEMPLATE_PROFILE', JSON.stringify({ jsonBytes, samples }));
});
