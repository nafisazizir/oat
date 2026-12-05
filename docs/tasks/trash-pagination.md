# Page the web Trash dialog

status: in-review

milestone: M9 · branch: devin/1796446098-trash-pagination

## Goal

Opening a Trash with thousands of deleted notes should mount and fetch about as much as a small Trash.

## Context and scope

- Fifth scout batch, finding 3. PR #67 deferred Trash out of the web shell; it still loaded all rows on open.
- Trash remains in the command palette (D-41). Desktop still uses the existing list contract for local-note reconciliation.

## Acceptance criteria

- Opening web Trash makes one bounded request and shows the newest notes first.
- **Load more** appends older notes; a failed continuation keeps the rows and can be retried.
- **Load more** remains visible on short screens while the Trash rows scroll.
- Workspace membership and visibility apply to every page. Restore and permanent delete work on the first and later pages.
- Record same-machine before/after payload bytes, mounted rows, dialog elements and median time to first visible row.

## Design notes

The web-only paged read sorts by deletion time descending and ID ascending. The cursor preserves Postgres timestamp precision and does not depend on its boundary row still being in Trash. The dialog resets on close or workspace, account or role change; shell refreshes do not discard loaded pages.

## Verification

With dependencies and Chromium installed, run:

```sh
docker compose up --build -d --wait postgres redis mailpit oauth && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e documents.spec.ts -g 'pages Trash'
```

## Evidence

Same four-vCPU Intel Xeon Linux VM, local Next dev (`apps/web/e2e/web-server.ts`), headless Chromium at 1440 × 900. Both runs used identical deleted-note fixtures (20 notes, then the same workspace increased to 2,000, with no live notes). In each case, five dialog opens in one warmed Home tab were timed from clicking the Trash palette item through Playwright waiting for the first row to be visible, including actionability and first request's route compilation. Response bytes are decoded; row and element counts are medians. Baseline: `305bfa7`.

| Deleted notes | Decoded bytes, before → after | Mounted rows, before → after | Dialog descendants, before → after | Median first visible row, ms, before → after |
| ---: | ---: | ---: | ---: | ---: |
| 20 | 7,501 → 7,533 | 20 → 20 | 489 → 489 | 360 → 353 |
| 2,000 | 750,001 → 9,084 | 2,000 → 24 | 48,009 → 587 | 2,702 → 312 |

Timing samples in order: before 20: 1,546 / 327 / 500 / 360 / 314; before 2,000: 3,641 / 4,092 / 2,542 / 2,702 / 2,636; after 20: 2,162 / 353 / 244 / 364 / 283; after 2,000: 267 / 269 / 364 / 312 / 323.
