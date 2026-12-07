# Assistant proposal refresh after approval

status: review
branch: devin/1796606274-assistant-applied-after-read-fail

## Goal

A saved Assistant edit must stop offering Approve and Reject even if reloading its message fails.

## Scope

Shared Assistant proposal rendering and targeted message refresh. The server's approval, ownership,
and version checks in [D-27](../DECISIONS.md#d-27--2026-11-14--accepted--agent) stay unchanged.

## Acceptance criteria

- [x] After an approval returns Applied and the message read fails, the card remains Applied with no decision buttons.
- [x] Retrying the message refresh reads updated sources without repeating the decision.

## Verification

- `pnpm --filter @oat/feature-ui test`
- `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web exec playwright test assistant.spec.ts -g 'a saved approval stays applied'` (with `pnpm dev:up`)
- Global gates in [Factory §3](../../.agent/FACTORY.md#3-global-gates-every-task).

## Design notes

The decision response closes the suggestion immediately. The targeted message read still reconciles
the saved message and its sources. On failure, the card quietly says “The latest details for this
edit couldn’t be loaded.” and offers Retry, matching Home Calendar’s small secondary retry button.
Retry never resends the decision.

## Evidence

Before the fix, both the component regression and Chromium reported `expected applied, received pending`
after a successful decision and failed message read. With the fix, all 226 feature UI tests passed.
Chromium verified the real 200 approval, the persisted edit at the next document version, a single 503
message refresh, and a 200 after Retry without reopening the proposal. Light and dark before/after
screenshots were captured from those runs. `pnpm run ci --fast` passed; native Electron, live model providers,
and the full integration and web E2E suites were not run locally.
