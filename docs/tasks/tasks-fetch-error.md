# tasks-fetch-error — Show task fetch failures

status: review
branch: devin/1796433973-tasks-fetch-error

## Goal

Show a task fetch failure as an error with a retry, not as an empty list or another filter’s results.

## Context and scope

Finding 4 of the launch scout. Keep the change in the shared Tasks list used by web and desktop.
No task API, permissions, or mutation changes.

## Acceptance criteria

- [x] A 503 when switching from Assigned to me to All in workspace shows an error and a retry.
- [x] Changing the view, status, due filter, or workspace does not show rows from a different query.
- [x] A matching list can remain visible during refresh, and refresh failures still show an error and a retry.

## Design notes

Keep the last successful list only for the query that produced it. Use the shared destructive alert
with a Try again action, and reserve the normal empty state for results without a fetch error.

## Verification

- `pnpm --filter @oat/feature-ui test src/tasks.test.tsx`
- With the local stack running:
  `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web exec playwright test tasks-fetch-error`
- `pnpm run ci --fast` and the factory’s local gates before merge.

## Evidence

On the baseline, Playwright observed HTTP 200 for Assigned to me and HTTP 503 for All in workspace.
The failed filter falsely rendered “No action items yet” without an alert or retry. The focused
Vitest suite reproduced the hidden refresh error and stale rows (5 failed, 16 passed).

After the fix, the focused Vitest suite passed all 21 tests. Chromium displayed the alert for the
503, then Try again got HTTP 200 and restored the genuine empty state (2 passed, including sign-in).
Before, after, and recovery screenshots were captured from the running web app for the PR.

Native desktop runtime is not verified by the Chromium and shared-component tests.
