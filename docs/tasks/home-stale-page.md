# Recover from a stale Home notes page

status: in-review

milestone: M9 · branch: devin/1796603311-home-stale-page

## Goal

If the last note on an older Home page is trashed, return to recent notes instead of showing the
first-run empty state while live notes still exist.

## Context and scope

Scout batch 11, finding 6. Follow [bounded Home pagination](bound-shell-payload.md) and preserve the
first-run actions on the first page. Web Home only; the desktop listing is unchanged.

## Acceptance criteria

- [x] After trashing the only note on page two, reloading its URL returns to the 24 live notes on
  `/home`.
- [x] Populated older pages keep their existing paging controls, and a genuinely empty first page
  still shows the first-run actions.

## Verification

```sh
pnpm dev:up && DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_WORKERS=2 pnpm --filter @oat/web e2e documents.spec.ts -g 'last note on Home page two'
```

The new Chromium regression on the unfixed route expected `/home` and received
`http://localhost:3106/home?page=2` after the trash API returned 200.

On the fixed route, Chromium returned to `/home`, found all 24 live notes and no first-run
message, and passed the existing populated Home and sidebar pagination test. The Home unit suite
passed all 8 tests, including the empty-state actions, and the folders and pagination integration
suite passed all 13 tests. Native macOS and Electron were not exercised.

## Design notes

The database read excludes trashed notes and returns only the requested slice. An empty slice at
a nonzero offset is not evidence that the workspace's list is empty. Redirect to page one before
rendering the empty state; both requests use the existing bounded query.
