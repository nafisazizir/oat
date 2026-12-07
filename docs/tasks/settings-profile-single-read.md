# settings-profile-single-read — Load Settings Profile once

status: review
branch: devin/1796599585-settings-profile-single-read

## Goal

Complete one Profile GET, not two, when opening Settings Profile directly in a production build.

## Context

Ninth scout finding 11 (also eighth scout finding 9). This follows the About me Profile feature
(4.6) and [Settings load failure copy](settings-load-error.md).

## Scope

Change which Profile reads are prefetched. Leave other Settings resources, the Profile API,
cache freshness, validation, and UI copy unchanged.

## Acceptance criteria

- [x] A cold production navigation to `/settings/profile` completes one `GET /api/profile`.
- [x] Invalid vocabulary blocks saving; correcting it allows saving and persists across reloads.
- [x] A failed Profile GET shows the generic Settings error and Try again loads the form.

## Verification

- Run `pnpm --filter @oat/settings-ui test` and the [factory gates](../../.agent/FACTORY.md#3-global-gates-every-task).
- With the local compose stack running, run
  `DATABASE_URL=postgres://oat:oat@localhost:54329/oat OAT_E2E_PROD=1 OAT_NEXT_DIST_DIR=.next-e2e-prod pnpm --filter @oat/web exec playwright test settings-profile settings-load-error`.

## Evidence

The Settings cache stores resolved values, not pending reads. On the baseline, the shell's
Profile prefetch and the active panel's first read both ran before the cache was populated.
Chromium's initiator stacks identified both call sites; the shared Settings regression test
failed with two reads before the fix. The active page now owns the read while Profile remains
eligible for prefetch from other Settings pages.

Measured against `next build` / `next start` through `OAT_E2E_PROD=1`, with local Postgres and
headless Chromium. Each trial directly opened `/settings/profile` in a fresh authenticated
browser context with HTTP caching disabled. One server warm-up was excluded from each build.
CDP counted successful Profile GETs with `Network.loadingFinished` through one second after
the form was visible, and summed request-to-finish durations (including overlap). Form timing
is navigation start to the form's DOM insertion, recorded by a mutation observer.

| Metric (six trials per build) | Before | After |
| --- | ---: | ---: |
| Completed Profile GETs (every trial) | 2 | 1 |
| Median summed Profile GET duration | 105.7 ms | 58.8 ms |
| Median time to Profile form insertion | 555.6 ms | 547.9 ms |

Production Chromium rejected 101 terms and a 61-character term, saved corrected terms with a
200 PUT, and showed them after reload. A simulated 503 still showed the generic alert, and
Try again loaded the Profile form after removing the interception. Not measured on a deployed
server, in native Electron, or in browsers other than Chromium.
