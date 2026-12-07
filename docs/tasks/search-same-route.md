# search-same-route — Update the open web Search page from the palette

status: review
branch: devin/1796622537-search-same-route

## Goal

Choosing “Search all results” in the command palette updates the full Search page even when it is already open.

## Context and scope

Batch 16 scout finding 2, following [workspace search](3.6-search.md). This affects URL synchronization in the web Search page, not desktop navigation or search ranking.

## Acceptance criteria

- [x] Open `/search?q=Brightsmile`, open Ctrl+K, type “Lakeside”, and choose “Search all results for ‘Lakeside’”. The URL, input, and results show Lakeside without a reload.
- [x] Browser Back and Forward restore the query and tab. Typing in the full Search box preserves leading and trailing spaces without putting them in the URL.

## Verification

With local Compose services running:

```sh
DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_TIMEOUT_SCALE=2 pnpm --filter @oat/web e2e search.spec.ts --workers=1
```

Also run the [factory fast gates](../../.agent/FACTORY.md#3-global-gates-every-task).

## Root cause

The palette sends the new query through Next.js client navigation. On the same route, the existing Search view stays mounted: it reads the updated search params but used them only to initialize its local query and tab. The view now adopts external query and tab changes while retaining the input draft when Next.js reports the view's own trimmed URL update.

## Evidence

Before the fix, the Chromium regression reached `/search?q=Lakeside` and failed with expected `Lakeside`, received `Brightsmile`. In the separate scout replay, the input and only result stayed on Brightsmile at the new URL; reloading at that URL showed the Lakeside note.

After the fix, the same scout replay showed input `Lakeside` and result `Lakeside pilot` at `/search?q=Lakeside` before reload. The full Search spec reported 14 passed and one opt-in dark-mode screenshot test skipped. The fast checks (format, actionlint, typecheck, lint and unit tests) passed. Non-Chromium browsers, Electron end-to-end and the deployed app were not tested locally.
