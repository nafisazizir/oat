# Keep transcript excerpts visible beside long speaker labels

status: review
branch: devin/1796622815-search-speaker-label

## Goal

In Search → Transcripts, keep the matching line readable when a long speaker label would otherwise
take up the row. This is scout batch 16 finding 4.

## Scope

The shared full-page Transcript result row and its web regression test. Search ranking, speaker
data, and the command palette are unchanged.

## Acceptance criteria

- [x] At 320px, the long-label and short-label rows both show the matching text without widening
      the document.
- [x] At 1280px, the long speaker label leaves more room for the excerpt.

## Verification

```sh
pnpm dev:up postgres redis mailpit oauth && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e search.spec.ts -g 'transcript excerpts stay visible' --workers=1
```

## Design notes

Below `sm`, place the timestamp and speaker on their own line so the excerpt can use the full
content width. At `sm` and above, keep the inline layout and cap the speaker at one third of the
content width. Truncated labels retain the full name in the text and native tooltip.

## Evidence

Real Chromium before/after runs against `origin/main` (`204b45a9`) and the feature branch used a
disposable Postgres database with two seeded Brightsmile segments. At 320px in light and dark,
the long-label excerpt grew from 0px to 220px, the Riley excerpt from 141px to 220px, and document
width fell from 540px to 320px. The regression requires at least 210px for both excerpts, checks
the highlighted term fits, and checks for horizontal overflow. At 390px both excerpts use 290px
with no overflow. At 1280px the long-label excerpt grew from 104px to 311px and showed the full
matching sentence. Physical devices, other browser engines, and the native Electron app were not
tested.
