# Stop vocabulary saves undoing Profile edits

status: review

## Reproduction

Set Profile Role to “Pilot lead” and open `/settings/profile` in two tabs (A and B). In tab A,
change Role to “Implementation lead” and save. In tab B, edit only Names and terms to add
“Brightsmile” and save. Reload tab A. Before the fix, Role reverted to “Pilot lead” because tab B
re-sent all five Profile fields and `PUT /api/profile` / `saveUserProfile` overwrote every column.

## Acceptance criteria

- `ProfileForm` submits only fields whose value differs from the last saved baseline.
- `PUT /api/profile` accepts partial updates with at least one field, preserves all name and
  vocabulary validation, and rejects empty `{}` payloads with 400.
- `saveUserProfile` updates only supplied fields (`user.name` only when `name` is supplied;
  `user_profile` columns only when supplied), leaving omitted fields untouched. Simultaneous edits
  to the same field remain last-write-wins.

## Verification

`DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e settings-profile.spec.ts -g 'saving only vocabulary in a second tab' --workers=1`

On `main` before the fix, the two-tab Playwright regression failed because tab B's `PUT /api/profile`
body included the stale `role: "Pilot lead"` alongside `vocabulary: ["Brightsmile"]` and reverted
tab A's saved Role. After the fix, tab B sends only `{"vocabulary":["Brightsmile"]}`, receives HTTP
200 with `role: "Implementation lead"`, updates its own form, and reloading tab A preserves both
edits. Unit tests (`@oat/settings-ui`) and Postgres integration tests (`@oat/db` and `@oat/web`
`profile.int.test.ts`) all pass.
