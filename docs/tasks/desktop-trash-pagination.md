# Page desktop Trash

status: verify

milestone: M9 · deps: [Web Trash pagination](trash-pagination.md) · branch: devin/1796448875-desktop-trash-pagination

## Goal

Opening desktop Trash with thousands of deleted notes should be about as fast as opening a small Trash.

## Design

The desktop shell no longer lists all deleted documents on sign-in or sync refresh. The dialog requests
up to 24 rows on open from the shared newest-first cursor API through the desktop bridge and appends
older rows with **Load more**. It uses the same optimistic Restore and Delete forever as web.
The desktop shell still reconciles missing SQLite meeting-note summaries and the selected document's
Trash status with bounded ID lookups. Those rows do not appear in the dialog before their page is loaded.

## Acceptance criteria

- [x] The desktop shell no longer fetches the full Trash before opening the dialog.
- [x] The dialog loads one page on open; **Load more** appends the next page.
- [x] Restore and Delete forever work on both the first and a later page.
- [x] Local meeting-note reconciliation remains intact.
- [x] Record same-machine before/after metrics and note platform limits.

## Verification

Try it on macOS with dependencies installed: `pnpm dev:app && OAT_WEB_URL=http://localhost:3000 pnpm --filter @oat/desktop dev`.
Sign in to the local app, open the command palette, select **Trash**, and click **Load more** if
the workspace has at least 25 deleted notes.

Renderer regression: `pnpm --filter @oat/desktop test src/renderer/src/windows/shell.test.tsx src/renderer/src/workspace/home-data.test.tsx`.
The shell test checks that Trash is lazy, loads 24 then 28 rows, and removes restored and permanently
deleted notes from both pages. The shared workspace UI and web documents integration suites also
cover pagination and permission-checked ID reconciliation.

## Evidence

Built desktop renderer at baseline `8438466` and after the change, served locally on the same
four-vCPU Intel Xeon Linux VM. Headless Chromium at 1440 × 900 ran both builds with identical
synthetic 20- and 2,000-note fixtures and a mocked Electron bridge. Five opens per fixture in a
warmed shell: timed the Trash palette click through the first visible row, including Playwright's
click and visibility waits. Bytes are decoded JSON for one Trash response (before: shell startup;
after: first dialog page), not cumulative reads. The benchmark isolates renderer costs rather
than measuring network, database, or native IPC latency.

| Deleted notes | Decoded bytes, before → after | Mounted rows, before → after | Dialog descendants, before → after | Median to first visible row, before → after |
| ---: | ---: | ---: | ---: | ---: |
| 20 | 6,161 → 6,193 | 20 → 20 | 489 → 489 | 227 → 242 ms |
| 2,000 | 616,001 → 7,431 | 2,000 → 24 | 48,009 → 587 | 1,018 → 268 ms |

Samples in order: before 20: 275 / 224 / 211 / 227 / 284 ms; before 2,000: 1,024 / 1,018 /
902 / 929 / 1,033 ms; after 20: 242 / 288 / 188 / 214 / 338 ms; after 2,000: 213 / 319 /
268 / 254 / 368 ms.

A separate Chromium run forwarded the built renderer's bridge calls to the real local Next API
with a throwaway PostgreSQL database. It showed 24 → 28 rows and confirmed on both pages:
Restore returned 200 and a subsequent GET showed `deletedAt: null`; Delete forever returned 204
and a subsequent GET returned 404. Both actions removed the rows from the dialog. Native macOS
Electron was not tested.

Uncropped screenshots (1440 × 900) in session evidence: `desktop-trash-before-2000.png`,
`desktop-trash-after-2000.png`, and `desktop-trash-after-2000-page-2.png`.
