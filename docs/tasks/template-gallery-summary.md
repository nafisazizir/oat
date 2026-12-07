# Send only the fields Templates gallery cards display

status: review

Batch 13 scout finding 6 · A web gallery card needs the template name, description and
section headings. Project those fields and the card's ID and built-in flag at read time.
Keep the existing permissions and ordering. The template editor, enhancement generation
and the list API used by Desktop and the template picker still receive full templates.

## Verification

After installing dependencies and Chromium, run:

```sh
pnpm dev:up && DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_WORKERS=2 pnpm --filter @oat/web e2e templates.spec.ts enhance.spec.ts
```

The gallery regression opens a custom template, edits and saves section instructions,
reloads the editor to check persistence, then checks that the card still shows its
headings but the gallery HTML doesn't include the saved instructions. The service
integration test covers the projected shape, order and permissions and checks the
unmodified list API still returns full section instructions.

Local Chromium: 12 passed, 1 screenshot-only test skipped on the standard run.
The screenshot run captured the edited template and gallery. Its unrelated dark-mode
capture timed out looking for a custom template that its fresh workspace never seeded.
The focused workspace UI suite passed 18 tests; the template and enhancement integration
suites passed 37 tests.

## Benchmark

Same Linux VM and production builds of main (`ca96647`) and the change, with local
Postgres and Chromium at 1280×860 and 4× CPU throttling. The opt-in Playwright profile
signs into a fresh throwaway workspace and recreates the scout's workload: five built-ins
plus 100 custom templates with five uniquely marked sections each, with deterministic
guidance of roughly 680 characters per section. Both builds use the same fixture.
Each build ran three warmups and 20 direct authenticated gallery navigations, one at a
time with a warm browser cache. Times are median / nearest-rank p95 from Navigation
Timing. Decoded response bytes come from Playwright; encoded document bytes come from
Navigation Timing and exclude headers. The JSON read is a separate authenticated API
request, not a request made by the web gallery.

Run the same profile spec on both revisions (copy it into the main checkout for the
baseline):

```sh
DATABASE_URL=postgres://oat:oat@localhost:54329/oat E2E_PORT=3100 E2E_WORKERS=1 OAT_PROFILE_TEMPLATES=1 OAT_E2E_PROD=1 OAT_NEXT_DIST_DIR=.next-gallery-profile pnpm --filter @oat/web e2e templates-profile.spec.ts
```

| Payload | Before | After |
| --- | ---: | ---: |
| Gallery HTML, decoded | 593,642 B | 223,208 B (−62.4%) |
| Gallery HTML, encoded body | 25,724 B | 16,231 B (−36.9%) |
| Custom section markers in the HTML | 500 | 0 |
| Shared list API, decoded JSON | 398,316 B | 398,316 B |

| Load timing (ms, median / p95) | Before | After |
| --- | ---: | ---: |
| TTFB, request start to first byte | 22.9 / 39.3 | 19.7 / 32.2 |
| Document response end | 56.8 / 80.7 | 39.7 / 49.7 |
| DOMContentLoaded end | 731.9 / 830.9 | 413.5 / 484.4 |
| Load event end | 735.8 / 834.1 | 441.9 / 500.2 |

These are local measurements, not a production latency estimate. Desktop Electron,
other browsers, client-side navigation timing, and a real AI provider were not tested.
