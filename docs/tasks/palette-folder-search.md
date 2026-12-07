# Search for folders on demand in the command palette

status: review

milestone: M9 · branch: devin/1796600331-palette-folders

## Goal and scope

Batch 10 scout finding 4: opening the web command palette in a paginated workspace fetched and
rendered the entire folder list. Keep blank opens small under
[D-41](../DECISIONS.md), while preserving discovery of folders not loaded in the sidebar.
Full-search paging, the move picker, and the desktop palette are out of scope.

## Acceptance and verification

- [x] Repeated blank opens make no folder request and show at most 48 loaded page suggestions.
- [x] Typing finds readable folders outside the loaded sidebar; ArrowDown selects one and Enter
      opens it. Reopening during the exit animation still works.
- [x] Record requests, decoded payload, and keyboard-ready time before and after on both fixtures.

Try it (after installing dependencies and Chromium):

```sh
pnpm dev:up && DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_WORKERS=1 pnpm --filter @oat/web e2e documents.spec.ts search.spec.ts -g 'searches unloaded folders|reopens the command palette'
```

Format, typecheck, and lint passed; the actionlint and unit retries reported `ci: ok`. The folder
integration suite reported `14 passed (14)`. Chromium passed unloaded folder search, ArrowDown,
Enter, exit-animation reopening, listbox accessibility, and long query validation. The shared
commands and stale Enter checks passed on an isolated retry after sign-in was rate limited.

## Evidence

Chromium (1280×800, reduced motion) against production builds of main (`d2f587c`) and the branch on
the same Linux VM, with local Postgres. Two fresh signed-in workspaces had 12 and 500 private
top-level folders. Each median is over seven Ctrl+K opens after three warmups. Keyboard-ready
means the first frame with the input focused and the top option selected; ArrowDown moved
selection in each sample. Settled means all expected options mounted, including all 500 folders
for the large baseline. Both builds used a 300 ms folder response window; bytes are decoded
folder response bodies, not transfer size.

| Workspace | Folder GETs before → after | Decoded bytes before → after | Keyboard-ready before → after | Settled before → after | Options before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| 12 folders | 0 → 0 | 0 → 0 | 111.8 → 51.6 ms | 111.8 → 51.6 ms | 29 → 29 |
| 500 folders | 1 → 0 | 166,494 → 0 | 62.8 → 32.5 ms | 157.9 → 32.5 ms | 517 → 41 |

The small workspace already had its folders in the shell; the timing difference there is
run-to-run variation, not a demonstrated improvement. These measurements do not cover query-time
performance, initial shell navigation, or workspaces above 500 folders. Desktop E2E, browsers
other than Chromium, and staging/production were not tested.
