# Second scout finding 5 — Defer closed meeting transcripts

status: verify
milestone: M3 · deps: 3.4, 6.4 · branch: devin/1796440141-lazy-transcript-payload

## Goal

Finished meeting notes should load without serializing transcript text until the reader is opened.
Moment links and in-progress recordings should still get the initial lines with the document.

## Context and scope

Finding 5 affects the authenticated web note, not the app shell (PR #67). The public share route
already shows or omits an inline transcript according to the link's permissions; neither that
route nor the desktop reader changes. The 5,000-line cap and the separate paging issue (finding 2)
are out of scope.

## Acceptance criteria

- [x] Closed notes omit transcript lines from the response and do not request them at mount.
- [x] Opening a note's transcript loads its lines through the existing authenticated meeting API.
      A failed request can be retried; reopening a loaded transcript does not fetch it again.
- [x] Moment links and in-progress recordings include the initial lines.
- [x] Benchmarks compare document bytes and load time, first open and a moment link to main.

## Verification

- `pnpm run ci --fast`
- `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e meeting.spec.ts recording.spec.ts search.spec.ts sharing.spec.ts`
- Functional try-it: `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e meeting.spec.ts -g 'closed transcript omits'`
- Try it with Mailpit and a migrated local benchmark DB, with the app running on port 3107
  against that DB: `node docs/tasks/evidence/lazy-transcript-payload.mjs after 3107`.
  The DB defaults to `postgres://oat:oat@127.0.0.1:54329/oat_transcript_bench`;
  `BENCH_DATABASE_URL` overrides it. The script creates a test account and two notes.

## Design notes

The closed meeting's page props retain a capped line count for the toggle's accessible name and
recording eligibility, but no text. The reader uses the existing permission-checked meeting
endpoint on open. Live polling still uses the initial transcript and the same incremental cursor.

## Benchmark evidence

Local Chromium (1440×900), same machine and PostgreSQL database, against two production
`next build` standalone servers: `origin/main` (`884fc17`) and this branch. Each served
finished meeting notes seeded with the same 20 or 5,000 synthetic lines. Medians of seven
document navigations per cell, after an unmeasured route warm-up. **Cold** uses a fresh browser
context with only the auth state; **warm** reuses the browser context and cache. Server and DB
are warm in both cases. Decoded HTML is the browser response body's byte length; gzip is
`PerformanceNavigationTiming.encodedBodySize`; load time is navigation start to load-event end.

| Lines | Cache | Decoded HTML bytes before → after | Gzip bytes before → after | Load (ms) before → after |
| ---: | :--- | ---: | ---: | ---: |
| 20 | Cold | 66,152 → 58,466 | 13,054 → 10,571 | 205 → 215 |
| 20 | Warm | 66,109 → 58,466 | 11,985 → 10,571 | 78 → 78 |
| 5,000 | Cold | 1,634,492 → 64,145 | 249,753 → 11,717 | 304 → 198 |
| 5,000 | Warm | 1,634,535 → 64,145 | 249,753 → 11,812 | 158 → 68 |

The HTML contained all 20/5,000 fixture markers before, and zero after. First open measures
the click on a hydrated closed note until a transcript row has visible layout. The deep-link
sample measures navigation start to the requested middle row being visible and highlighted.
Seven warm samples per interaction; timings are local, not production-network estimates.

| Lines | First open (ms) before → after | Deep-link focus (ms) before → after |
| ---: | ---: | ---: |
| 20 | 10 → 29 | 213 → 203 |
| 5,000 | 11 → 65 | 341 → 349 |

The first open now costs a round trip (+19/+54 ms locally), stays under 70 ms in these
medians, and does not refetch on reopen. The deep-link path stays eager.

## Check results

- Web integration: meeting (6 passed) and sharing (13 passed), including the public link's
  transcript permission.
- Web E2E: 17 passed and one evidence-only case skipped in the focused run. The new failure
  test's expected HTTP 503 initially tripped the console fixture; scoped the fixture opt-out to
  that case and confirmed it passes (2 passed including sign-in). Existing E2E covered opening,
  deep links, browser recording, and link viewing.
- Fast gate: format, actionlint and lint passed. Typecheck failed locally only in the desktop build
  due to missing `electron-builder`. The first unit run timed out on an existing editor property
  test; the repo test step passed on retry with the hosted `OAT_TEST_TIMEOUT_SCALE=3` (24/24 tasks).
- Desktop runtime and production-network latency were not tested. Hosted checks and review
  remain for the PR.
