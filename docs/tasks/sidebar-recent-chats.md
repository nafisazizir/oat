# Sidebar recent chats

status: verify

## Goal

Load the five recent conversations shown in the shared sidebar without rereading history on
unrelated navigation. Keep **View all** and full conversation paging unchanged.

## Context

Batch 12 scout finding 9 measured a 100-summary response on each route transition for a workspace
with 105 chats. PR #36 defined when **View all** is shown; #87 and #90 cover history recovery and
paging.

## Acceptance criteria

- The sidebar shows up to five recent conversations, newest first. Expanded **View all** appears
  only when there are older conversations; the collapsed shortcut stays available.
- Home → note → Settings → Home does not reread the sidebar list. Saving or continuing a
  conversation, or changing a note's access, refreshes the recent list in that workspace.
- The full conversation list still pages past 100 and opens an older chat.

## Verification

```sh
DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_WORKERS=2 E2E_TIMEOUT_SCALE=2 pnpm --filter @oat/web e2e assistant.spec.ts
```

## Design

The sidebar requests `limit=5` on mount, workspace changes and reconnects. The chat list API uses the
existing cursor to indicate an older page; callers that omit the limit still receive up to 100
summaries. The shared Assistant announces a workspace-scoped event after it reads back a saved turn,
so both web and desktop sidebars update without depending on route changes.
Confirmed tree mutations that can change document access (trash, restore, permanent delete,
folder delete and moves that make notes private) and sharing visibility updates also invalidate the
list. Ordinary edits, folder moves that preserve visibility and link rotation do not change chat access.

## Benchmark

Compared main at `d817fce` with this change on the same Ubuntu Linux VM (4 vCPUs, Intel Xeon),
using headless Chromium (Playwright 1.65.1), Node 24.23.0, `next dev` and local Postgres. Each
fixture was a fresh signed-in user with one note and 5 or 105 timestamped workspace chats. A single
worker reloaded Home and clicked Home → note → Settings → Home six times per fixture; discarded
the first cycle to warm routes. After each step reached the expected URL and sidebar state, the
capture allowed 250 ms for requests. Counts are completed sidebar GETs, bytes are decoded response
body sizes, and timings are medians of five Chromium request samples (not page navigation times).

| Saved chats | Phase | Requests before → after | Rows before → after | Decoded bytes before → after |
| ----------: | ----- | ----------------------: | ------------------: | ---------------------------: |
| 5 | Home reload | 1 → 1 | 5 → 5 | 1,171 → 1,171 |
| 5 | Each of the three transitions | 1 → 0 | 5 → 0 | 1,171 → 0 |
| 105 | Home reload | 1 → 1 | 100 → 5 | 23,092 → 1,242 |
| 105 | Each of the three transitions | 1 → 0 | 100 → 0 | 23,092 → 0 |

| Saved chats | Phase | TTFB before → after (ms) | Request duration before → after (ms) |
| ----------: | ----- | -----------------------: | -----------------------------------: |
| 5 | Home reload | 48.7 → 45.7 | 50.8 → 50.4 |
| 5 | Home → note | 202.8 → — | 212.7 → — |
| 5 | Note → Settings | 151.4 → — | 160.6 → — |
| 5 | Settings → Home | 23.5 → — | 27.3 → — |
| 105 | Home reload | 38.0 → 32.8 | 40.9 → 37.9 |
| 105 | Home → note | 202.6 → — | 216.4 → — |
| 105 | Note → Settings | 149.1 → — | 228.2 → — |
| 105 | Settings → Home | 22.0 → — | 25.2 → — |

All samples mounted five recent links. **View all** appeared only with the larger fixture. Its
initial payload dropped 94.6%; the three passive transitions sent no sidebar requests in either
fixture. These results do not measure production or Electron timing.

## Evidence

- `pnpm run ci --fast`: format, actionlint, typecheck, lint, and unit tests all passed.
- Chat API integration: 24 passed, including limited results, permission filtering, malformed
  limits and unchanged default paging.
- Chromium Assistant suite: 14 passed. In the 105-chat fixture, **View all** loaded 100 rows, then
  the remaining five. The oldest conversation opened, and a new reply brought it into the recents.
  Screenshots: `chat-history-after-sidebar.png`, `chat-history-after-load-more.png`,
  `chat-history-after-loaded.png` in the verification session's evidence directory.
- Native Electron UI, a production build and real AI providers were not exercised.
