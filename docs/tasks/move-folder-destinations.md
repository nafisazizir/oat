# Move to folder destinations
status: verified locally

## Goal

Open the web Move to picker without downloading or mounting an entire workspace folder tree.

## Context

Batch 13 scout finding 3. [#67](https://github.com/nafisazizir/oat/pull/67) deferred the read until
open; [#140](https://github.com/nafisazizir/oat/pull/140) changed command-palette folder search, not
Move to; [#162](https://github.com/nafisazizir/oat/pull/162) changed desktop folder navigation.
Folder visibility and move rules remain as in [D-18](../DECISIONS.md).

## Scope and acceptance

- Paginated web workspaces open with a bounded list of top-level destinations; typing searches all accessible folders
  without downloading the full folder tree. A deep match shows its path.
- Moving a note into a deep folder persists; moving to the top level, excluding a folder's own
  subtree, and confirming a move to private still work.
- Small web workspaces and desktop keep using the already-loaded tree; the palette and sidebar
  queries are unchanged.
- Measure before and after in Chromium on the same large wide and deep folder fixtures.

## Verification

Run `pnpm run ci --fast`, the folders API integration suite, and the browser move scenarios.
After installing dependencies and Chromium, try the real browser flow with:

```sh
pnpm dev:up && DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_TIMEOUT_SCALE=2 E2E_WORKERS=1 pnpm --filter @oat/web e2e documents.spec.ts --project=chromium --no-deps -g 'Move to searches|move a shared page'
```

## Design

Paged web shells ask for up to 20 top-level folders. Typing searches folder names and full paths,
returns up to 20 matches in relevance order, and cancels stale requests. Deep paths are resolved
from a by-ID index, and the destination name stays visible when the ancestor path is truncated.
The existing move endpoints still enforce the move and privacy rules.

## Results

Local Chromium opened the 801-folder picker in 1,099.2 → 63.6 ms, with
287,530 → 173 decoded folder-response bytes and 801 → 1 mounted options.
With 16 additional nested folders, open took 841.8 → 64.3 ms; the deep query
alone took 120.9 → 195.8 ms, including the new debounce and network request.
The benchmark moved a note into the deepest folder and verified it in the folder
contents. The focused browser keyboard-path and private-confirmation flows, folder
API integration suite and focused unit tests passed. The fast gate passed format,
actionlint, typecheck and lint but hit the editor Markdown property's 5-second timeout.
