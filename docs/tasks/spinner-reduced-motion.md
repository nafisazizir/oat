# spinner-reduced-motion — Respect Reduce Motion on the palette spinner

status: review
branch: devin/1796601767-spinner-reduced-motion

## Goal

Keep the palette's loading icon stationary for people who request reduced motion without removing
the progress text or changing how searches complete.

## Scope

Use Tailwind's `motion-safe:animate-spin` in the shared spinner. Use that same spinner for the
Sonner toast, Base UI toast and desktop sync loaders, keeping those icons decorative. Leave the
palette component and the search API unchanged.

## Acceptance criteria

- With Reduce Motion on, Chromium shows a stationary spinner beside “Searching…” in both themes.
- With no motion preference, the spinner still animates while search is pending.
- Once the held request is released, “Searching…” disappears and the real result appears.

## Verification

- With `pnpm dev:up` running:
  `DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_WORKERS=1 pnpm --filter @oat/web e2e search.spec.ts -g 'respects reduced motion'`
- Run the shared Spinner unit test in `packages/ui/src/components.test.tsx` and the
  [factory gates](../../.agent/FACTORY.md#3-global-gates-every-task).

## Evidence

Captured against local Chromium and Postgres, with a held real `/api/search` request in each
theme. On baseline `4e93a1c` the icon uses `spin` with a `1s` duration and `infinite` iterations
despite emulated Reduce Motion. Its transform changes across a 300 ms sample. With the fix,
both themes report `none`, `0s` and `1`; the transform is `none` in both samples. In all four
captures the released search returns HTTP 200 and shows the seeded result. Side-by-side
light and dark comparisons are provided with the PR. Native Electron, other browsers and the
toast and sync loading surfaces were not visually checked.

The focused Playwright run reported `2 passed (47.5s)` (auth setup and the Chromium
regression). `pnpm run ci --fast` reported `ci: ok`: format, actionlint, typecheck, lint and unit
tests all passed.
