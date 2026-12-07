# Load finished Desktop transcripts only when requested

status: verify

## Goal and scope

Batch 14 scout finding 6: skip the full stored transcript read when opening a finished Desktop
meeting with the Transcript panel closed. Opening the panel or a transcript link loads the lines;
reopening an unchanged transcript reuses the read. Active meetings still load the stored history and
stream new lines. The closed toggle does not announce a count for finished meetings.

## Verification

Run `pnpm --filter @oat/desktop test src/renderer/src/meetings/meeting-view.test.tsx` for the
closed/open/reopen, refresh, live start, and citation tests. Run `pnpm run ci --fast` for the local gate.

For the renderer comparison, build Desktop and serve `apps/desktop/out/renderer`. In fresh Chromium
contexts with the same fixture preload bridge, open a finished hour-long meeting with 2,400 segments.
Count `meeting:transcript` calls and UTF-8 bytes of the fixture's JSON response (`{segments}`), not Electron
wire bytes. Check the first open and reopen, a live segment push, and a deep link to a specific line.

## Evidence

| Finished meeting phase | Before calls | After calls | Before JSON bytes | After JSON bytes |
| --- | ---: | ---: | ---: | ---: |
| Panel closed | 1 | 0 | 459,370 | 0 |
| After first open (cumulative) | 1 | 1 | 459,370 | 459,370 |
| After reopening (cumulative) | 1 | 1 | 459,370 | 459,370 |

Both Chromium builds showed all 2,400 lines on open and reopen. The active meeting loaded one stored
line while closed and displayed a pushed line after opening. A deep link opened the pane and focused
line `segment-1200` in the viewport. No renderer page errors were reported. Native Electron IPC,
SQLite timing, packaged macOS, and real audio capture were not tested.
