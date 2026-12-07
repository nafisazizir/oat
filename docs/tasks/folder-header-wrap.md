# Keep New page visible on phones

status: review
branch: devin/1796617781-folder-header-wrap

## Goal

Long folder names should not push the **New page** button past the edge of a phone screen.

## Scope

The shared folder header and its web regression test. Folder permissions and page creation are unchanged.

## Acceptance criteria

- [x] At 320px, both long multiword and unbroken folder names fit without horizontal scrolling, and
      **New page** is fully visible below the heading. Short titles keep the action beside them.
- [x] Desktop-width folder headers retain the same layout.

## Verification

With the local dependencies installed, run:

```sh
docker compose up -d --wait postgres redis mailpit && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e documents.spec.ts -g 'keeps New page on screen' --workers=1
```

## Design notes

Let the title and action wrap below the sidebar's 768px mobile breakpoint; let a single long word
break only if needed. The desktop row and other page headers keep their existing behavior.

## Evidence

The Playwright regression failed on the original UI (`Expected: 320`, `Received: 335`) and
passed with the fix for short, long multiword, and long unbroken titles. In light and dark Chromium
captures at 320px, the right edge of **New page** moved from x=335.2 to x=139 and the document
stayed at 320px. The same folder at 1280px had zero differing pixels. Existing folder-related web
tests and all 199 workspace UI unit tests passed. Physical phones, non-Chromium browsers, and the
native Electron app were not tested.
