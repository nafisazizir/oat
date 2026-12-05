# tasks-toolbar-mobile — Fit the My Tasks toolbar on phones

status: review
branch: devin/1796435492-tasks-toolbar-mobile

## Goal

Keep all task views and filters visible on narrow phones without changing the desktop toolbar.

## Scope

The shared My Tasks toolbar and web overflow regression test. No changes to task data or filtering.

## Acceptance criteria

- [x] At 320px and 390px, all toolbar controls fit in their content column and the page does not scroll horizontally.
- [x] At 1440px, the toolbar looks the same as before the fix.

## Verification

With the local stack running:
`DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e tasks.spec.ts -g 'toolbar fits'`.
Set `E2E_TASKS_TOOLBAR_SCREENSHOT_PREFIX` to capture 320px, 390px, and 1440px screenshots.
Run `pnpm run ci` for the full local gate.

## Design notes

Below `sm`, give views and filters separate full-width rows. Shorten the visible view labels but
keep their full accessible names. Give the due-date filter more width than the status filter.

## Evidence

Before the fix, Chromium measured document scroll width at 394px for both phone sizes. At 320px
the toolbar needed 370px in a 272px column; at 390px it needed 370px in a 342px column. The
outer `flex-wrap` put filters on their own row but could not shrink the nowrap tab strip.

After the fix, the same Chromium test passed at both phone widths with three indexed tasks on the
page. Before/after screenshots show both filter controls and all three tabs on phones. The 1440px
screenshots have zero differing pixels. Native Electron was not visually verified.
