# Copy transcript feedback

Status: ready for review

## Goal

Address second scout finding 10: the transcript’s Copy button should confirm a successful write
and show an error if clipboard access fails. This applies to the shared web and desktop sheet.

## Acceptance criteria

- Copying a nonempty transcript preserves the existing clipboard text format.
- A successful copy briefly shows a checkmark and confirmation without moving either header button.
- A rejected clipboard write shows the app’s error toast instead of a success confirmation.
- Feedback remains accessible through the sheet’s status region or the toast’s live region.

## Verification

`pnpm dev:up && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e meeting.spec.ts -g 'copy transcript feedback'`

## Design

Follow Share’s temporary checkmark confirmation and clipboard error toast. Keep the copy button
icon-only and retain its accessible name.

## Evidence

- Chromium: the meeting spec passed all five meeting tests, including native clipboard success
  and a rejected write; the shared sign-in setup timed out on its first attempt and passed on retry.
- Meeting UI: all 46 unit tests passed. Web before/after screenshots were captured for both
  outcomes. Native macOS desktop runtime was not exercised.
