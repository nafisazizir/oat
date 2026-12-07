# trash-restore-names — Name each Trash Restore button by its note

status: review
branch: devin/1796614011-trash-restore-names

## Goal

Make it possible to distinguish Restore actions by note title and to keep working through Trash with the keyboard.

## Context and scope

Batch 13 scout finding 8. This applies to the shared Trash dialog, not the Restore button on a trashed note or first-load error recovery.

## Acceptance criteria

- [x] Each Trash Restore button is named “Restore <note title>” for assistive technology and still displays “Restore”.
- [x] Restoring a focused row moves focus to the next available Restore button, then the previous one if there is no next one, or Close when neither is available.

## Verification

With local Compose services running:

```sh
DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e documents.spec.ts -g 'names Trash Restore' --workers=1
```

Also run the [factory fast gates](../../.agent/FACTORY.md#3-global-gates-every-task).

## Evidence

Linux Chromium against the local Playwright web server: before the fix, the regression received
`Restore` for all three accessible names and all three focus checks failed. After Enter on the
Riley row, `document.activeElement` was the Trash dialog (`DIV`, `role="dialog"`).

After the fix, Chromium reported `Restore Riley scheduling notes`, `Restore Volunteer roster`,
and `Restore Clinic handoff draft`. Enter on the Riley row focused the actual `BUTTON` named
`Restore Volunteer roster`. Space on the last row focused the previous Restore button, and
Enter on the final remaining row focused Close. Four Playwright checks passed, including setup
and the existing Trash paging and folder restore cases. No real screen reader or native Electron/macOS was run.
