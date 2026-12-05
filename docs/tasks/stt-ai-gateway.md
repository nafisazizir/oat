# Route speech-to-text through AI Gateway

status: verify
milestone: recording · deps: 2.2, 2.5, 2.7 · branch: devin/1796434555-stt-ai-gateway

## Goal

Use AI Gateway for transcription in the browser and macOS desktop app and for desktop archive backfill.
Keep recording-clock timestamps, partials, finals, and reconnect/replay.

## Context

[D-44](../DECISIONS.md#d-44--2026-12-05--accepted--human) covers model selection and credentials.
Apple Developer Program enrollment and signing are outside this change.

## Acceptance and verification

- Live STT uses Scribe v2 Realtime and a fresh scoped grant per socket.
- Archive backfill uses Scribe v2 through the authenticated web API.
- The mock and shared contract cover live timing, reconnect, and backfill.
- Run `pnpm run ci --fast` and the relevant STT, web, and desktop integrations.
- Live Gateway requires a provisioned API key; batch can use OIDC. Desktop UI E2E requires macOS.

## Evidence

- Mocked Gateway: shared STT suites passed (30 unit, 9 integration); mock unit suite passed (111).
- Web token and transcription routes passed (7 integration tests). Chromium recording passed
  (3 tests including setup), exercising live mic transcription and persisted transcript playback.
- Desktop archive recovery passed (1 integration test); the focused desktop unit suites passed
  (39 tests with the CI timeout multiplier, `OAT_TEST_TIMEOUT_SCALE=3`).
- `OAT_TEST_TIMEOUT_SCALE=3 pnpm run ci --fast` passed format, actionlint, typecheck, lint and
  all 24 unit-test tasks.
- The full integration gate passed (23 tasks). The full CI run was not green: Docker Hub
  rate-limited actionlint, and an editor property test exceeded its 5-second budget. The
  actionlint check passed after the image was pulled from the mirror.
- Native Electron E2E and visual verification were not run.
- PR #63 review regressions: replay-loss warning survives reconnect (13 browser recorder unit tests);
  consecutive untimed finals retain distinct seek positions without hiding later timed finals
  (31 STT unit and 9 integration tests).
  The existing API limiter now permits 30 live grants and 20 batch requests per minute per account
  (15 token unit and 8 route integration tests).

## Real staging smoke test

On `oat-staging`, using the 6-second `fixtures/audio/standup-short.wav` clip:

- Batch `elevenlabs/scribe-v2` with Vercel OIDC succeeded in 10,448 ms:
  “Morning, everyone. Let's keep this quick. I'll go first. Yesterday, I finished the”.
- Realtime `elevenlabs/scribe-v2-realtime` with OIDC alone returned 403:
  “Client secrets can only be minted with a Gateway API key”.
- Realtime with the scoped staging key passed through `GatewaySttProvider`: 252 ms grant,
  1,715 ms to first partial, and 5,157 ms to first final; 6 partials, 1 final with 14 word
  timestamps, and 0 errors.
- Staging project and key have a $5/day Gateway budget with alerts at 50%, 75%, and 100%.
