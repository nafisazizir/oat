# Recover a web recording after losing its tab

status: review

branch: `devin/1796451982-stale-live-recording`

## Problem

After a recording tab is force-closed, the browser releases its Web Lock, but the meeting still
has a start and no end. The header and the recording start guard both interpret those times as
Live for up to six hours. Reopening the note and choosing Mic only incorrectly reports that
another device is recording it.

## Change

The browser remembers the start time it synced to the server, scoped to the user and meeting.
If the note opens with that exact take and the Web Lock is gone, the header stops showing Live.
Starting again requires acquiring that lock. It reuses the meeting and the existing recording
offset; an open take from another browser profile or device still uses the original remote guard.
Stop and orderly teardown clear the local marker.

## Verification

- Chromium with a fake mic, mocked STT and real local Postgres: start recording, confirm the
  meeting is open on the server and that a separate browser context is blocked, then force-close
  the recording tab without beforeunload. Reopen in the original context, verify the lock is gone
  and Live is hidden, record again, then stop and check the same meeting has a saved end time.
- Before the change, the confirmation of a free lock succeeded, but Live was still visible and
  starting again showed “This note is being recorded on another device”.
- After the change, the recording and recording-recovery Chromium specs reported `6 passed`.
  The in-progress and finished meeting header specs reported `3 passed`, including setup.
  Format, actionlint, typecheck, lint, unit tests, migrations and integration tests passed.
- Try it: `pnpm dev:up && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e recording.spec.ts -g force-closed`
- Recovery requires the original browser profile and its site storage. An abandoned take started
  by an older build or in a different profile keeps the existing remote fallback. Native desktop,
  real microphones and real STT providers are outside this check.
