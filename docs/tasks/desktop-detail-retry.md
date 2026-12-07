# desktop-detail-retry — Retry a failed Desktop page load

status: review
branch: devin/1796610261-desktop-detail-retry

## Goal

Let Desktop users retry a temporarily unavailable page in place rather than navigating away and reopening it.

## Context

Batch 12 scout finding 7 reproduced a detail GET returning 503 while the workspace sidebar remained healthy.
The detail route showed “Page unavailable” without an action. Shell retry from #114 does not rerun an online
page-detail request.

## Scope

In: the Desktop regular page detail error state. Out: meeting and folder routes, authorization, and shell sync.

## Acceptance criteria

- [x] A page detail 5xx shows Retry in the existing error panel. Clicking it loads the same page without navigating.
- [x] A 403 or 404 still shows the unavailable state without Retry.
- [x] A connection failure keeps the existing offline recovery action and reloads the detail when the shell is back online.

## Verification

`pnpm --filter @oat/desktop test desktop-routes-view.test.tsx`

Run the [factory fast gates](../../.agent/FACTORY.md#3-global-gates-every-task).

## Design notes

Keep the existing error panel and use the outlined action style from Desktop Home and the offline state.
An in-flight retry uses the same detail loading state as the first attempt. Connection failures still use
the existing offline panel and its Try again action.

## Evidence

Against the unmodified route, the new 503 regression failed because it could not find the Retry button.
In Linux Chromium, the real renderer with a fixture preload bridge showed no Retry after the first
detail GET returned 503 on the baseline. With the fix, clicking Retry in light and dark issued one GET
for the same page, got 200, and opened the seeded Lakeside pilot handoff without navigating.
Native Electron IPC, macOS window behavior and a live backend outage were not exercised.
