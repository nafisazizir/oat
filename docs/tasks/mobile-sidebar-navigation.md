# Dismiss the mobile sidebar after navigation

status: review

## Reproduction

On mobile web, open the sidebar from Home and tap a note in Private. The URL and title update,
but the drawer stays open and its backdrop obscures the note until the drawer is dismissed.

## Acceptance criteria

- After opening a different note from the mobile drawer, the URL and title match the note, the
  drawer closes, and the note can be tapped.
- Navigating to New chat from Home also closes the drawer. Opening a section action menu does not.
- Desktop keeps its existing sidebar layout and state.

## Verification

`DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e sidebar-section-actions`

Compare a touch Chromium viewport at 390×844 directly after tapping the same note before and
after, in light and dark. Compare the desktop web layout at 1280×800.

## Evidence

On the baseline, the regression reached the note URL and title but failed with
`Expected: hidden / Received: visible` for the Sidebar dialog. The web shell now closes the
mobile sheet when the committed route changes, so a cancelled save guard cannot dismiss it.
Light and dark Chromium comparisons show the note exposed after a tap. The 1280×800 desktop
before and after captures have zero differing pixels.
