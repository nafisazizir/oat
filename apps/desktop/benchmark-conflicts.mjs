import assert from 'node:assert/strict';
import console from 'node:console';
import { performance } from 'node:perf_hooks';
import process from 'node:process';

import { LocalStore } from '@oat/local-store';

import { SyncService } from './src/main/sync-service.ts';

const date = '2026-11-30T11:00:00.000Z';
const workspace = { id: 'ws', name: 'Design Ops', role: 'owner' };
const body = {
  type: 'doc',
  content: Array.from({ length: 120 }, (_, i) => ({
    type: 'paragraph',
    content: [
      {
        type: 'text',
        text: `${i}. Follow up with client about onboarding plans and initial beta test; verify open support questions. `.repeat(
          6,
        ),
      },
    ],
  })),
};
const copyBody = globalThis.structuredClone(body);
copyBody.content[0].content[0].text = 'Confirm the rollout date with the client.';

function medianMs(samples, read, validate) {
  const times = Array.from({ length: samples }, () => {
    const start = performance.now();
    const result = read();
    const elapsed = performance.now() - start;
    validate(result);
    return elapsed;
  });
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)].toFixed(3);
}

const store = new LocalStore({ path: ':memory:' });
const sync = new SyncService({
  dir: '.',
  openStore: () => store,
  isRecording: () => false,
  onStatus: () => {},
  log: { info: () => {}, warn: () => {}, error: console.error },
  engine: { setTimer: () => () => {} },
  transport: {
    push: () => assert.fail('Unexpected push'),
    pull: () => assert.fail('Unexpected pull'),
  },
});

try {
  await sync.setUser('benchmark');
  let seeded = 0;
  const results = [];
  for (const count of [1, 40, 200]) {
    const changes = [{ op: 'upsert', table: 'workspace', row: workspace }];
    for (let i = seeded; i < count; i++) {
      for (const copy of [false, true]) {
        changes.push({
          op: 'upsert',
          table: 'document',
          row: {
            id: copy ? `copy${i}` : `original${i}`,
            workspaceId: workspace.id,
            folderId: null,
            ownerId: 'benchmark',
            kind: 'page',
            title: `Project decision ${i}${copy ? ' (conflicted copy)' : ''}`,
            contentJson: copy ? copyBody : body,
            visibility: 'private',
            version: 1,
            createdAt: date,
            updatedAt: date,
            deletedAt: null,
            conflictOfId: copy ? `original${i}` : null,
            conflictDevice: copy ? 'Meeting room Mac' : null,
            conflictAt: copy ? date : null,
          },
        });
      }
    }
    store.applyPull(
      { changes, cursor: `c${count}`, hasMore: false, workspaceIds: [workspace.id] },
      store.pullCursor(),
    );
    seeded = count;

    const assertCount = (rows) => assert.equal(rows.length, count);
    results.push({
      conflicts: count,
      'store list (ms)': medianMs(9, () => store.conflicts(), assertCount),
      'service list (ms)': medianMs(9, () => sync.conflicts(), assertCount),
      'service compare one pair (ms)': medianMs(
        101,
        () => sync.conflict('copy0'),
        (detail) => {
          assert.equal(detail.original.length, 121);
          assert.equal(detail.copy.length, 121);
          assert.deepEqual(detail.original[1], {
            text: body.content[0].content[0].text,
            changed: true,
          });
          assert.deepEqual(detail.copy[1], {
            text: copyBody.content[0].content[0].text,
            changed: true,
          });
        },
      ),
    });
  }
  console.log(
    `Node ${process.version}, in-memory SQLite; ${Buffer.byteLength(JSON.stringify(body))} bytes per original, ${Buffer.byteLength(JSON.stringify(copyBody))} bytes per copy. Medians of 9 list calls and 101 single-pair comparison calls per size.`,
  );
  console.table(results);
} finally {
  await sync.shutdown();
}
