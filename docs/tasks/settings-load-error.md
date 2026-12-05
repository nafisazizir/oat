# settings-load-error — Plain language for Settings load failures

status: review
branch: devin/1796436654-settings-failure-copy

## Goal

When a Settings resource fails to load, explain what happened in plain language and offer a retry
without displaying the underlying request error.

## Scope

The shared Settings resource failure alert used by web and desktop. Save and other action errors
are not part of this change.

## Acceptance criteria

- [x] A Settings load failure shows plain copy and a Try again button, without request error details.
- [x] A successful retry replaces the alert with the loaded settings.

## Verification

- With the local stack running:
  `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web exec playwright test settings-load-error`
- Capture the real Settings Profile screen before and after under the same simulated 503.
- Run `pnpm run ci` for the factory gates.

## Design notes

Keep the load state independent of transport error strings. Present “Couldn’t load these
settings.” with a “Try again” button. Leave cached data and action errors unchanged.

## Evidence

On the baseline, the Chromium test intercepted Profile's GET with a plain-text 503. The real
Settings alert read “Oat request failed (503).” The shared component test separately reproduced a
structured server error message appearing verbatim.

After the change, Chromium showed the new copy, then Try again loaded the Profile form and
cleared the alert. The side-by-side uses the same signed-in Settings route, viewport, theme and
simulated response. Native desktop was not run on Linux.
