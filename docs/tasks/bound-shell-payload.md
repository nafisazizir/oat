# Bound the web app shell's document tree

status: in-review

milestone: M9 · branch: devin/1796433984-bound-shell-payload

## Goal

Keep the signed-in web payload and initial DOM bounded as workspaces grow.

## Context and scope

- Launch scout finding 6; sidebar sections follow D-36 and Trash remains in the command palette (D-41).
- Web sidebar and Home; no change to desktop's offline/sync listing contracts.

## Acceptance criteria

- [x] Visiting Home or Settings does not query or serialize trash; opening Trash loads it and preserves restore/delete.
- [x] Home shows up to 24 live notes per page; the sidebar reads bounded pages and can browse additional roots and nested folders.
- [x] Record decoded HTML bytes and element counts at four notes and at 404 live / 400 trashed notes, and warm timings at large scale, before and after.

## Verification

- `pnpm run ci --fast`: final feature run printed `Tasks:    24 successful, 24 total` and
  `ci: ok`; format, actionlint, typecheck, lint and tests passed in 109.1s. Main (`812e3bf`) also
  printed `ci: ok` (147.8s).
- The earlier audio timeout did not recur in the feature rerun (`archive-recovery.test.ts`: 6 passed)
  or the main run (6 passed); the audio code is unchanged. The first feature rerun instead hit a
  5s editor markdown timeout, which did not recur on main. A quieter retry exposed a real branch
  failure: `GET /api/sidebar` was missing from the client route inventory. The sidebar now uses
  the shared client; its suite printed `Tests  60 passed (60)` in the green feature gate.
- Full-gate attempt: web integration reported 370 passing tests. The attempt predates the typecheck fix
  and also hit the audio timeout; it is not a green full-gate run.
- Focused folders/sidebar integration: `Tests  12 passed (12)`, including creation-time and ID
  order across page boundaries for roots and folder children.
- On the 404-live / 400-trashed fixture, Home and Settings returned HTTP 200 with no Trash in the
  decoded HTML and no Trash API reads. Opening Trash sent one GET, returned HTTP 200 and loaded all
  400 rows. The shell's live page queries also exclude deleted documents at the SQL boundary.
- Focused Chromium verified Home and sidebar root/folder pagination and lazy Trash loading
  (`2 passed` including sign-in), and restored notes, permanently deleted trashed notes, and
  verified folder deletion puts its notes in Trash (`3 passed` including sign-in).
- The PR follow-up Chromium run printed `2 passed (48.5s)` for sidebar and Home pagination and
  finding an unloaded folder in the command palette. The workspace UI regression tests verify
  that a folder can be renamed after a bounded refresh and a moved note remains visible.

## Design notes

Home pages by last update. The web sidebar uses SQL limits before sending tree nodes; small workspaces fit in the initial snapshot, and larger ones browse Private and Shared roots and then individual folders. The move picker only reads all folder destinations on demand in a paginated workspace. Folder pages read their own children rather than relying on the sidebar snapshot. Trash still uses the permission-checked document API, but only while the dialog is open.

Sidebar pages keep the original creation order, breaking ties by ID. Home and the sidebar use
the same outlined “Load more” control as Search; Home uses a link so pagination remains navigable.

## Review

- Keep successful sidebar mutations visible if the refreshed page does not yet include the item.
  Refreshes recheck only those item IDs, in bounded batches. Loaded pages win on matching IDs,
  and the ID lookup returns only live, readable items with their current parent and visibility.
  Regression tests cover sharing a retained private note and trashing a retained note when its
  ancestor folder is deleted.
- Read folders only when opening the command palette in a paginated workspace, through the same
  permission-checked folder API as the move picker.

## Evidence

Local Chromium against Next dev; baseline is `812e3bf` (main). Each row reports the median of
seven full document navigations after warming the route. DOM counts are elements, not text nodes.
The large fixture has 404 live notes and 400 trashed notes, split evenly across Private and Shared.

| Fixture | Route | Decoded HTML, before → after | DOM elements, before → after | Encoded bytes, before → after |
| --- | --- | ---: | ---: | ---: |
| 4 live | Home | 87,378 → 88,265 | 262 → 260 | 13,667 → 13,544 |
| 4 live | Settings | 82,820 → 82,838 | 277 → 277 | 13,504 → 13,519 |
| 404 live + 400 trash | Home | 2,315,414 → 308,825 | 9,863 → 1,083 | 50,444 → 18,239 |
| 404 live + 400 trash | Settings | 1,908,957 → 271,855 | 5,877 → 897 | 42,726 → 17,119 |

Warm client navigation at large scale (median of seven clicks per direction after one warm-up):
Home → Settings 3,546 → 951 ms; Settings → Home 4,306 → 901 ms. These are local development
observations under concurrent load, not a controlled production latency comparison.

Reproduce with the [benchmark driver](evidence/bound-shell-payload.mjs). Run setup once from the
feature checkout, then start Next from main and the feature branch in separate terminals with
`PORT=3107` and `PORT=3108`, respectively:

```sh
pnpm dev:up
mkdir -p /home/ubuntu/evidence
createdb -h 127.0.0.1 -p 54329 -U oat oat_shell_benchmark
DATABASE_URL=postgres://oat:oat@127.0.0.1:54329/oat_shell_benchmark pnpm --filter @oat/db db:migrate
DATABASE_URL=postgres://oat:oat@127.0.0.1:54329/oat_shell_benchmark \
  BETTER_AUTH_URL="http://localhost:${PORT}" OAT_NEXT_DIST_DIR=".next-shell-${PORT}" \
  OAT_RATE_LIMIT_NAMESPACE="shell-${PORT}" AI_GATEWAY_API_KEY= DEEPGRAM_API_KEY= \
  pnpm --filter @oat/web dev --port "$PORT"
```

From the feature checkout while the servers are running:

```sh
node docs/tasks/evidence/bound-shell-payload.mjs before 3107 > /home/ubuntu/evidence/baseline.jsonl
node docs/tasks/evidence/bound-shell-payload.mjs after 3108 > /home/ubuntu/evidence/after.jsonl
```

The before warm timing here was captured separately using `BENCH_SKIP_HARD=1` with the same
before command. Final screenshots in `/home/ubuntu/evidence/` use the same 404 live / 400 trash
fixture and a 1440 × 1320 viewport per side. The originals are joined without resizing or annotations,
main (`812e3bf`) on the left and the feature branch on the right:

- [Home and sidebar, showing matching order and outlined “Load more” controls](/home/ubuntu/evidence/home-sidebar-compare.png)
- [Trash open](/home/ubuntu/evidence/trash-compare.png)
- [Feature Home and sidebar](/home/ubuntu/evidence/after-home-sidebar-final.png)
- [Feature Trash](/home/ubuntu/evidence/after-trash-final.png)
