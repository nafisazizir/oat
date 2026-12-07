# history-preview-restore — Require a preview before restoring a note

status: review
branch: devin/1796603431-history-preview-restore

## Goal

When a Note history preview fails, let editors retry the selected preview without letting them
replace the current note with content they haven't seen.

## Context

Eleventh scout finding 4. Note history stays in More (D-43); the confirmation and snapshot
safeguards before a replacement (D-20) remain in place.

## Scope

Change the shared Note history dialog. Leave the history list, version details API, and restore
service unchanged.

## Acceptance criteria

- [x] A failed preview offers Retry and does not allow Restore.
- [x] Retry reloads the selected preview without leaving History; Restore stays disabled while
  loading and is available for a non-current entry when its preview is visible.
- [x] Restoring after recovery still warns about edited notes and saves the replaced body.

## Verification

With the local compose stack running:

```sh
DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e enhance-versions.spec.ts
```

Run the [factory gates](../../.agent/FACTORY.md#3-global-gates-every-task).

## Baseline evidence

In Chromium, enhanced a meeting note, edited and saved it, then returned HTTP 503 from only
the selected version's preview GET. The dialog showed “Couldn’t load this version,” but the
regression assertion failed with `Expected: disabled; Received: enabled`. Restore opened
“Replace your edited note?”; confirming sent the real Restore POST (200). Reloading showed
the version output, and a “Saved before restoring” entry appeared in History.

The detail request's failure rendered the preview error but was not part of the footer's
disabled condition. Restore uses a different endpoint and does not need that GET to succeed.

## Verification evidence

The Chromium regression test passed after the fix. It holds the retry in flight to verify
Restore stays disabled, releases the GET to render the selected preview, then verifies that
Restore saves the replaced text in a snapshot. Light and dark before/after screenshots and
a recovery screenshot were visually checked. Native macOS/Electron was not run.
