# Page large web folders

Milestone M3 · scout batch 6, finding 5 · branch `devin/1796448099-folder-paging`

The web folder page sent and mounted every direct child, even when the sidebar was already
paged. Keep subfolders first and the existing oldest-first order within each group. Use a
24-item keyset page on both the initial load and each explicit **Load more** request. The server
checks the folder and filters unreadable, trashed and non-direct children on every request.
Desktop's local folder view is unchanged.

Try it:
`docker compose up --build -d --wait postgres redis mailpit oauth && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e documents.spec.ts -g 'pages folder contents'`

## Benchmark

Real signed-in Playwright Chromium hard navigations against local Next.js dev servers.
The same fixture starts with 20 private notes, then adds 980 of the same shape to that
folder, keeping the sidebar folder collapsed. Before is `origin/main` at `afbbf2a`.
Decoded bytes are the median of four browser response bodies (rounded to the nearest byte).
Mounted rows count only list items inside the folder contents, before clicking **Load more**.

| Notes | Decoded HTML before | Decoded HTML after | Mounted rows before | Mounted rows after |
| ----: | ------------------: | -----------------: | ------------------: | -----------------: |
|    20 |             193,711 |            194,342 |                  20 |                 20 |
| 1,000 |           1,882,854 |            117,808 |               1,000 |                 24 |

The large fixture's collapsed sidebar is already paginated; the small fixture's shell still
carries the small tree, separately from the folder contents. That is why the 1,000-note
initial response can be smaller than the 20-note response after the change.

Chromium opened the 1,000-note folder with 24 rows, then rendered 48 after a single successful
continuation. It also opened the nested folder and showed the normal not-found page to a
different signed-in user; the continuation endpoint returned 404. PostgreSQL integration
coverage verifies ordering ties, a deleted cursor boundary, direct children only, permission
filtering, and malformed cursors. Benchmarks did not use a production build; the native desktop
runtime was not exercised.
