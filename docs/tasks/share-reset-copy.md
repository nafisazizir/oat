# share-reset-copy — Prevent stale Copy during a share link reset

status: review
branch: devin/1796602708-share-reset-copy

## Goal

Prevent the share dialog from copying the outgoing URL while a meeting or page link is being reset.

## Context

Batch 11 scout finding 2; follows [document sharing](5.3-sharing.md) and its link-revocation behavior.
The share dialog leaves Copy and the readonly URL active while the reset PATCH is pending.

## Scope

In: the shared dialog's pending, success and failure states. Out: changes to token generation, access policy,
or the public viewer.

## Acceptance criteria

- [x] During a held reset PATCH, the link field is busy, the outgoing URL cannot be selected, and Copy is disabled.
- [x] A successful reset makes the new URL copyable; a guest gets 404 for the old URL and 200 for the new one.
- [x] A rejected reset restores the previous URL and Copy.
- [x] A queued transcript toggle does not bring the outgoing URL back after reset succeeds.

## Verification

- With the local compose stack running, run
  `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e sharing.spec.ts --workers=1`.
- Run the workspace UI package tests and the [factory gates](../../.agent/FACTORY.md#3-global-gates-every-task).

## Design notes

Keep the link row in place. While the reset is pending, replace the outgoing URL with a spinner
and “Resetting link…” and disable the input and Copy. A rejection restores the last confirmed
link; a success updates the link even if a later optimistic transcript change is still pending.

## Evidence

Before the fix, the new Chromium assertions failed with `Expected: disabled` /
`Received: enabled`. The workspace UI test also read the old token after a successful reset
with a transcript update queued.

In a local Chromium run in both light and dark, Playwright held the real reset PATCH. Before
the fix, pressing Copy displayed “Copied” and put the old URL on the clipboard. The old URL
went from guest HTTP 200 to 404 after the PATCH returned 200; the new URL returned 200 and
showed the meeting note. After the fix, a click at the disabled Copy button left the clipboard
unchanged; copying after the PATCH put the new URL on the clipboard. The screenshots mask
the old token. Native macOS/Electron and other browsers were not exercised.

Chromium passed the new pending and rejected-reset checks. Workspace UI lint and typecheck
completed successfully, and Vitest reported 187 passed.
