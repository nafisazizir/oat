# trash-first-load-retry — Retry a failed first Trash load

status: review
branch: devin/1796613999-trash-first-load-retry

## Goal

Let users retry the first Trash read without closing the dialog.

## Context

Batch 13 scout finding 7: a temporary error from the first Trash request leaves only the option to
close the dialog and reopen it. The dialog and its page-loading state are shared by web and Desktop.

## Scope

In: first-page recovery in the shared Trash dialog. Out: continuation-page controls and Restore labels.

## Acceptance criteria

- [x] A failed first page shows Retry in Trash.
- [x] Retry requests the first page in the same dialog; successful recovery shows deleted pages.
- [x] Retry uses the same abort signal that existing dialog-close and scope-change handlers cancel.

## Verification

`pnpm --filter @oat/workspace-ui test workspace-ui.test.tsx`

`DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e documents.spec.ts --grep Trash --workers=1`

Run the [factory fast gates](../../.agent/FACTORY.md#3-global-gates-every-task).

## Design notes

Use the muted inline load-failure row and plain small secondary Retry from the Assistant refresh
pattern. Home Calendar uses the same button. The button stays focusable with its busy label during
a retry, which uses the same scoped, abortable Trash read session.

## Evidence

Against the unmodified dialog, the unit regression failed because there was no accessible Retry
button. With the fix, the workspace-ui and web unit suites passed (199 and 251 tests respectively).
Chromium sent a 503 for the first read, then verified Retry requested page one in the same workspace and
the deleted note appeared. Local before/after and recovery captures cover both light and dark themes.
Native Electron/macOS, non-Chromium browsers, and a live backend outage were not exercised.
