# desktop-meeting-save-recovery — Keep Desktop meeting edits after a local save failure

status: review
branch: devin/1796620375-desktop-meeting-title-draft

## Goal

Keep unsaved meeting edits when leaving through ordinary Desktop navigation and retry them on reopening.

## Context

Scout batch 15 finding 1: hold a SQLite write lock, rename a meeting, wait for the failed-save indicator,
click Oat to go Home, release the lock, and reopen via the sidebar. The old title reappeared. An unlocked
edit saved, ruling out a broken rename handler. Home committed without a save guard; editor teardown ran
a last flush and stopped retries. A rejected patch was retained only in that discarded editor's autosave.

## Scope

In: same signed-in Desktop renderer session, ordinary route changes, and the existing title/body patch.
Out: persistence across quit, renderer restart, or sign-out; regular workspace pages; new conflict rules.

## Acceptance criteria

- [x] A failed local write does not block going Home or discard the edit.
- [x] Reopening shows the draft and saves it without retyping after SQLite unlocks.
- [x] An unlocked rename still saves normally.

## Design notes

Keep the dirty autosave in the signed-in shell while its editor is absent, keyed by workspace and meeting
document. Reopening reuses it, including its original base and any final write still in flight. No
offscreen retries run after that final attempt. Acknowledged edits retire the entry. Existing workspace
switch guards and [D-19](../DECISIONS.md) conflicted copies still apply.

## Verification

`pnpm --filter @oat/desktop test meeting-view.test.tsx -t 'recovers the title'`

Run the [factory fast gates](../../.agent/FACTORY.md#3-global-gates-every-task).

## Evidence

Before: the test reached reopen after two locked title writes, but got “Unlocked control” instead of
“Keep this title”. After: the draft appears on reopen and the test reads the edited title back from SQLite.
The production renderer in Linux Chromium, with a fixture preload invoking real `MeetingNotes.save` against
disposable SQLite, recorded two `ERR_SQLITE_ERROR: database is locked` title writes, then reopened with and
stored “Launch planning — revised handoff” without retyping. “Launch planning — unlocked control” also saved.
Native macOS Electron/IPC, restart/sign-out recovery, and live multi-device sync were not exercised.
