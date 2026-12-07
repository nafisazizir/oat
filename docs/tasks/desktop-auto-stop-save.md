# Desktop Auto-stop settings save failure

status: review
branch: devin/1796615769-autostop-save-error

## Goal

Recording settings must not show an Auto-stop change as saved if the desktop app could not write it.

## Context and scope

Fourteenth scout finding 2, a follow-up to [Auto-stop](7.5-auto-stop-enhance.md). This changes desktop
settings persistence, not the recording rules, settings format, or behavior of a successful save.

## Acceptance criteria

- [x] An unwritable settings path leaves main's settings and any pending Auto-stop unchanged.
- [x] Recording settings restores the previous switch state and shows an error on save failure.
- [x] A writable path saves normally and a fresh service reads the new value.

## Verification

`pnpm --filter @oat/desktop test auto-stop-service.test.ts recording-settings.test.tsx`

## Evidence

Using a regular file in place of the settings parent directory produces `ENOTDIR`. Before the
fix, the real service returned success; the built renderer showed the switch off without an
alert, but a fresh service loaded it on. The new service test failed because nothing threw, and
the renderer regression failed because there was no alert.

The service now writes before applying or dispatching the settings and returns a typed IPC error
if the write fails. The desktop suite passed all 676 tests. In Linux Chromium, the built
Recording settings panel used the real IPC handler wrapper and real file I/O via a substituted
Electron transport: failure showed “Couldn’t save the setting.” and restored the switch to on;
the writable control stayed off and a fresh service read it off. Desktop lint and build passed.
Native Electron/preload transport, packaged macOS, and native recording were not exercised.
