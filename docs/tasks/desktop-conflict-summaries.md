# List Desktop conflicted copies without reading note bodies

status: verify

## Goal and scope

Batch 14 scout finding 4: return the existing sidebar metadata with one SQLite query that selects
no note bodies. Keep the copy when its original is missing or trashed, preserve newest-first order
with the existing creation-time fallback and ID tie-breaker, and keep both full bodies available
when comparing a live pair. No IPC, sync resolution, or renderer changes (D-19).

## Verification

Try it from an installed checkout: `node apps/desktop/benchmark-conflicts.mjs`.
For a baseline, run the same script with the source at `309eb75e`. The benchmark uses Node
24.23.0 on Linux and in-memory SQLite. It seeds 1, 40, and 200 pairs, with 81,326-byte original
bodies and 80,755-byte copy bodies (one changed paragraph). Times exclude seeding, IPC, and rendering.
Each list median is from nine calls. Each comparison median is from 101 calls opening one pair
through the real sync service, including both SQLite reads, parsing, revision hash, and line diff.

Run `pnpm run ci --fast` for the existing store, service, and renderer tests. The store test checks
metadata, order, missing/trashed originals, and no body parsing; the service test checks matching
list/detail summaries, both versions' text, and stale comparison revisions.

## Evidence

| Conflicts | Store list before (ms) | Store list after (ms) | Service list before (ms) | Service list after (ms) | Compare one pair before (ms) | Compare one pair after (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.542 | 0.030 | 0.444 | 0.033 | 1.592 | 1.170 |
| 40 | 27.382 | 0.140 | 35.597 | 0.145 | 1.292 | 1.168 |
| 200 | 100.280 | 0.823 | 80.604 | 0.799 | 1.147 | 1.165 |

Local fast checks: format, actionlint, lint (25/25), typecheck (25/25), and unit tests (24/24
packages; 89 local-store tests and 678 desktop tests). A frozen-lockfile install restored the
missing workspace link to `@tanstack/react-virtual` before rerunning typecheck and unit tests.

Native Electron IPC, the macOS-only Desktop sync E2E, real sync, cold disk reads, and visual/sidebar
rendering performance were not tested.
