# Ninth scout finding 2 — Preserve spreadsheet paste

Status: ready for review

## Goal

Keep rows and cell boundaries when spreadsheet content is pasted into a note. Ordinary text and
non-table rich text should paste as before, and one Undo should remove the paste without undoing
recent typing.

## Root cause and fix

ProseMirror prefers clipboard HTML over its plain TSV alternate. Oat has no table schema nodes,
so before the fix even an HTML-only clipboard inserted `OwnerStatusAlexDoneSamBlocked` as one
paragraph. TSV alone retained its lines but displayed tabs as variable spacing. Convert tables
and rectangular TSV to one paragraph per row with explicit cell separators, following the
[Markdown import precedent](3.2-markdown.md) of representing tables as text. No table nodes or
new export or sync formats are introduced.

Merged cells keep their column positions using empty slots, and named links use the same link
validation as an ordinary rich-text paste.

## Verification

Run `pnpm --filter @oat/editor test spreadsheet-paste`. The pre-fix regression reported
`Tests  6 failed | 2 passed (8)`; the final editor suite reported `Tests  199 passed (199)`.
For a manual check, run `pnpm --filter @oat/editor playground`, open
`http://localhost:5201/?doc=empty`, and paste a range with and without HTML. Chromium replayed a
real range copied from Google Sheets; both clipboard forms displayed identical separated rows.
The ordinary text and rich-text control output was identical before and after.

Native Excel and desktop, non-Chromium paste, and live Notion export were not exercised.
Merged ranges and named links are covered by editor tests. Editable tables and cell styling are
out of scope.
