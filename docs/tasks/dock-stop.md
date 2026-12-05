# Stop in the note dock while the transcript is closed

status: done

branch: `devin/1796436952-dock-stop`

## Problem

During a recording with the transcript closed, the note dock showed only the transcript waveform and
Pause or Resume. Stop was rendered only in the transcript footer, so neither the page nor its
accessibility tree had a Stop control until the user opened the transcript.

## Change

- Web: `RecordingControls` takes `transcriptOpen`; while it is false, the grouped live controls append
  `RecordingStopButton` at the dock's large size.
- Stop uses a filled square in the Live red (`text-red-700`, the Live dot's token) on web and desktop, in
  the dock and the footer, so it reads as Stop at a glance in light and dark mode.
- Desktop: `RecordingBar` shows Stop in the group whenever a capture is active and no transcript
  footer is mounted, and portals it to the footer when the transcript is open.
- The open transcript keeps the existing footer layout: waveform and Pause or Resume on the left, Stop
  on the right. The capture group keeps its left edge, top and height when the panel opens.

## Acceptance criteria

- [x] Web: an active recording with the transcript closed shows Stop in the dock group.
- [x] Web: opening the transcript removes Stop from the group and shows it in the footer, where it stops
  the recording.
- [x] Desktop: a starting or active recording with the transcript closed shows Stop in the dock group;
  with the transcript open, Stop is in the footer and calls `recording:stop`.

## Evidence

- `pnpm --filter @oat/web exec playwright test recording.spec.ts --project=chromium --workers=1`:
  `3 passed (1.2m)`.
- `pnpm --filter @oat/desktop exec vitest run src/renderer/src/meetings src/renderer/src/recording`:
  `72 passed`.
- `pnpm run ci --fast`: `ci: ok` (format, actionlint, typecheck, lint, test).
- Desktop Playwright E2E is macOS-only (`test.skip` off darwin); it was not run on this Linux VM.
