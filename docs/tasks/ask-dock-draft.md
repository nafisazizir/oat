# Twelfth scout finding 6 — Keep unsent Ask dock questions

Status: ready for review

## Goal

Closing and reopening the floating Ask dock on the same meeting note preserves the unsent question,
including line breaks. **New chat** still clears it, and another note does not inherit it.

## Root cause and fix

Closing the dock unmounts `AssistantChat` and its `ChatSession`, which owned the composer text. Hold
the draft in the note's `DocumentAssistant` instead. An unsent follow-up reopens its saved chat;
without a draft, the dock still opens a new chat. Nothing is written to disk or sent on close.

## Verification

With the local dev stack running (`pnpm dev:up`), run:

```sh
DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e assistant.spec.ts -g 'closing the note Ask dock'
```

On main, reopening received `""` instead of the two-line question. The regression passed after the
fix: it checks close and reopen, **New chat**, switching notes, and zero chat POSTs. The existing
citation flow also passed with a check that an unsent follow-up stays with its saved conversation
after Escape and reopen. The Playwright run captured the reopened dock in Chromium in light and
dark mode before and after the fix.

Native Electron, narrow viewports, and non-Chromium browsers were not exercised for this change.
