# Skip desktop sidebar reloads after idle sync

status: in-review

milestone: M9 · branch: devin/1796450235-idle-sync-sidebar-reload

## Goal

Keep the desktop sidebar current without re-downloading the workspace list, folders, notes and Trash
on every successful idle pull.

## Context and scope

- Seventh scout batch, finding 9. The desktop's 60-second backstop runs even with no changes (D-19).
- Keep the sync status timestamp, explicit refresh, retry and online behavior. Don't change web navigation
  or stop checking for new join choices that are outside the user's sync scope.

## Acceptance criteria

- A successful pull with the same cursor and memberships checks join choices but does not reload the
  workspace datasets, unless retrying a failed load. Trash pages are loaded separately on demand.
- A remote note change and a folder-only change refresh the visible sidebar without restarting the app.
- Measure decoded responses from two idle backstops before and after, using the same seeded workload.

## Design notes

The sync engine publishes a pull revision independent of the last successful sync time. A cursor move
catches logged folder writes even though folders are not applied locally; workspace ID changes catch
membership removals even when the cursor doesn't move. Join choices are checked independently, since
the invitation may come from a workspace whose change log this user does not pull.

## Verification

`pnpm run ci --fast` plus a Playwright run of the built Linux Electron renderer against the local web
E2E server. Native macOS is not covered by the Linux run.

Try the renderer regression: `pnpm --filter @oat/desktop exec vitest run src/renderer/src/workspace/home-data.test.tsx`.

## Evidence

Signed into built Electron against the local Next.js E2E server and throwaway Postgres. Seeded 400 live
notes, 100 trashed notes and 40 folders, waited for the sidebar and cursor to settle, then observed two
natural 60-second backstops. Counted decoded response body bytes for the sidebar endpoints at the Electron
main-process fetch boundary, separately from the sync pull.

| Samples | Pull changes | Before sidebar GETs / bytes | After sidebar GETs / bytes |
| --- | ---: | ---: | ---: |
| Idle backstop 1 | 0 | 5 / 210,194 | 1 / 30 |
| Idle backstop 2 | 0 | 5 / 210,194 | 1 / 30 |

Both after samples made only the joinable GET besides the pull. After the change, a note insertion appeared
in the visible sidebar in 4,147 ms. A folder-only rename appeared in 2,939 ms, with an advanced cursor but zero
returned rows. Neither case waited for the backstop.

These measurements predate the merge of desktop Trash pagination, which independently removed the eager
Trash list request from the sidebar loader.
