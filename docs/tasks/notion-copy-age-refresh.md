# Refresh the Notion copy age after saving a note

status: review
branch: devin/1796615737-notion-copy-age-refresh

## Reproduction

Send a note to Notion, close **More actions**, edit the note, and wait for **Saved**. Reopen
**More actions** without leaving the note. The link still says **In Notion** even though the
status API says the copy is older. Reloading the note corrects the label.

## Acceptance criteria

- [x] Reopening More actions after a successful in-place save says **Notion copy is older**.
- [x] Updating the Notion copy makes it current again if the pushed version includes the latest save.
- [x] The copy age uses acknowledged versions rather than draft edits.

## Verification

```sh
docker compose up -d --build --wait postgres redis mailpit oauth && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e notion.spec.ts --workers=1
```

Run `pnpm run ci --fast` for the fast gate.

## Design notes

The menu loads Notion status on mount and used to keep that snapshot after autosave. The server
already compares the saved document version with the pushed version. The menu now also compares
the latest acknowledged version announced for this note with the pushed version, without an extra
status request or any change to the pre-export save check.

## Evidence

In local Chromium with mock Notion, both runs saved version 2 (HTTP 200) while the exported copy
was at version 1, and the status API returned `changedSince: true`. Before the fix, the browser
regression expected `Notion copy is older` but got `In Notion · Dec 7`; reloading corrected it.
With the fix, the same open note shows `Notion copy is older` as soon as the save completes.

Not tested: live Notion, native Electron, non-Chromium browsers, or a failed network save in the
real browser.
