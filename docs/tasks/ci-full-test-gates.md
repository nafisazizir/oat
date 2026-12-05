# ci-full-test-gates — Run integration and web E2E in GitHub Actions

status: in-progress
branch: devin/1796433781-ci-full-test-gates

## Goal

Catch database and browser regressions before merging launch work.

## Context

The launch audit flagged fast-only hosted CI. [D-42](../DECISIONS.md#d-42--2026-11-24--accepted--human)
documents why the previous web job timed out.

## Scope

Keep the parallel fast jobs. Add a migration/integration job and two web Playwright shards. The new
jobs each start the test Compose stack. Fix the meeting time picker's accessible name exposed by the
web gate. Desktop E2E, acceptance and Swift remain local macOS checks.

## Acceptance criteria

- [ ] One PR CI run shows all fast checks, Integration and both Web E2E shards passing.

## Verification

- `CI=true OAT_TEST_TIMEOUT_SCALE=3 pnpm run ci --fast`
- `CI=true DATABASE_URL=postgres://oat:oat@localhost:54329/oat OAT_TEST_TIMEOUT_SCALE=3 pnpm run ci --only stack,migrate,test:int`
- `CI=true DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_WORKERS=2 E2E_TIMEOUT_SCALE=3 pnpm --filter @oat/web run e2e --shard=1/2` (repeat with `--shard=2/2`)

## Evidence

- The pinned actionlint image reported `actionlint: .github/workflows/ci.yml ok`.
- The first fast run passed format, actionlint, typecheck and lint, but `@oat/audio#test` failed
  (archive recovery, file source and Opus archive tests).
- Compose reported all five services healthy. The migration check reported
  `migrate: 16/16 migrations applied, re-run no-op`.
- The first integration run finished with 22 of 23 tasks successful. The desktop transcript backfill
  integration at `apps/desktop/src/main/transcript-backfill.int.test.ts:149` reported
  `expected 'recording' to be 'idle'` after waiting for mock STT recovery.
- The first browser shard exposed a pre-existing `label-content-name-mismatch` axe finding on the
  meeting time picker in both themes. The trigger's accessible name now starts with the same
  formatted time it displays, followed by "Calendar event". The axe checks are unchanged.
- The focused Chromium run of `a11y.spec.ts`, `calendar.spec.ts`, and `meeting.spec.ts` reported
  `10 passed (4.8m)`, including the axe checks in both themes. Meeting UI unit tests reported
  `45 passed (45)`.
- PR #55's second Web E2E shard found stale meeting visibility assertions in both themes.
  The spec now checks the meeting's Private indicator and the exact audience in the Share dialog;
  the sidebar and teammate access checks are unchanged.
