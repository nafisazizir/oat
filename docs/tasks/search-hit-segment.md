# search-hit-segment — Highlight the clicked transcript search result

status: review
branch: devin/1796622439-search-hit-segment

## Goal

Open the exact transcript line from full Search or the command palette, even when multiple lines
start in the same second.

## Context and scope

Batch 16 scout finding 1; follow-up to [3.6 Search](3.6-search.md). Change shared search navigation,
not search ranking, transcript windowing, or existing time-only links.

## Acceptance criteria

- [x] Clicking a transcript match in full Search or the command palette highlights that line.
- [x] Both surfaces carry the exact segment ID and the existing fallback timestamp.

## Verification

With local Compose services running:

```sh
DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_TIMEOUT_SCALE=2 pnpm --filter @oat/web e2e search.spec.ts -g 'highlights the clicked transcript line|Enter opens the hit' --workers=1
```

Run the [factory gates](../../.agent/FACTORY.md#3-global-gates-every-task).

## Root cause

The search response already includes the segment ID as `TranscriptHit.id`, but both result
surfaces previously built document targets with just the start time. Both 30,050 ms and
30,650 ms serialize to `t=30`, so the meeting viewer's time fallback highlighted the first
line even with the matching line loaded. The existing `seg` parameter selects that exact
line; the shared search target must pass it without dropping the fallback time.

## Evidence

In Chromium with local Postgres, both regressions initially returned “Let’s get started.”
when they expected “Brightsmile will publish the timeline on Friday.” The search API returned
the exact ID, but the result linked to `?t=30`. Opening the same URL with the returned
`seg` highlighted “Brightsmile” on the unchanged app, ruling out missing transcript data.

With shared exact targets, both clicks and the existing palette Enter test passed: Playwright
reported `4 passed` including auth setup. The focused unit run reported `50 passed`
(`1 failed | 7 passed` against the time-only target builder). `pnpm run ci --fast` reported
`ci: ok`: format, actionlint, typecheck, lint, and unit tests all passed.

Native Electron/macOS, offline search in the running desktop app, and non-Chromium browsers
were not run.
