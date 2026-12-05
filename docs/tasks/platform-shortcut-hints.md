# Browser shortcut hints match the user's platform

status: verify · deps: none

## Goal

Advertise Ctrl shortcuts in Windows/Linux browsers and Command shortcuts on macOS without
changing which keystrokes work.

## Context and scope

The web shell binds Settings and the command palette through `useAppShortcut`, which already
accepts both Ctrl and Command. The sidebar, palette, assistant tooltip and editor displayed
independently hard-coded macOS labels. Keep the existing controls and switch their shortcut text
on the client; render no platform-dependent text until hydration.

## Acceptance criteria

- Linux and Windows show Ctrl+K and Ctrl+, in the sidebar; Mac shows ⌘K and ⌘,.
- The palette's sidebar toggle, the assistant's close tooltip, and editor tooltips use the same
  platform convention.
- Search and Settings still open via keyboard in the real web app without hydration errors.

## Verification

- `pnpm --filter @oat/workspace-ui exec vitest run src/workspace-ui.test.tsx -t 'shows the browser shortcut labels'`
- `pnpm dev:up && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e calm-shell.spec.ts -g 'sidebar labels'`
- `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm run ci`

## Evidence

The regression reproduced the original ⌘K and ⌘, on both simulated Linux and Windows while
passing on simulated Mac (2 failed, 1 passed). It passed on all three platforms after the fix.
Signed-in Linux Chromium runs captured the original and updated Search and Settings labels in
the same sidebar state. The after run opened the command palette with Ctrl+K and Settings with
Ctrl+, without console errors. Native Windows and macOS browsers were not run.

A labelled comparison also captures the signed-in app on main and the branch with a Windows
user agent and `navigator.platform=Win32`, and on the branch with `MacIntel`. Chromium runs
on Linux in all three panels.

The full local gate at `c3e720a` reported 87 passed, 10 failed, 16 skipped and 2 not run in
web E2E; editor E2E reported 16 passed and 2 skipped, and all 29 desktop cases skipped on Linux.
On clean main at `778a588`, the note/calendar axe check and sidebar visibility badge check
failed in both themes, as did the smoke check for an empty page tree and the recording test's
60-second budget (at a different assertion). Enhance versions, conflict resolution, task
assignment and template creation passed on main and on focused branch reruns. The original
local-install typecheck error cleared after a frozen dependency install.
