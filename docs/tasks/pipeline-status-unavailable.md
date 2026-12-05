# pipeline-status-unavailable — Show when post-meeting status cannot load

status: review
branch: devin/1796452880-pipeline-status-unavailable

## Goal

Distinguish an unavailable status read from a meeting note with nothing to report.

## Context

Eighth scout finding 8; [PR #91](https://github.com/nafisazizir/oat/pull/91) stopped polling
after a successful idle or settled read. [D-29](../DECISIONS.md) defines the post-meeting pipeline.

## Scope

The web meeting note’s status reads. Pipeline writes, failed-run toasts and native recording
are unchanged.

## Acceptance criteria

- [x] A single failed read is silent; two consecutive failed reads show a neutral note-level notice.
- [x] The next successful read removes the notice without navigation or user action.
- [x] Healthy notes still poll only while active; a healthy mock pipeline still enhances and exports.

## Verification

With the local stack running:
`DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e pipeline.spec.ts --workers=1`.
Capture the same meeting note before and after a simulated status outage in light and dark.

## Design notes

Keep the notice inline under the meeting details, separate from the failed-run toast. The
first failed read remains silent. An outage uses the existing 15-second fallback poll; a
successful read clears the notice and resumes the existing polling rules.

## Evidence

In local Chromium, the new regression test intercepted only the status GET with HTTP 503. It
failed on the baseline (“element(s) not found”) and passed with the notice. A first failure
stayed silent, the second consecutive failure showed the notice, and a real status response
cleared it without a reload. The existing idle-polling check and the real mock-backed pipeline
through Notion export also passed. The light and dark browser comparisons and the transient,
recovery and healthy-run captures are in `~/oat-pipeline-evidence/`.

Native desktop and real third-party providers were not exercised.
