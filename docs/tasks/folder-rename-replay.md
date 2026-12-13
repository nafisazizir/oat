# Batch loaded web folder refreshes

Status: review · Milestone M3 · scout batch 15, finding 3.

Renaming an open folder updates its header via a route refresh. Once five pages have
been loaded, that refresh used to chain four child-page requests even though the rename
did not change any children. Live sync can independently refresh the same route.

Keep the [initial loader and keyset order](folder-pagination.md), but restore the
previously loaded children in batches of at most ten pages. Leave ordinary Load more
and the local and live-sync refresh triggers unchanged. The same view is used by
Desktop for online folders; the benchmark below covers only web.

## Acceptance and verification

- The first page and ordinary continuation are still 24 items each.
- With 120 of 121 children loaded, a rename sends one continuation per route refresh
  and Load more still appends the final child exactly once.
- Child renames beyond page one, membership changes, and refresh error/retry still work.

Try it:
`docker compose up --build -d --wait postgres redis mailpit oauth && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e documents.spec.ts -g 'pages folder contents|refreshes loaded folder pages'`

## Benchmark

Local Playwright Chromium against Next.js dev and Postgres, comparing `f3463df4` with
the batched refresh. A signed-in user opened a 121-note folder and clicked Load more
four times to reach 120 rows. Each condition is five renames after warmup. Playwright
forwarded each child request to the real server and optionally held its response for
200 ms. Enter in the sidebar rename input starts the browser timer; the last transition
to an enabled Load more with the new header stops it, including any trailing live-sync
refresh. The no-SSE run disabled EventSource before opening the folder.

| Live sync | Delay per child response | Child GETs before → after | Peak in flight before → after |
| --------- | -----------------------: | ------------------------: | ----------------------------: |
| Off       |                     0 ms |                     4 → 1 |                         1 → 1 |
| Off       |                   200 ms |                     4 → 1 |                         1 → 1 |
| On        |                     0 ms |                     8 → 2 |                         1 → 1 |
| On        |                   200 ms |                     8 → 2 |                         2 → 1 |

| Live sync | Delay per child response | Median before | Median after |
| --------- | -----------------------: | ------------: | -----------: |
| Off       |                     0 ms |        927 ms |       956 ms |
| Off       |                   200 ms |      1,830 ms |       834 ms |
| On        |                     0 ms |      1,866 ms |     1,796 ms |
| On        |                   200 ms |      2,683 ms |     2,360 ms |

All child GETs returned HTTP 200. Both builds made one route refresh with SSE off
and two with SSE on. The single-page control made no child GETs in either build.
With no injected delay, observed timings varied; the reliable gain there is request
count. Production latency, other browsers, the desktop runtime, and folders requiring
multiple refresh batches were not measured.

## No-regression evidence

- `pnpm run ci --fast`: format, actionlint, typecheck, lint, and unit tests passed.
- `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web test:int src/server/api/folders.int.test.ts`:
  15 passed. The batch preserves folder-first keyset order, excludes hidden and trashed
  children, and confirms invalid sizes are rejected and deleted cursors still work.
- Chromium passed both folder pagination cases: the renamed folder keeps its 120 loaded
  rows and loads the final note on demand; the existing case covers an injected refresh
  error and retry, renames past page one, a child insertion and trash, and private access.
