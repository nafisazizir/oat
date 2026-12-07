/* global document, requestAnimationFrame, window */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '.');
const mode = process.argv[3] ?? 'paged';
const evidence = process.argv[4];
const sizes = (process.env.OAT_BENCH_SIZES ?? '24,1000,5000').split(',').map(Number);
const runs = Number(process.env.OAT_BENCH_RUNS ?? 5);
assert(['full', 'paged'].includes(mode), 'Choose full (before) or paged (after).');
assert(runs > 0 && sizes.every((size) => size >= 24));

const require = createRequire(join(root, 'apps/desktop/package.json'));
const { createServer } = await import(require.resolve('vite'));
const { default: react } = await import(require.resolve('@vitejs/plugin-react'));
const { default: tailwind } = await import(require.resolve('@tailwindcss/vite'));
const { chromium } = require('@playwright/test');

const server = await createServer({
  configFile: false,
  root: join(root, 'apps/desktop/src/renderer'),
  plugins: [react(), tailwind()],
  clearScreen: false,
  logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } },
});
await server.listen();
const origin = server.resolvedUrls.local[0];
const browser = await chromium.launch();

function fixture(size) {
  const user = { id: 'person-alex-morgan', name: 'Alex Morgan', email: 'alex@northstar.example' };
  const workspace = {
    id: 'workspace-northstar-studio',
    name: 'Northstar Studio',
    role: 'owner',
    slug: 'northstar-studio',
    canCreate: true,
    memberCount: 5,
    joinedAt: '2026-01-01T00:00:00.000Z',
  };
  const titles = [
    'Lakeside pilot — launch readiness',
    'Design review — workspace onboarding',
    'Customer advisory board follow-up',
    'Northstar weekly planning',
    'Platform reliability check-in',
    'Research synthesis — clinic scheduling',
    'Accessibility audit findings',
    'Field team handoff',
    'Partner integration — next steps',
    'Support triage and release notes',
    'Data retention policy review',
    'Sprint retro — mobile experience',
  ];
  const date = Date.now();
  const docs = Array.from({ length: size }, (_, i) => {
    const at = new Date(date - ((size - i) * 47 + 90) * 60_000).toISOString();
    return {
      id: `note-${String(i + 1).padStart(5, '0')}`,
      workspaceId: workspace.id,
      folderId: null,
      ownerId: user.id,
      kind: i % 3 === 0 ? 'page' : 'meeting',
      title: titles[(size - 1 - i) % titles.length],
      visibility: i % 2 === 0 ? 'workspace' : 'private',
      version: 3,
      createdAt: at,
      updatedAt: at,
      deletedAt: null,
      access: { edit: true, delete: true },
    };
  });
  return { user, workspace, docs };
}

async function installBridge(page, data, expected) {
  await page.addInitScript(
    ({ user, workspace, docs, expected }) => {
      const snapshot = {
        state: {
          auth: { status: 'signed-in', user },
          recording: { status: 'idle' },
          activeMeetingId: null,
          sync: {
            state: 'idle',
            pending: 0,
            parked: 0,
            lastSyncedAt: null,
            pullRevision: 0,
            error: null,
          },
        },
        seq: 1,
      };
      const bridgeCalls = {
        'state:get': snapshot,
        'app:info': { appOrigin: 'http://localhost', dev: true, packaged: false },
        'onboarding:get': { needed: false, guide: false },
        'calendar:get': {
          seq: 1,
          events: [],
          eventkit: 'unavailable',
          google: 'off',
          updatedAt: null,
        },
        'conflicts:list': { conflicts: [] },
        'meetings:list': { notes: [] },
        'prompt:get': null,
        'recording:get': { seq: 1, status: 'idle' },
        'workspaces:list': {
          activeId: workspace.id,
          targetId: workspace.id,
          workspaces: [workspace],
        },
      };
      const payloads = [];
      window.homeBench = { payloads, firstReady: null };
      const send = (body, measured = false) => {
        if (measured) {
          const encoded = JSON.stringify(body);
          payloads.push({ bytes: new TextEncoder().encode(encoded).length, at: performance.now() });
          body = JSON.parse(encoded);
        }
        return { ok: true, value: { status: 200, headers: {}, body } };
      };
      const homePage = (offset) => ({
        documents: docs
          .slice(Math.max(0, docs.length - offset - 24), docs.length - offset)
          .reverse()
          .map(({ id, title, kind, updatedAt }) => ({ id, title, kind, updatedAt })),
        nextOffset: offset + 24 < docs.length ? offset + 24 : null,
      });
      const sidebarNode = ({
        workspaceId: _workspaceId,
        folderId,
        createdAt: _createdAt,
        ...doc
      }) => ({
        ...doc,
        parentId: folderId,
      });
      const sidebarPage = (matching, offset) => ({
        nodes: matching.slice(offset, offset + 24).map(sidebarNode),
        nextOffset: offset + 24 < matching.length ? offset + 24 : null,
      });
      window.oat = {
        version: 1,
        platform: 'linux',
        subscribe: () => () => {},
        send: () => {},
        async invoke(channel, request) {
          if (channel !== 'api:request') {
            if (Object.hasOwn(bridgeCalls, channel))
              return { ok: true, value: bridgeCalls[channel] };
            return { ok: false, error: { code: 'unsupported', message: channel } };
          }
          const { path, query } = request;
          if (path === '/api/workspaces')
            return send({ activeWorkspaceId: workspace.id, workspaces: [workspace] });
          if (path === '/api/workspaces/joinable') return send({ workspaces: [], invites: [] });
          if (path === '/api/chat/threads') return send({ threads: [], nextCursor: null });
          if (path === '/api/folders') return send([], true);
          if (path === '/api/documents') return send(query?.trash ? [] : docs, !query?.trash);
          if (path === '/api/documents/home') return send(homePage(query.offset), true);
          if (path === '/api/sidebar') {
            const branch = (area) =>
              docs.filter((doc) => (doc.visibility === 'private') === (area === 'private'));
            if (query.shell) {
              const privatePage = sidebarPage(branch('private'), 0);
              const sharedPage = sidebarPage(branch('shared'), 0);
              const visible = new Set(
                [...privatePage.nodes, ...sharedPage.nodes].map(({ id }) => id),
              );
              const home = homePage(0);
              return send(
                {
                  private: privatePage,
                  shared: sharedPage,
                  home: {
                    ...home,
                    documents: home.documents.map((doc) => (visible.has(doc.id) ? doc.id : doc)),
                  },
                },
                true,
              );
            }
            if (query.ids) {
              const ids = new Set(JSON.parse(query.ids));
              return send({
                nodes: docs.filter(({ id }) => ids.has(id)).map(sidebarNode),
                nextOffset: null,
              });
            }
            return send(sidebarPage(branch(query.area), query.offset), true);
          }
          if (path.startsWith('/api/documents/')) {
            const found = docs.find(({ id }) => path === `/api/documents/${id}`);
            if (found)
              return send({
                ...found,
                contentJson: {
                  type: 'doc',
                  content: [
                    {
                      type: 'paragraph',
                      content: [
                        {
                          type: 'text',
                          text: 'The team agreed to start with a small pilot and review adoption after two weeks.',
                        },
                      ],
                    },
                  ],
                },
              });
          }
          return send([]);
        },
      };
      requestAnimationFrame(function poll() {
        const home = document.querySelectorAll('[data-testid="home-note-row"]').length;
        const sidebar = document.querySelectorAll('[data-testid="tree-item"]').length;
        window.homeBench.observed = { home, sidebar };
        if (payloads.length && home === expected.home && sidebar === expected.sidebar) {
          const ready = performance.now();
          window.homeBench.firstReady = {
            home,
            sidebar,
            bytes: payloads.reduce((bytes, p) => bytes + p.bytes, 0),
            lastBridgeToRowsMs: ready - payloads.at(-1).at,
            navigationToRowsMs: ready,
          };
        } else requestAnimationFrame(poll);
      });
    },
    { ...data, expected },
  );
}

const median = (values) => {
  const ordered = values.toSorted((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 0 ? (ordered[mid - 1] + ordered[mid]) / 2 : ordered[mid];
};

try {
  const cases = [];
  for (const size of sizes) {
    const expected =
      mode === 'full' ? { home: size, sidebar: size } : { home: 24, sidebar: Math.min(48, size) };
    const data = fixture(size);
    const samples = [];
    for (let sample = 0; sample <= runs; sample++) {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 960 },
        colorScheme: 'light',
      });
      page.on('pageerror', (error) => console.error(error.message));
      try {
        await installBridge(page, data, expected);
        await page.goto(origin, { waitUntil: 'commit', timeout: 90_000 });
        try {
          await page.waitForFunction(() => window.homeBench?.firstReady, undefined, {
            timeout: 90_000,
          });
        } catch (error) {
          const observed = await page.evaluate(() => window.homeBench?.observed);
          throw new Error(
            `${mode} ${size} notes, sample ${sample}: expected ${JSON.stringify(expected)}, observed ${JSON.stringify(observed)}`,
            { cause: error },
          );
        }
        const result = await page.evaluate(() => window.homeBench.firstReady);
        if (sample) samples.push(result);
        if (sample === runs && mode === 'paged' && evidence && size === sizes.at(-1)) {
          await page.screenshot({ path: join(evidence, 'desktop-home-bounded.png') });
          const moreNotes = page.getByRole('button', { name: 'Load more notes', exact: true });
          const boundary = page.getByTestId('home-note-row').nth(24);
          await moreNotes.click();
          await boundary.waitFor();
          assert.equal(await page.getByTestId('home-note-row').count(), 48);
          await boundary.scrollIntoViewIfNeeded();
          const privateTree = page.getByTestId('page-tree');
          await privateTree.getByRole('button', { name: 'Load more', exact: true }).click();
          assert.equal(await privateTree.getByTestId('tree-item').count(), 48);
          await page.screenshot({ path: join(evidence, 'desktop-home-load-more.png') });
          const laterNote = privateTree.locator('[data-node-id="note-00052"] a').first();
          await laterNote.click();
          await page
            .getByText('The team agreed to start with a small pilot', { exact: false })
            .waitFor();
          await page.screenshot({ path: join(evidence, 'desktop-sidebar-open-older-note.png') });
        }
      } finally {
        await page.close();
      }
    }
    cases.push({
      notes: size,
      homeRows: expected.home,
      sidebarRows: expected.sidebar,
      decodedBytes: median(samples.map(({ bytes }) => bytes)),
      lastBridgeToRowsMs: median(samples.map(({ lastBridgeToRowsMs }) => lastBridgeToRowsMs)),
      navigationToRowsMs: median(samples.map(({ navigationToRowsMs }) => navigationToRowsMs)),
      samples,
    });
  }
  console.log(JSON.stringify({ mode, chromium: browser.version(), cases }, null, 2));
} finally {
  await browser.close();
  await server.close();
}
