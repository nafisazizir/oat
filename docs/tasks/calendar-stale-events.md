# Keep obsolete events out of the Calendar event menu

status: review

## Reproduction

Open the date pill on an editable recorded note, wait for its Calendar event choices, and close the
menu. Remove a previously eligible event and reopen the menu while the choices request is pending.
Before the fix, the old event is still selectable and clicking it sends a link request that fails.

## Acceptance criteria

- While a new read is pending, the existing loading row replaces all old options and actions.
- Only the newest successful read restores actions; a failed read shows the existing error instead.
- The server still checks eligibility when a link request arrives.

## Verification

`pnpm --filter @oat/meeting-ui test src/event-picker.test.tsx`

On the baseline, the new regression received a `menuitem` for Design review where it expected
`null`. In Chromium, a fixture held the second choices GET while the real PUT returned 404,
“Event not found.” Releasing the GET removed the stale option, isolating the problem to the
pending-read window. The fix clears the choices at the start of every open, not when the read
settles. The calendar provider is not live in the local verification.

After the fix, Chromium showed only the disabled loading row during the same delayed refresh in
light and dark. Keyboard interaction sent no PUT, and the empty-response hint appeared after the
refresh completed. The regression passed in the 46-test meeting UI suite, and the five server
eligibility integration tests passed.
