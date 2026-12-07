# Keep the template prompt preview within the viewport

status: review
branch: devin/1796612788-template-preview-wrap

## Goal

Opening **Preview → What the AI reads** in the template editor should not make the page scroll sideways.

## Scope

The shared template preview and the web template editor regression test. No changes to the template
format or the prompt sent to the AI ([D-20](../DECISIONS.md#d-20--2026-11-14--accepted--agent)).

## Acceptance criteria

- [x] At a 320px viewport, long tokens in the description and sections wrap in the literal prompt without
  losing text or line breaks, and long names, headings, and instructions fit the sample notes.
- [x] The desktop preview layout stays unchanged for ordinary content.

## Verification

With the local dependencies installed, run:

```sh
docker compose up -d --wait postgres redis mailpit oauth && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e templates.spec.ts -g 'the template preview wraps' --workers=1
```

Run `pnpm run ci --fast` for the fast gate.

## Design notes

The prompt already fits the content column, but its text does not: `white-space: pre-wrap` preserves
newlines without breaking a long token. Apply `overflow-wrap: anywhere` to the shared preview so
the sample notes also wrap long text. Leave the editor layout and prompt content unchanged.

## Evidence

Local Chromium, **New template → Preview → What the AI reads**, using a customer discovery template
with a long interview-guide URL. In both light and dark at 320px, document scroll width went from
641px to 320px, and prompt scroll width went from 600px to its 238px box. The same template at 1280px
had no differing screenshot pixels before and after. The wider overflow regression also checks long
names, headings, and section instructions. The web template spec passed; the existing screenshots-only
test was skipped. Native Electron and non-Chromium browsers were not tested.
