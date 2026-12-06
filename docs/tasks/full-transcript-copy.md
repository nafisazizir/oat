# Eighth scout finding 2 — Copy the full transcript

Status: ready for review

## Goal

Copy the whole transcript even when the web reader shows only the first or a deep-linked window.
Keep loading on demand, transcript navigation, and copy feedback.

## Verification

`pnpm dev:up && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e meeting.spec.ts -g 'copy complete transcript'`

The Chromium regression uses a real local web server, PostgreSQL, and the browser clipboard.
It checks the copied line count and first and last lines without expanding the visible window,
and confirms a failed page request preserves the clipboard and shows the copy error.

## Root cause and fix

The web meeting API deliberately limits the initial or deep-linked transcript window to 5,000
finalized lines. The shared copy button previously wrote only the items supplied for that window,
so it confirmed a successful clipboard write even when earlier or later lines were missing.
For incomplete windows, Copy now reads from the head through the last page using the existing
authorized meeting API, without changing the visible window. Complete windows and desktop
continue to copy locally.

## Evidence

Local Chromium and PostgreSQL, reading back the real browser clipboard:

| Opened at | Before | After |
| --- | --- | --- |
| Start (5,001 segments) | 5,000 lines, first `0:00 · Me: Line 1`, last `1:23:19 · Me: Line 5000` | 5,001 lines, first `0:00 · Me: Line 1`, last `1:23:20 · Me: Line 5001` |
| Centered link (5,002 segments) | 5,000 lines, first `0:01 · Me: Line 2`, last `1:23:20 · Me: Line 5001` | 5,002 lines, first `0:00 · Me: Line 1`, last `1:23:21 · Me: Line 5002` |

The two clipboard regressions failed before the fix and passed after it. The HTTP 503
regression also passed: the clipboard retained its previous contents and no success appeared.
Native desktop and non-Chromium browsers were not exercised.
