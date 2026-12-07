# Remove stale Desktop playback tests and docs

status: review

## Goal and scope

Fifteenth scout finding 5: #47 removed the Desktop player (`PlaybackBar` and its `<audio>` element) on
purpose, but tests and docs still described it. Remove the test-only renderer hook
(`audio-player.tsx`) and its test, the Desktop `playback.spec.ts` and the acceptance journey's playback
step, and correct the comments and `docs/DEV.md`. The shared player helpers' unit tests move to
`@oat/meeting-ui`, which owns them (the web player uses them). The main-process `playback:open` /
`oat-audio://` path, the shared Web player and the Desktop UI stay unchanged; no player comes back.

## Acceptance and verification

- [x] Tracked-source search finds no product caller of `useMeetingPlayback`, and no remaining Desktop
      test that expects `playback` or `playback-audio` to render.
- [x] `@oat/meeting-ui` and `@oat/desktop` unit tests pass; the moved helper tests run in `@oat/meeting-ui`.
- [x] Typecheck and lint pass for `@oat/desktop`, `@oat/meeting-ui` and `@oat/acceptance`.

## Evidence

Before: `useMeetingPlayback` was imported only by `audio-player.test.tsx`; the built renderer showed a
recorded transcript with zero `playback` nodes, zero `<audio>` elements and zero `playback:open` calls
(scout batch 15). `playback.spec.ts` and the acceptance journey waited for `playback` `data-state`, which
no longer renders (see the macOS run in `unified-workspaces.md`, failure 7).
After: `@oat/meeting-ui` 55/55 tests (7 files, including the moved helper tests); `@oat/desktop` 667/668
(80/81 files), the one failure being `storage-settings.test.tsx`, unrelated and flaky (the same file passed
then failed in two isolated reruns); typecheck and lint pass for all three packages.
Not run: macOS Desktop Electron e2e and the acceptance journey (they skip on Linux).
