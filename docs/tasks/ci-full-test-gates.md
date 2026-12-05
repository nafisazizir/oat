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
jobs each start the test Compose stack. Desktop E2E, acceptance and Swift remain local macOS checks.

## Acceptance criteria

- [ ] One PR CI run shows all fast checks, Integration and both Web E2E shards passing.

## Verification

- `CI=true OAT_TEST_TIMEOUT_SCALE=3 pnpm run ci --fast`
- `CI=true DATABASE_URL=postgres://oat:oat@localhost:54329/oat OAT_TEST_TIMEOUT_SCALE=3 pnpm run ci --only stack,migrate,test:int`
- `CI=true DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_WORKERS=2 E2E_TIMEOUT_SCALE=3 pnpm --filter @oat/web run e2e --shard=1/2` (repeat with `--shard=2/2`)

## Evidence

- The pinned actionlint image reported `actionlint: .github/workflows/ci.yml ok`.
- Compose reported all five services healthy. The migration check reported
  `migrate: 16/16 migrations applied, re-run no-op`.
- The first browser shard exposed a pre-existing `label-content-name-mismatch` axe finding on the
  meeting time picker in both themes. The trigger's accessible name is "Calendar event", but its
  visible text is the meeting time. The CI change leaves the axe checks intact.
