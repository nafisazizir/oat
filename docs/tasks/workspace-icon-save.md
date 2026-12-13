# Preserve a workspace rename when saving only its icon

status: review
branch: devin/1796615745-workspace-icon-save

## Goal

An owner or admin saving only the workspace icon must not overwrite a rename already saved in another
tab. This is batch 14 finding 1, a follow-up to [Workspace settings](5.1-workspaces-members.md).

## Scope

The shared General form and workspace update operation. Same-field concurrent edits remain
last-write-wins.

## Acceptance criteria

- [x] In Workspace settings → General, open two tabs. Rename the workspace in the first and save.
  Change only the icon in the stale tab and save. A fresh read returns the new name and icon.
- [x] The stale tab shows the name from the latest saved settings and disables Save changes.
- [x] Renaming alone preserves the icon; explicitly removing the icon clears it without renaming.

## Verification

Run from the repo root with the local dev stack and Playwright Chromium installed:

```sh
DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e workspaces.spec.ts -g 'saving just the workspace icon' --workers=1
```

## Design notes

The form compares the trimmed name and icon to the settings it loaded and sends only the changed
fields. The update operation forwards only supplied values to Better Auth; an explicit null icon
still clears the stored logo. The existing refresh after save loads the current settings as the
form's next baseline.

## Evidence

Before the fix, the Chromium regression read `{ name: 'Customer Research', icon: null }` after
the rename. The stale tab sent `{ name: 'My workspace', icon: '🌾' }`, received HTTP 200, and a
fresh GET returned `{ name: 'My workspace', icon: '🌾' }`. The test failed on the persisted name.

After the fix, the test passed against local Chromium and Postgres. The stale tab sent only
`{ icon: '🌾' }`, and the fresh GET returned `{ name: 'Customer Research', icon: '🌾' }`.
The form showed the new name with Save changes disabled. The server entrypoint integration tests
also verified preserving and explicitly clearing an existing icon; all 140 tests passed.
`pnpm run ci --fast` passed format, actionlint, typecheck, lint, and unit tests.
Native Electron and non-Chromium browsers were not tested.
