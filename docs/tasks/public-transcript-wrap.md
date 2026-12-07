# Wrap long URLs in public transcripts

status: review
milestone: M5 · branch: devin/1796624394-public-transcript-long-url

## Goal

Recipients reading a link-shared meeting on a phone can read a transcript line containing a long,
unbroken URL without scrolling sideways.

## Context

[Task 5.3](5.3-sharing.md) introduced the public link viewer.

## Scope

The signed-out meeting share page and its web browser regression. Sharing permissions, transcript
pagination, and the separate signed-in transcript are unchanged.

## Acceptance criteria

- [x] At 320px and 390px, the document is no wider than the viewport and the full URL remains in the transcript.
- [x] In light and dark mode, timestamps and speaker names stay aligned alongside the transcript text.

## Verification

```sh
docker compose up -d --wait postgres redis mailpit oauth && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e sharing.spec.ts -g 'public transcript wraps' --workers=1
```

Run the local gate in [Factory §3](../../.agent/FACTORY.md#3-global-gates).

## Design notes

Keep the timestamp track fixed and give the text track a zero minimum. Let long tokens wrap
only when they cannot fit, without truncating or changing the source text.

## Evidence

The Playwright regression signs in by magic link, creates a meeting note, seeds three transcript
segments, enables transcript sharing through the real API, and opens the link with no session.
Its fixture measured 1,176px of document width before the fix at both phone widths. Afterward, it
fit at 320px and 390px with the URL and adjacent lines intact. Visually checked the real viewer at
both sizes in light and dark in Chromium. Physical phones and other browser engines were not tested.
