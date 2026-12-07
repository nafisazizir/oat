# Batch 12 finding 2 — Bound Desktop Home reads

status: verify · milestone: M3 · deps: workspace-scoped offline Home (#156) · branch: devin/1796609963-desktop-home-bounded

## Goal

Desktop should open recent notes without downloading or mounting the entire workspace.

## Context

The web shell already pages Home and sidebar reads. PR #156 scopes cached Desktop meeting reads by
workspace before the local limit; this change preserves that scope.

## Scope

In: Desktop Home, sidebar roots and branches, folder views, and local note reconciliation.
Out: native recording, sync protocol redesign, and web Home behavior.

## Acceptance criteria

- [x] Desktop cold Home shows at most 24 recent rows and reads only bounded sidebar pages.
- [x] Home and sidebar can each reveal more notes and an older sidebar note opens.
- [x] Pending and cached notes still reconcile without crossing workspace boundaries.
- [x] The same Chromium harness compares payload bytes, mounted rows, and load/render time before and after.

## Verification

- `pnpm run ci --fast`
- `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web test:int src/server/api/folders.int.test.ts`
- `OAT_BENCH_RUNS=3 node scripts/benchmark-desktop-home.mjs /path/to/base-worktree full`
- `OAT_BENCH_RUNS=3 node scripts/benchmark-desktop-home.mjs . paged "$HOME/.devin-files"`

## Design notes

The initial shell response combines the first Home page and both sidebar roots; overlapping Home
summaries refer to their already-included sidebar nodes. Continuation reads are independent. Folder
views reuse the shared cursor-paged renderer. The Chromium harness runs the real Desktop renderer
with a stubbed preload and API; it does not exercise packaged Electron, macOS, or native IPC.

## Evidence

- Fast gate: format, actionlint, typecheck, lint, and unit tests passed (`ci: ok`).
- Desktop shell, Home, workspace selection, and API proxy: 105 unit tests passed.
- Folders, sidebar, and Home API: 15 real-Postgres integration tests passed.
- The 5,000-note Chromium run verified the initial 24 Home and 48 sidebar rows, separate Home
  and sidebar continuation, and opening an older note from the sidebar. Screenshots:
  `desktop-home-bounded.png`, `desktop-home-load-more.png`, `desktop-sidebar-open-older-note.png`.

Measured serially against main `35ddcf1` (including #156), using headless Chromium 159.0.8154.6 on
Linux, the Vite Desktop renderer, and the same stub preload/API fixtures (root notes split between
Private and Shared; no local cache). Three fresh pages per size after one warmup; times are medians.
Bytes are decoded JSON for initial Home/sidebar data, excluding unrelated shell requests. Bridge-to-rows
starts at the last measured fixture response; navigation-to-rows also includes loading the renderer.
Neither measures real Postgres, HTTP, Electron IPC, or native startup.

| Workspace notes | Decoded bytes before → after | Home rows before → after | Sidebar note rows before → after |
| --------------: | ---------------------------: | -----------------------: | -------------------------------: |
|              24 |              16,142 → 6,533 |                  24 → 24 |                          24 → 24 |
|           1,000 |            672,348 → 15,127 |               1,000 → 24 |                       1,000 → 48 |
|           5,000 |          3,361,664 → 15,127 |               5,000 → 24 |                       5,000 → 48 |

| Workspace notes | Last bridge response → rows (ms), before → after | Navigation → rows (ms), before → after |
| --------------: | ------------------------------------------------: | ---------------------------------------: |
|              24 |                                     143.5 → 137.2 |                        1,232.3 → 1,214.2 |
|           1,000 |                                   1,596.9 → 208.6 |                        2,715.7 → 1,326.7 |
|           5,000 |                                   7,580.1 → 235.6 |                        9,039.1 → 1,465.7 |
