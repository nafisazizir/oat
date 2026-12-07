# Remove the unused desktop meeting list

status: verify

## Goal and scope

Batch 12 scout finding 10: remove the desktop list with no runtime callers, its standalone test suite,
and its exclusive helpers. The shared sidebar tree, Home meeting rows, and New note action stay in place.

## Acceptance and verification

- [x] Repo-wide tracked-source search finds no callers of the old list.
- [x] Compare the real desktop renderer before and after in Chromium with fixture preload responses:
      verify Private and Shared sidebar rows, Home meeting rows, note selection, and New note.

Run `pnpm run ci --fast` for typecheck, lint, and unit tests.

To open the desktop app with the local dev stack already running: `pnpm --filter @oat/desktop dev`.

## Evidence

`git grep` found one JSX caller before removal, in the component's deleted test. The live
`DesktopSidebar` imported only `NewMeetingButton`, which was moved unchanged.

The Vite desktop renderer ran in Linux Chromium at 1280×800 using a fixture preload bridge.
Both runs rendered one Private and one Shared sidebar meeting and both meetings on Home. Clicking
a sidebar row and a Home row requested the correct note; clicking New note and pressing Ctrl+N
both dispatched the recording-start bridge call. The Home screenshots were byte-identical.
Native Electron IPC, live recording/sync, and macOS desktop E2E were not exercised by this run.
