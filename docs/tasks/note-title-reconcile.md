# Show the saved note title

status: review
branch: devin/1796620365-title-trim-reconcile

## Reproduction

Paste a tab and several spaces between two words in a web note title, then leave the title field
and wait for **Saved**. The PATCH response has a single space, but before the fix the field kept
the pasted whitespace until reload.

## Acceptance criteria

- [x] The open note displays the server's saved title without a reload, once the title field loses focus.
- [x] The title and selection stay untouched while the field is focused, including on body-only saves.
- [x] An acknowledgement cannot replace a newer title edit, even if the newer edit returns to the same text.

## Verification

```sh
pnpm --filter @oat/workspace-ui test src/document-surfaces.test.tsx
```

Run `pnpm run ci --fast` for the fast gate.

## Design notes

The server still owns normalization. Autosave acknowledges a changed server title only for a
title save with no newer title queued. The editor defers writing the acknowledged title while
the field is focused and discards it if the title changes again before blur.

## Evidence

On the base commit, both regression cases received `Pilot kickoff\t    Action items` instead of
`Pilot kickoff Action items`. The first checks focus and selection; the second holds requests
open while a newer title edit is queued.

In local Chromium, the same note and tab-plus-spaces paste produced a 200 PATCH and **Saved** in
both themes. The stored title had one space both before and after the fix; only the fixed editor
showed that title after leaving the field without a reload. The PR carries matching screenshots.

Not tested: native Electron or non-Chromium browsers.
