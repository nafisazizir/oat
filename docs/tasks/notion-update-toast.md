# Confirm Notion updates without naming the default destination

status: review
branch: devin/1796617796-notion-update-toast

## Reproduction

Send a note to **Scratchpad**, change the Notion destination to **Meetings** in Settings →
Integrations, then choose **Update in Notion** on the same note. The page under Scratchpad is still
updated, but the success toast used to say **In “Meetings”.**

## Acceptance criteria

- [x] The update toast confirms the update without naming the currently selected destination.
- [x] **Open** still points to the existing Notion page, which is updated in place.
- [x] A first send still confirms its destination.

## Verification

```sh
docker compose up -d --build --wait postgres redis mailpit oauth && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e notion.spec.ts --workers=1
```

Run `pnpm --filter @oat/feature-ui test notion-export-button.test.tsx` and `pnpm run ci --fast`.

## Design notes

The [Notion push result](8.1-notion.md) distinguishes a create from an update. Only a create uses
the selected destination, so the update toast keeps its confirmation and **Open** action without
the destination line. The server and Notion write path are unchanged.

## Evidence

The component regression failed on main with `description: 'In “Meetings”.'` and passed after
the fix (11 tests passed). In local Chromium with mock Notion, the same Scratchpad → Meetings
flow in light and dark returned HTTP 200 with `created: false` and the original page URL before
and after. Notion received a PATCH to the original page with no parent change and no create;
its viewer showed the updated note. Only the old toast named Meetings.

Not tested: live Notion, native Electron, or non-Chromium browsers.
