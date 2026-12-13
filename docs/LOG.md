# Factory Log

Append-only. Newest at the bottom. Orchestrator writes one entry per state change.

Sidebar lab avatar follow-up: added shared round 32px Avatar/Image/Fallback with mock initial N,
centered alongside truncating identity text. Focused typecheck/lint and existing Chromium menu
checks pass; final-switcher.png refreshed and visually inspected. Local commit only; no push.

## Waiting on human
- [ ] Hopper (used by REA) is stuck on a dialog since 13:32; REA `close_binary` returns cleanup_incomplete.
      Please dismiss/quit Hopper. Not blocking product work.
- [ ] **Sidecar real-capture test (2.3)** — needs you at the Mac, ~10 min. Steps in
      `native/oat-audio/README.md` + Design notes of `docs/tasks/2.3-oat-audio-sidecar.md`:
      `cd native/oat-audio && swift build -c release && .build/release/oat-audio capture --duration 15 | node scripts/check-frames.mjs`
      with a call/video playing on speakers; grant Microphone + System Audio Recording when prompted. Check:
      both sources present, speaker echo removed from mic (AEC), call audio not ducked, AirPods/Bluetooth
      rate switch (`format_changed` event) handled. NOTE: since 7.1 the binary embeds an Info.plist (mic,
      system-audio, calendar usage strings) — run this capture test on a build that includes 7.1.
- [ ] **Calendar access test (7.1)** — `cd native/oat-audio && .build/release/oat-audio calendar request-access`
      (grant), then `calendar status`, `calendar events --from <today> --to <+7d>` and `calendar watch`
      (edit an event in Calendar.app → a `changed` line appears). Steps in `docs/tasks/7.1-calendar.md`.
- [ ] **Mic-apps detection test (7.2)** — first real `oat-audio mic-apps watch` (README "Mic apps"): join a Zoom/
      Meet/Teams call and confirm the app appears/disappears and no permission prompt is shown; note any
      unrecognised bundle ids.
- [ ] **Try the whole app end to end (dev stack, ~20 min)** — `pnpm i && pnpm dev:up && pnpm dev`, open
      http://localhost:3000 (sign in via Mailpit http://localhost:18025) and the desktop app; record a real call
      (needs the permission tests above), enhance, chat, share. Mock AI/STT output is placeholder text by design
      (D-13) until real keys are set (9.6). Report anything odd as a LOG entry or IDEAS item.
- [ ] **Decisions to confirm (agent-made, reversible)**: D-18 (private folders/no cross-workspace moves), D-23
      (origin rule), D-24 (multi-part audio), D-26 (enhance), D-27 (assistant history after access loss),
      D-28/D-30 (local store, per-account audio), D-29 (eve for durable pipelines, rc pinned), D-31 (calendar
      event keys). All in `docs/DECISIONS.md`; tell the factory if any should change.
- [ ] **9.6 Production infra + real keys** (human checkpoint): Neon Postgres, Vercel project link + deploys,
      AI Gateway key (`AI_GATEWAY_API_KEY`), Deepgram (`DEEPGRAM_API_KEY`), Google OAuth client (sign-in +
      calendar), Notion OAuth app, email provider (SMTP/Resend), Redis (Upstash), BETTER_AUTH_SECRET(S),
      service token for agents; eve prod world (D-29 says deferred — decide Vercel Workflow vs worker fallback).
      Then run the real-model eval quality tier (`pnpm --filter @oat/ai eval -- --model real`) to set baselines.
- [ ] **9.1 Signing/notarization/auto-update** (Apple Developer account needed): bundle `oat-audio` with
      entitlements (audio-input, calendars), declare `oat://` scheme, ship THIRD_PARTY_NOTICES.md, bake prod URL.
- [ ] **9.5 One week of real use + sign-off.**

## Entries
- 2026-11-14 · setup · Docs written: CLAUDE.md, SPEC, PLAN, FACTORY, IDEAS, DECISIONS. Initial Granola
  recon (bundle listing + package.json) in `research/granola/FINDINGS.md`. Next: M0 (needs 0.1) and M1.1 in parallel.
- 2026-11-14 · decision · D-10: audio kept in local archive (never synced). Added PLAN 2.8, 3.7, 3.8; SPEC updated.
- 2026-11-14 · decision · Human answered pre-run questions: local git only (D-12), M0 research approved,
  defaults accepted (D-7/8/9 accepted, D-14), mocks-only dev AI (D-13). Containerised offline dev adopted (D-11).
  PLAN updated: new 1.10 dev env, 🧑 reduced to real-credential/real-device steps, prod infra moved to 9.6.
  FACTORY §9 standard briefs added. Starting autonomous orchestrator run.
- 2026-11-14 · ops · Mac slept mid-run (two researchers died, reviewer stalled ~3h). `caffeinate -dims` now
  holds idle sleep for the run; lid-close sleep on battery can still interrupt — keep the lid open / on power.
- 2026-11-14 · 1.1 · implemented + verified by orchestrator (all gates green on clean install); review =
  changes (vitest .tsx globs, turbo strict-env passThroughEnv) → back to implementer.
- 2026-11-14 · 1.1 · shipped: monorepo skeleton (pnpm catalog, turbo, TS-source packages D-15) squash-merged to main.
- 2026-11-14 · 0.1/0.2 · done: REA healthy; bundle map in research/granola/bundle-map.md (one renderer w/ hash routes, 14 utility processes around native addons, typed preload bridge w/ sender checks, TipTap+Yjs renderer).
- 2026-11-14 · 0.3 · done: audio-path.md (Chromium capture in renderer, 16 kHz PCM 100 ms blocks, Deepgram WS per source w/ short-lived tokens, 120 s replay buffer, no audio stored). → D-17; 2.3 gets AEC requirement.
- 2026-11-14 · 0.5 · done: storage-sync.md (SQLCipher DB in worker, 5 sync mechanisms: LWW doc rows, change-log, trigger-driven outbox w/ versioned acks, append-only transcript chunks, Yjs bodies; WS = invalidation only). Note: researcher ran bundled migration DDL on an empty in-memory SQLite to derive schema — no user data/network; acceptable but at the edge of 'static only'. Adopt trigger-driven outbox for 2.6/3.5.
- 2026-11-14 · 0.4 · done: detection.md (primary trigger = known meeting app holding mic input via Core Audio process list @1 Hz; calendar only names the meeting; EventKit change-notification driven; auto-stop heuristics). Feeds 7.1/7.2. REA/Hopper session still stuck (human).
- 2026-11-14 · 0.6 · done: enhance-chat.md (server-held prompts w/ variable bags; enhance = idempotent server job + resumable SSE into a separate AI panel; mine-vs-AI by text matching; citations per line, no timestamp jump). Oat: origin attr in TipTap JSON, resumable job, keep original for undo, segment-exact citations.
- 2026-11-14 · 0.7 · M0 complete: research/granola/ARCHITECTURE.md. Adopted its suggestions as D-19 (sync), D-20 (enhancement model), D-21 (detection), D-18 (folders, from 1.7 review); PLAN updated (1.8, 2.6, 2.9 new, 3.5, 3.6, 4.3–4.5, 6.2, 6.3, 7.1, 7.2, 7.5 new); SPEC §5–7 updated.
- 2026-11-14 · 1.10 · shipped: containerised dev env (compose, mocks, testkit, DEV.md) (squash-merged).
- 2026-11-14 · 1.3 · shipped: UI tokens/theme/components/gallery (squash-merged; catalog conflict resolved).
- 2026-11-14 · 1.7 · shipped: core domain types + permissions (D-18) (squash-merged).
- 2026-11-14 · 2.3 · shipped: oat-audio Swift sidecar (synthetic-verified; real capture = human checkpoint) (squash-merged).
- 2026-11-14 · 2.1 · shipped: AudioSource + FileSource + say-generated fixtures (squash-merged).
- 2026-11-14 · 4.1 · shipped: packages/ai provider factory + mock LLM/embeddings (squash-merged).
- 2026-11-14 · 4.1 · post-merge: pnpm dev:build from main; @oat/ai test:int 11/11 passed (container acceptance test no longer skipped). Shared stack now serves /llm.
- 2026-11-14 · 1.5 · shipped: Drizzle schema, migrations, triggers (D-22), seed (squash-merged).
- 2026-11-14 · 1.5 · note for 3.5 (from re-review): a long/idle transaction stalls all pulls (xmin) — add statement/idle timeouts + monitoring; pulls must apply read permissions and emit deletes on access loss; joining a workspace needs a full fetch.
- 2026-11-14 · 1.4 · shipped: Next.js web shell + app layout (squash-merged).
- 2026-11-14 · 1.2 · shipped: pnpm run ci + GitHub Actions workflow (squash-merged).
- 2026-11-14 · 1.2 · post-merge: full `pnpm run ci` on main = ok in 41.7 s (format, actionlint, typecheck, lint, test, stack, migrate, test:int, web e2e, swift build/test/synthetic). This is now the gate.
- 2026-11-14 · 2.4 · shipped: SidecarSource + RecordingController (squash-merged).
- 2026-11-14 · 3.1 · shipped: TipTap block editor (@oat/editor) (squash-merged).
- 2026-11-14 · 2.2 · shipped: SttProvider, Fake, Deepgram adapter + Deepgram-compatible mock (squash-merged).
- 2026-11-14 · 4.2 · shipped: eval harness + 5 fixture meetings (squash-merged).
- 2026-11-14 · 1.9 · shipped: web Dockerfile + compose app profile (squash-merged).
- 2026-11-14 · 2.8 · shipped: local Ogg Opus audio archive (multi-part, crash recovery) (squash-merged).
- 2026-11-14 · 7.1 · shipped: calendar via sidecar EventKit + CalendarSource (fixture-verified) (squash-merged).
- 2026-11-14 · 3.2 · shipped: TipTap JSON <-> Markdown (injection-safe) (squash-merged).
- 2026-11-14 · 1.6 · shipped: Better Auth: magic link + Google (mock), workspaces, personal workspace (squash-merged).
- 2026-11-14 · 7.2 · shipped: meeting detection: sidecar mic-apps + pure rules (fixture-verified) (squash-merged).
- 2026-11-14 · 3.3 · shipped: documents & folders: API, live sidebar tree, document page w/ autosave (squash-merged).
- 2026-11-14 · 1.8 · shipped: Electron desktop shell, typed bridge, deep-link auth (squash-merged).
- 2026-11-14 · flake · @oat/audio opus-archive.test.ts:87 failed once under full-CI load (passes alone). Watch; investigate if it recurs.
- 2026-11-14 · 7.4 · shipped: Google Calendar: connect-only OAuth, gcal mock, normaliser parity, Upcoming on Home (squash-merged).
- 2026-11-14 · 5.1 · shipped: team workspaces: settings, members, roles, invites (+5.2) (squash-merged).
- 2026-11-14 · 4.3 · shipped: templates (5 built-ins), editor, buildMeetingContext (injection-hardened) (squash-merged).
- 2026-11-14 · flake · web e2e failed once on main right after 4.3 merge; immediate rerun 59/59 green. Likely load from parallel agent e2e runs. Watch.
- 2026-11-14 · 5.3 · shipped: document sharing + public read-only viewer (+5.4, route-coverage CI check) (squash-merged).
- 2026-11-14 · todo · 5.3: verify the share page CSP in a production build (next build && next start) in a browser — part of 9.3 design pass / 9.4.
- 2026-11-14 · 3.6 · shipped: full-text search (Postgres FTS, ⌘K + /search) (squash-merged).
- 2026-11-14 · 3.6 · search perf test is opt-in (`pnpm --filter @oat/db test:perf`) — run it in 9.3/9.4.
- 2026-11-14 · 6.1 · shipped: chunking + embeddings + change_log-driven indexing queue + searchChunks (squash-merged).
- 2026-11-14 · 5.5 · shipped: authz audit: every route/action/auth endpoint covered (squash-merged).
- 2026-11-14 · 2.5 · shipped: desktop recording + live transcript panel (real pipeline, FileSource in dev) (squash-merged).
- 2026-11-14 · flake · @oat/desktop e2e failed once after 2.5's main merge (not captured), then 3/3 green. Watch.
- 2026-11-14 · 8.1 · shipped: Notion integration: OAuth connect, target picker, send/update (mocked in dev) (squash-merged).
- 2026-11-14 · 4.4 · shipped: enhance pipeline: prompt, origin matching, resumable server job + SSE, editor streaming (squash-merged).
- 2026-11-14 · ops · e2e failures on main after 4.4 merge traced to CPU contention (load avg 35 on 14 cores; 5+ agents running full CI). documents.spec passes 8/8 alone. Orchestrator back to ≤3 concurrent implementers; ci-flakes task hardening timeouts/workers.
- 2026-11-14 · 6.2 · shipped: assistant tools + chat API (AI SDK tool loop, citations validated, proposals need approval) (+6.3) (squash-merged).
- 2026-11-14 · ci-flakes · done on `task/ci-flakes`: root causes = clicks before hydration, 5 s expect vs `next dev` compiles under load, sign-in URL race, archive queue < fixture in opus test. Desktop e2e 60/60 (10×), web 124/124 (3×), `pnpm run ci` 2/2 green under load. See docs/tasks/ci-flakes.md.
- 2026-11-14 · ci-flakes · shipped: CI reliability: hydration-gated clicks, load-scaled timeouts, desktop deep-link polling, opus queue (squash-merged).
- 2026-11-14 · 2.6 · shipped: desktop local store (node:sqlite) + outbox sync push/pull (D-19/D-28) (squash-merged).
- 2026-11-14 · 4.5 · shipped: regenerate, versions/restore/undo (snapshots — never lose text), About me profile (+4.6) (squash-merged).
- 2026-11-14 · 6.4 · shipped: chat UI: note side panel, /assistant, citation chips, proposal diff cards, deep-link reader (squash-merged).
- 2026-11-14 · 6.5 · shipped: assistant evals (21 chat fixtures: grounding, citations, abstention, injection, permissions) + speaker-label fix (squash-merged).
- 2026-11-14 · flake · one e2e failure on main after 6.5 merge (packages/ai-only change); next 2 runs green (web 53/53, desktop 7/7). Residual flake rate low; revisit in 9.4 if it recurs.
- 2026-11-14 · 8.4 · shipped: action items: taskItem owner/due, enhance mapping, action_item index, My tasks (squash-merged).
- 2026-11-15 · 3.5 · shipped: sync complete: lost-ack hashing + receipts, conflicted copies UX, SSE invalidation, backfill, xmin timeouts, desktop FTS5 (squash-merged).
- 2026-11-15 · 8.2 · shipped: eve evaluation + post-meeting spike (D-29) (squash-merged).
- 2026-11-15 · 3.4 · shipped: meeting note view (desktop live + web), shared packages/meeting-ui, participants API (squash-merged).
- 2026-11-15 · flake · assistant.spec sheet-Escape still fails occasionally in full runs (passes alone 6/6). Fold into 9.3 design pass: make Escape close the sheet even when a tooltip is open, or remove tooltips inside the sheet.
- 2026-11-15 · 3.8 · shipped: desktop storage settings: size, delete audio, Show in Finder, retention sweeper (D-30 per-account) (squash-merged).
- 2026-11-15 · flake-fix · root cause of recurring web e2e 429s: per-IP rate-limit counters (share page 120/min on 127.0.0.1) shared across parallel e2e servers via the one dev Redis. Added OAT_RATE_LIMIT_NAMESPACE (unique per e2e server).
- 2026-11-15 · 8.3 · shipped: post-meeting pipeline on eve (D-29): trigger, settings, run log, status/retry, @oat/services layering (squash-merged).
- 2026-11-15 · 3.7 · shipped: desktop audio playback synced to transcript (oat-audio:// WAV-on-the-fly, multi-part seek, highlight) (squash-merged).
- 2026-11-15 · 7.3 · shipped: calendar → meeting notes (desktop Upcoming, detection prompt wiring, web Start notes) + D-31 (squash-merged).
- 2026-11-15 · 9.3 · web design pass → review on `task/9.3-design-pass-web`: sweep + axe e2e, 22-item punch list in the task file; LOG earmarks done (sheet-Escape flake, share CSP in a prod build via `e2e:prod`, web Scheduled/Join line, search perf run). Tickets for 9.3b: editor task-checkbox target size, anchor the assistant button to the note column, doc header overflow menu; 9.4: search snippet list markers.
- 2026-11-15 · 9.3 · shipped: design pass (web + shared UI): 22-item punch list, axe-clean routes, Escape fix, prod CSP check (squash-merged).
- 2026-11-15 · 2.7 · shipped: recording resilience: startup crash recovery, STT gap detection, archive backfill via batch STT (+2.9) (squash-merged).
- 2026-11-15 · 7.5 · shipped: auto-stop (rules + undo + prompt) and auto-enhance grace period (squash-merged).
- 2026-11-15 · follow-up · 7.5: in back-to-back meetings in the same app, meeting B isn't prompted after A's note auto-stops (detection D-21 treats the app as already 'in a meeting'). Needs a small D-21 change; candidate for after human review.
- 2026-11-15 · 9.4 · shipped: end-to-end acceptance journey + fresh-clone proof + CI step (squash-merged).
- 2026-11-15 · 9.4 · AUTONOMOUS TARGET MET (pending 9.2/9.3b + 3.9): acceptance journey passes on the compose stack and from a fresh clone; see docs/tasks/9.4-acceptance.md.

## 2026-11-15 06:40 — orchestrator
- 9.2 + 9.3b implementer handed back (branch task/9.2-onboarding, ci ok; 16/19 punch-list items fixed, 2 deferred, 1 partial). Fresh reviewer spawned.
- 3.9 implementer started in parallel, branched from task/9.2-onboarding (will re-merge main once 9.2 lands).
- 2026-11-15 · 9.2 · shipped: desktop onboarding + 9.3b desktop design pass (squash-merged).
- 9.3b shipped with 9.2 (same squash 8f3c91b). Reviewer non-blocking notes (follow-ups, not blocking): calendar "Allow" while status "unknown" is a no-op; "Ask about this note" one-frame jump (useLayoutEffect); reopened Setup shows previous test-recording result; e2e permission guard in desktop index.ts lacks a unit test.
- Waiting on human (added): run the real macOS "Allow" prompts in onboarding on a packaged build (steps in docs/tasks/9.2-onboarding.md → Verification).
- 2026-11-15 06:35 · post-merge full `pnpm run ci` on main after 9.2/9.3b → ci: ok.
- 2026-11-15 · 3.9 · shipped: desktop workspace switcher — record meetings into team workspaces (squash-merged).

## 2026-11-15 07:26 — orchestrator: AUTONOMOUS RUN COMPLETE
- All agent-doable tasks in PLAN.md are done and merged to local `main` (last: 9.2+9.3b 8f3c91b, 3.9 1e10097). Final full `pnpm run ci` on main (82b216b) → **ci: ok** (format, lint, typecheck, unit, int, web+desktop e2e, v1 acceptance journey incl. team-workspace step, swift build/test/synthetic).
- Remaining unticked tasks are human-only: 9.1 (signing/notarization/auto-update), 9.6 (prod infra + real keys), 9.5 (prod deploy + a week of real use).
- Non-blocking review follow-ups were moved to docs/IDEAS.md ("Follow-ups from the autonomous run").
- Next for the human: see "Waiting on human" above (try the app end to end via docs/DEV.md; real-permission checks for sidecar/calendar/mic-apps/onboarding; confirm D-18..D-31; then 9.6 → 9.5).

## 2026-11-18 · human-requested · agent workflow generalised
- `docs/FACTORY.md` moved to `.agent/FACTORY.md` and made tool-agnostic (no Claude Code assumptions: §6 "running long sessions", §8 REA client, §9 briefs now generic). Reusable procedures extracted to `.agent/skills/` (`task-file`, `subagent-briefs`, `rea-research`) as SKILL.md files.
- New root `AGENTS.md` is the entry point for every agent tool (same content as the old `CLAUDE.md`, updated paths); `CLAUDE.md` is now a thin pointer holding only Claude Code specifics (`/loop`, `isolation: worktree`, REA `--client claude_code`). `apps/web/AGENTS.md` (Next.js-managed) unchanged.
- References updated: README, PLAN §rules, research/granola ARCHITECTURE + FINDINGS; `.agent/` added to .prettierignore and .dockerignore.
- 2026-11-18 · ci · GitHub Actions: first run on main failed (swift: setup-node pnpm cache without pnpm; checks: unit property-test timeout + backfill int tolerance on a 4-vCPU runner). Sped up: no Playwright `--with-deps` apt step (~9 min), turbo cache, caches saved on failure. PR run 2 flaked other timing tests (audio archive, post-meeting Workflow status race): vitest steps now cap turbo concurrency at cores/2, post-meeting test waits for the Workflow run to settle. Run 3: more 5 s unit timeouts, web e2e element waits, a Swift debounce test (macOS job ran tests for the first time): CI env scales vitest (x3) and Playwright (x2) timeouts; debounce delay widened.

## 2026-11-19 — human-requested ziiz foundation

- Replaced the shared UI component sources with the ziiz registry (all except chart and carousel), added Base UI, Tabler and registry dependencies, and installed ziiz 0.1.1 through the catalog.
- Imported the supplied oat palette after ziiz and before the shadcn slot bridge. Exposed the complete brand scale and retained compatibility aliases for existing app/editor consumers.
- Self-hosted UI and mono fonts; retained Newsreader for editor blockquotes. Current typography: D-33.
- Migrated render composition, menu groups and activation, Select label metadata, array-valued toggle groups and popup focus restoration without app redesign.
- Verification and screenshot evidence: docs/tasks/ui-foundation.md.
- Final fast CI green; web, desktop and gallery production builds pass. Light/dark gallery screenshots verified. Full integration tests pass; web E2E is blocked before app startup by the VM's missing pgvector extension. Editor E2E passes after installing the missing local Chromium binary; macOS-only checks are skipped on Linux.

### PR 3 CI remediation

- Fixed text contrast, Tabs activation, sidebar target size, Select indicator text, tooltip semantics, and Base UI-compatible E2E assertions. The human approved the light gray-900 AA deviation, preserving chroma and hue.
- Reproduced the DB pagination readiness race against main with held transactions and replaced its row-count wait with a specific-folder visibility wait. Main's green Linux log also contains the identical enhance heading failure marked flaky; warm the SSE route before generation instead of weakening the streaming assertions.
- UI tests, DB integration, both-theme axe and the targeted web browser suite pass locally with the repository environment loaded. Final enhance-only browser check passes (`4 passed (44.5s)`); PR CI remains in progress. Evidence and limitations are in `docs/tasks/ui-foundation.md`.
- Latest PR run after `4663a6b`: web 63 passed, editor 16 passed, DB integration 51 passed; Swift and review passed. Linux fails only the unchanged desktop backfill boundary assertion (`16600 <= 16000`). Identical failure reproduced on untouched main with 100ms mock-outage control latency; normal main focused test passes. Escalated for approval of a test-only observed-outage timing anchor; no desktop edits or empty CI retries made. Detailed evidence and isolated light/dark visual checks are in the task file.
- Human approved the test-only backfill fix: start-boundary assertions now use observed audio time at the outage-control acknowledgement, preserving all tolerances and no-loss checks. Normal and 100ms-delayed focused integration cases each pass; desktop lint/typecheck pass. Committing the pending investigation evidence with the fix and continuing PR 3 CI.
- PR 3 source commit `acd50e7` is green: Linux `135856733308`, Swift `135856733932` and Devin Review all passed (`3 passed, 0 failed, 0 pending`). Foundation CI remediation complete; task file closed with no additional source changes.

## 2026-11-19 — ziiz overhaul: desktop renderer

- Renderer moved onto ziiz ramp, type roles, Tabler icons and registry components; optimistic workspace switch and settings saves now roll back on failure; skeletons match the loaded layout; ⌘/Ctrl+N and Esc shortcuts added. [task](tasks/ui-desktop.md)
- Fast CI green except actionlint (Docker Hub 429). Desktop e2e is macOS-only and GitHub CI doesn't run it; run it on a Mac before merging.

## 2026-11-19 — ziiz final pass, part 1

- Home now uses ziiz Item/Empty, ramp colors, type roles and Tabler icons; removes redundant sharing metadata and matches loading rows to the calendar/recent-document layout. Gallery demonstrates eleven ramps, all 31 roles and floating materials. Sonner uses ramp variables and the modal material. [task](tasks/ui-final-pass.md)
- Removed only the UI Lucide dev dependency: the web dependency is still needed by excluded PR #5 files. Editor, meeting-ui, document routes and components, the catalog and bridge import are unchanged.
- Fast CI (including actionlint) and gallery build pass; six new tests pass. Light/dark ramp and toast screenshots checked. Home is not visually verified; full integration/E2E and independent review were not run in this part.


### Ziiz overhaul — document & meeting surfaces (PR 5)

- Migrated `components/{page,document/**,meeting/**,pipeline/**}`, `d/[docId]` page + skeleton, `packages/editor/src/react/**` (+ `styles.css` var map to `--ds-*`) and `packages/meeting-ui/**` to ziiz ramp/type roles, Tabler icons and registry components (`Empty`, `Alert`, `AlertDialog`, `Item`, `Field`, `RadioGroup`, `ButtonGroup`, `Spinner`, `Kbd`, `material-menu`). meeting-ui public API unchanged.
- Optimistic share access/transcript changes (writes serialized, rollback + toast; e2e `sharing.spec.ts`), optimistic attendee removal (unit test).
- `ci --fast`: format/typecheck/lint/test pass; actionlint skipped locally by Docker Hub 429. Screenshots via `design-sweep` with `env -u DATABASE_URL` (the VM shell exports an unrelated `DATABASE_URL`).

## 2026-11-19 — ziiz final pass, part 2

- Merged PR #5/main (`c697c97`) into the final-pass branch; retained both LOG histories. Removed the shadcn bridge import, unused destructive slots, final playground aliases/raw typography and last Lucide dependency/catalog/lock entries. Added repo-wide source regression guards and targeted light/dark route screenshot coverage. [task](tasks/ui-final-pass.md)
- Fast CI fully green (`ci: ok`); web, desktop and gallery production builds passed. All three built CSS outputs have zero bridge-variable references and no missing ramp variables.
- Local compose smoke/a11y/surface Playwright checks: **17 passed (2.2m)**. Visually checked Home, a populated document and Settings in both themes; screenshots and detailed evidence in the task file. Nothing remains unmigrated in the requested scope.

## 2026-11-20 — Desktop/web shell unification

- Shared NoteColumn (44rem) and transcript panel dimensions (360/280/600); desktop now uses the web's ziiz sidebar structure, search dialog, compact user menu and draggable inset toolbar. Preserved recording, upcoming events, local search/conflicts and onboarding; no main-process/IPC/Swift changes. [task](tasks/unify-shell.md)
- Fast CI green (`ci: ok`), desktop/web production builds passed; four new renderer tests and shared geometry coverage. Updated desktop E2E interactions for the dropdown/dialog arrangement.
- Compose-backed web light capture: **2 passed (42.3s)**. Inspected built-renderer desktop light/dark and web meeting screenshots at `/home/ubuntu/shell-{desktop-light,desktop-dark,web-light}.png`; aligned columns and intact surfaces. Desktop uses stubbed IPC; native macOS chrome, real capture and desktop E2E remain unverified on Linux.

- Follow-up: New meeting note now matches web's brand-text SidebarMenuButton rather than a filled button; both primary actions use SidebarMenuBadge/Kbd shortcuts. Recording handlers and pending/disabled behavior retained. Fast CI green (`ci: ok`, 35.1s); rebuilt desktop and refreshed/inspected the light screenshot (`errors: []`). [evidence](tasks/unify-shell.md#follow-up--sidebar-action-parity)

- PR #10 review: keep plain-page local-search results read-only instead of opening them in MeetingView. Added a mixed page/meeting navigation regression test; focused shell tests **5 passed**. [task](tasks/unify-shell.md#pr-10-review-fixes)
- PR #10 review: global search now respects editor-consumed Command-K/Control-K. Verified editor-target bubble handling precedes window bubble handling and added tests for both consumed/unhandled events. Fast CI after both review fixes: **ci: ok** (34.8s), including **7 passing shell tests**. [task](tasks/unify-shell.md#pr-10-review-fixes)

## 2026-11-20 — Web recording step A

- Human approved browser mic/shared-tab recording (D-32), extending local-only audio policy without changing desktop capture. Step A covers capture/STT/transcript sync; OPFS archive/playback is step B. [task](tasks/web-recording.md)
- Step A complete: browser-safe Deepgram stream with token refresh and paced replay; AudioWorklet mic/optional tab capture; retrying cookie-authenticated transcript sync; ziiz recording controls, optimistic transcript and navigation-safe session banner. No desktop capture/IPC changes. Fast CI **ci: ok** (31.1s, 11 new unit tests), production web build successful, fake-mic/mock-STT E2E **2 passed (45.0s)**; inspected `/home/ubuntu/web-rec-light.png`. Real shared-tab UI and real providers remain unverified; OPFS archive/playback remains step B.
- Review fixes + step B complete: header-row recording controls, quiet healthy sync, stable interim/desktop-buffer parity coverage (tiny bubbles are genuine mock finals); incremental local OPFS Opus/WebM parts and metadata, neutral shared playback UI with unchanged desktop IPC adapter, web clock/segment seeking and confirmed optimistic local deletion. Fast CI **ci: ok**, web/desktop production builds successful, extended fake-mic recording E2E **2 passed (43.9s)** including playback progress, part resume, segment seek, restart and persistent deletion. Inspected `/home/ubuntu/web-rec-light.png` and `/home/ubuntu/web-play-{light,dark}.png`. Real tab/dual-source audio, other browsers and real providers remain unverified. [task](tasks/web-recording.md)
- Header/player polish: History and Notion always live in More actions; Enhance/Regenerate and Share stay on one row, with pipeline status beside the header metadata. Shared playback hides Me/Them/Both unless both sources exist. Added shared source-availability coverage and updated History/Notion selectors. Fast CI **ci: ok**; recording, meeting, History and Notion E2Es **7 passed (1.2m)**. Refreshed and inspected `/home/ubuntu/web-play-light.png` in Regenerate state. [task](tasks/web-recording.md)
- PR 11 review: account-scoped OPFS and URL cleanup; capture teardown on sign-out, shell unmount and identity changes; integer-microsecond STT replay trimming with bounded finish; non-persistent playback source fallback; held Web Locks and recent-device rejection. Unit regressions and real second-tab rejection added. Fast CI **ci: ok**; browser recording E2E **2 passed**, including continued first-tab capture, playback, seek and deletion. No native recording/IPC changes. [task](tasks/web-recording.md)
- PR 11 CI follow-up: the pipeline E2E now opens overflow before checking Notion. The overflow tree keeps its open state while History arrives; a gated-versions browser check verifies this without timing sleeps. Final fast CI **ci: ok** (30.4s); recording, History, pipeline and Notion E2Es **5 passed (1.2m)**. Remote checks are watched after the combined push. [task](tasks/web-recording.md)
- PR 11 round 2: stale captures append existing audio and resume after saved segment/part ends; failed session writes persist in account-keyed outboxes and retry on that account's shell load; teardown finishes STT before sync/close; premature finishing disconnects reconnect/drain under one deadline. A cancelled restore cannot shrink a prior audio part. Fast CI **ci: ok** (26.4s), recording E2E **2 passed (42.1s)**, meeting API integration **6 passed**. Initial typecheck caught an incomplete Storage test fake; completed it. Final remote check evidence: `/home/ubuntu/oat-pr11-ci-status.md`. [task](tasks/web-recording.md)
- PR 11 recovery review at `7e529ac`: saved batches now reject recovery after persisting unacknowledged entries, and account-owned recovery failures show a shell-level non-blocking sync warning with working Retry even before opening a note. Recovery errors are separate from the live queue's status; successful retry clears the warning. Automatic recovery runs once per identity initialization, preventing auth refreshes from racing a manual retry. Fast CI **ci: ok** (27.8s); recording + recovery E2Es **3 passed (42.1s)**. [task](tasks/web-recording.md)
- PR 11 CI escalation at pushed `f2b07e9`: Linux failed; Swift and Review passed. Downloaded CI traces: dark search snippets fail axe contrast at 4.1:1; independently reproduced on `origin/main` (`6b4c68d`) after waiting for indexing. Templates encountered sync-events 429s, then dirty retry state; exact quota cause remains unverified. Existing failing specs pass locally on both branches; full base web suite **64 passed, 17 skipped**. Stopped before unrelated search styling/sync-policy changes; lead scope decision required. [task](tasks/web-recording.md)
- Authorized PR 11 CI follow-up: primary-ramp highlight text with two-theme AA token test, fresh template identity per attempt, indexed-snippet readiness before axe, and runtime sync-event request-count assertions through capture/navigation/Retry. Sync subscriber and limiter are unchanged from main; recording/recovery add no sync EventSource, and runtime counts remain stable. CI 429s were the existing per-user sync-events quota under a shared test identity (`Retry-After: 30`); exact quota bucket is not recoverable from recorded bodies. No limiter relaxation. Fast CI **ci: ok** (63.0s); affected E2Es **7 passed, 1 skipped (1.5m)**. Remote checks watched after push. [task](tasks/web-recording.md)
- PR 11 Linux follow-up: contrast, template isolation and SSE-count checks passed remotely; recording replay assertion clicked during the transient pause between archive parts. CI trace establishes pause at 11,500 ms, automatic part-2 play at 11,700 ms, then test-induced pause; final archive end is 12,730 ms. Require native ended + final-part playhead before replay, retaining all playback assertions. Fast CI **ci: ok** (26.5s); recording E2E **2 passed (42.6s)**. No production playback changes. [task](tasks/web-recording.md)

## 2026-11-21 — UI redesign PR 1: typography

- D-33 records Geist Mono, regular Newsreader display titles and the clean-room calm-layout direction.
  Replaced the mono dependency and added shared display roles across web/desktop page and note titles;
  editor body remains Inter. Added gallery/unit coverage and two-theme browser checks, including empty
  titles and the missing-document page. Included `research/granola/ui-design.md` as requested.
- Web title/document/meeting E2Es: **13 passed (1.8m)**. Built desktop renderer and visually inspected
  web document/Home and desktop meeting/transcript at 1440×900 in both themes, under
  `/home/ubuntu/shots/pr1/`. Desktop uses the existing simulated bridge, not native Electron/audio.
- First fast CI passed format/actionlint/typecheck/lint; an unchanged editor Markdown property test
  timed out at 5000 ms (5658 ms elapsed) during concurrent browser tests. Without concurrent E2E load,
  fast CI passed all five gates (**ci: ok**, 33.1s), including **112 shared UI tests**. No editor test,
  timeout or CI changes. Review retained existing 20px metrics on error/empty/signing-in titles;
  typography E2E rerun **3 passed** (including auth setup), desktop rebuilt. No PR opened.
  [task](tasks/ui-type-geist-mono.md)

## 2026-11-21 — PR 1 typography feedback

- Human requested Inter headings, not serif display titles. Removed the display roles and restored
  previous Inter title roles/usages; kept Geist Mono and existing Newsreader editor blockquotes.
  Updated D-33, gallery and typography tests. The earlier serif screenshots are superseded.
  Fast CI **ci: ok** (52.1s); revised light/dark typography E2E **3 passed** (including auth setup).
  Product title files match their pre-PR 1 Inter sources. [task](tasks/ui-type-geist-mono.md)

## 2026-11-21 — CI fast gate (D-34)

- Human: Linux CI "takes forever", target < 3 min. Looked at 55 runs: 20 green, 14 red, 20 cancelled by newer pushes. A full run takes 11.7–17.2 min, and e2e (median 517 s) + test:int (202 s) are ~90 % of that. 8 of 14 failures were flakes (timing on the slow runner, test races), and 6 were real (lockfile, typecheck, and 4 e2e-only: axe contrast, specs broken by UI changes). [task](tasks/ci-fast-gate.md)
- PRs now run `fast`: format/actionlint/lint, typecheck and unit as 3 parallel jobs with per-job turbo caches. The full `pnpm run ci` runs on pushes to main and on demand. Run times in the task file.

## 2026-11-21 — UI redesign PR 2: shell

- Started from PR 1 on `devin/1795224212-calm-shell`. Borderless headers, primary note pills,
  search-field sidebar headers, icon footers and combined workspace/account menus; web action portal
  reserved for future page actions. Existing recording/toolbar/sync and workspace actions retained.
  Removed unused breadcrumb logic and updated its navigation assertions. Rebased onto PR 1 feedback
  commit 48b4708: headings stay Inter. Settings page content remains unchanged.
  Fast CI **ci: ok** (34.6s); web shell/navigation/workspaces/trash/templates/settings/search/tasks/axe
  **39 passed, 2 existing screenshot-only skips**; final two-theme calm-shell **3 passed** including auth
  setup. Desktop shell **10 tests passed**; renderer build passed (chunk-size advisory); built renderer
  axe **0 violations** in both themes, expanded/collapsed, with target-size/Tab/halo checks.
  Sixteen 1440×900 screenshots at `/home/ubuntu/shots/pr2/` use Inter headings; desktop bridge is
  simulated, not native/audio verification. Initial selector/link-role/tooltip typing failures fixed.
  Origin/main still does not contain PR 1 feedback commit 48b4708; main rebase remains pending.
  [task](tasks/ui-calm-shell.md)

## 2026-11-21 — UI redesign PR 3: settings

- Confirmed PR 2 rebase at f8f60da: local fast CI **ci: ok** (13.5s). Started
  `devin/1795225960-calm-settings` from PR 2. Shared Account/Workspace navigation, 640px content column,
  quiet rows and bottom danger actions. Web-managed sections have explicit desktop browser links;
  native Preferences/permissions, Recording and Storage stay native. Fast CI **ci: ok** (33.5s).
  Web settings/workspaces/calendar/Notion/pipeline/profile/smoke/typography/axe **24 passed** initially;
  stale profile selector fixed, focused profile + two-theme axe rerun **4 passed**. Desktop settings,
  shell, storage-format and configured web URL unit tests **26 passed**. Built renderer + six native
  axe scans passed; 20 light/dark 1440×900 screenshots under `/home/ubuntu/shots/pr3/` reviewed.
  Browser links retain browser session/workspace; no new native editing APIs. Native macOS/audio and
  browser launch unverified on Linux. Rebase onto refreshed PR 2 while it awaits merge.
  Rebased onto `f6be005`, keeping the CI-gate and shell LOG entries. Visual review then fixed the native
  sticky-nav offset on Storage; final local fast CI **ci: ok** (47.8s), refreshed six native screenshots
  and axe scans **0 violations**. Web settings remain visually unchanged by that renderer-only offset.
  [task](tasks/ui-calm-settings.md)

## 2026-11-21 — UI redesign PR 4: calm home and note surfaces

- Implemented web/native date-grouped borderless Home, optional Coming up, Inter title/metadata
  hierarchy, compact attendee-details popover, top-bar actions, quiet bottom controls and opt-in
  per-account transcript with Escape/close/focus return. Preserved recording, citations and resize.
- Branch `devin/1795226919-calm-note-surfaces` rebased onto merged PR 3/main `12ad11c`, including
  teamWorkspace Members-link gating. No PR opened; no separate PR #17 CI investigation was needed
  after the lead confirmed its merge.
- Fast CI **ci: ok**; 37 web e2e passed and the stale calendar attendee selector was fixed, with focused
  calendar **3 passed**. Desktop 417 tests / 54 files and shared meeting UI 34 tests / 5 files passed.
  Renderer built; existing chunk-size advisory only. Final gate log: ~/shots/pr4/ci-fast-release.log.
- Reviewed 18 light/dark 1440×900 screenshots under ~/shots/pr4/; captured-state axe **0 violations**.
  Fixed a selected desktop timestamp contrast issue caught in visual verification. Native bridge,
  recording and calendar are simulated on Linux; real macOS/audio/provider behavior is unverified.
  [task](tasks/ui-calm-note-surfaces.md)

## 2026-11-21 — PR 18 review fixes

- Starting HEAD confirmed `b04c9a2`. Separate fixes: desktop recording controls outside the transcript
  row (`3b57242`); sticky web recording feedback (`394747f`); pause web audio on transcript dismissal
  (`40a898a`). New structural and real-browser regressions cover the reported scenarios.
- Fast CI **ci: ok** (47.1s); related web e2e **13 passed (1.4m)**; renderer built (665ms). At 780px,
  sidebar expanded and transcript at its 600px maximum, native Pause/Stop remain unobscured/clickable.
  Mic-denial alert and Retry stay visible with the long note's title offscreen. Both screenshots
  reviewed under ~/shots/pr4/. See the [task](tasks/ui-calm-note-surfaces.md) for logs and limitations.

## 2026-11-21 — Calm auth, setup and dialogs (UI PR 5)

- Fresh main `015561c` → `devin/1795229369-calm-auth-dialogs`. Shared unboxed ~360px auth layout across
  web passwordless sign-in/verification/invitations and desktop auth/setup. Inter and Geist Mono stay.
  Quiet numbered setup steps, one primary action, unchanged permissions/skip/back/test recording.
- Dialogs share plain headers, ziiz modal materials and ghost cancels; sharing stays immediate-save
  with Done. Calm create/invite/share/search/trash and confirmation surfaces. D-35 records the layout
  and existing-auth-model decisions. No password reset or web onboarding state machine invented.
- Fast CI **ci: ok** (38.4s); desktop **425 passed / 55 files**; renderer built (745ms), existing chunk
  advisory only. Required web auth/workspace/sharing/a11y cases passed; initial combined suite had
  **20 passed, 1 skipped, 2 extra typography failures** (unchanged sr-only Home h1 weight mismatch on
  main). Additional desktop-sign-in/templates/versions **8 passed, 1 skipped**. Final sharing/search
  **7 passed, 1 skipped**, including a new palette axe regression. See the task for exact commands/logs.
- Personally reviewed **36 light/dark 1440×900 PNGs** in ~/shots/pr5/; all captured-state axe scans
  report **0 violations**. Review fixed squeezed calendar labels and a decorative listbox separator
  exposed to AT. Keyboard/focus, permission-error/loading and setup interaction coverage retained.
  Linux desktop evidence is simulated, not native Electron/macOS/audio verification. Browser desktop
  handoff has e2e coverage but no separate screenshot. [task](tasks/ui-calm-auth-dialogs.md)

## 2026-11-21 — PR5 follow-up: visible Home typography coverage

- Corrected the typography spec rather than styling Home's sr-only h1. PR4 intentionally removed the
  visible Home display heading; the spec now checks a visible note row for Inter/body weight 400 and
  keeps display-weight 450 checks on visible document/meeting/settings/not-found titles. No UI change.
- Typography Playwright **3 passed (56.9s)** including setup/light/dark. Fast-gate command/evidence:
  `pnpm run ci --fast`, `~/shots/pr5/ci-fast-typography-fix.log`.
  [task](tasks/ui-calm-auth-dialogs.md)
- 2026-11-21 · unified-workspaces · Human decided D-36: no personal workspace; join by invite/domain with a
  per-workspace join policy; Private + Shared inside a workspace; leavers lose access but can export. SPEC §4–6
  updated, task brief written (3 steps), added to PLAN M9. Nothing implemented yet.
  [task](tasks/unified-workspaces.md)
- 2026-11-21 · unified-workspaces · done on branch `task/unified-workspaces` (not pushed, not merged to `main`).
  Steps A (no workspace kind), B (join by domain/policy, requests) and C (Private + Shared, export on leave),
  each implemented, independently reviewed and verified; `task/e2e-calm-shell-specs` merged in. Final full
  `pnpm run ci` at 12abca9: `ci: ok`, every step pass. For the human: admin (not only owner) can open a
  workspace to a domain; lookalike workspaces are possible without DNS verification; desktop deletes unsynced
  local notes of a workspace after leaving; Home no longer offers "connect calendar"; the menu offers "Leave"
  to a workspace's sole owner. [task](tasks/unified-workspaces.md)
- 2026-11-21 · Graphite UI foundation · Synced the Ziiz registry and applied Graphite and default
  control shapes to web, desktop and shared meeting UI (D-37). Local fast gate passed and web
  Playwright finished with 87 passed and 17 skipped. Built the desktop renderer and captured
  light and dark web Appearance and desktop Storage evidence in
  [PR #22](https://github.com/nafisazizir/oat/pull/22). [task](tasks/graphite-ui-foundation.md)
- 2026-11-21 · API foundation (D-38), handoff 1 · Added REST parity for workspace/member/invite/join/calendar actions, shared server operations, DTOs/schemas and authorization integration coverage. Fast CI green; relevant integration tests 139 passed. Client package and desktop proxy remain for handoffs 2/3; independent review/verification pending. See docs/tasks/api-foundation.md.
- 2026-11-21 · API foundation (D-38), handoff 2 · Added private browser-safe @oat/client with typed feature namespaces, injectable fetch/bridge-ready transport, toFetch for AI SDK, typed errors, raw streams, SSE helpers and cancellation. Shared app-only contracts moved to services DTOs; route/method inventory protects coverage. Final fast CI: ci: ok; client unit tests 4 files/49 tests passed. Desktop authenticated proxy remains handoff 3; no UI wiring or packages/ui changes. See docs/tasks/api-foundation.md.
- 2026-11-21 · API foundation (D-38), handoff 3 · Added strict core API channels, main-owned authenticated text/JSON proxy, shared typed-client route inventory, ownership/lifecycle cancellation and renderer bridgeTransport/ready client exports. Token and sensitive headers stay in main; 401 uses existing session invalidation. Fast CI: ci: ok; desktop 58 files/499 tests, client 5 files/59 tests, core 15 files/489 tests, web integration 2 files/139 tests passed. settings:open-web retained but no longer needed for phase 2 API-backed settings. Text-only bridge cannot download ZIP exports; pre-header abort must wait for the returned stream id to cancel upstream (both documented). No UI wiring; independent review/verification pending. See docs/tasks/api-foundation.md.
- 2026-11-21 · Shared feature UI/search, step 1 · Extracted @oat/feature-ui provider, pluggable search sources, dialog/results UI and pure helpers; web now uses typed-client shared search. Added both host dependencies/styles and radius coverage. Package 27 tests, web 248 tests, vocabulary 16 tests, package typecheck/lint and web typecheck passed. Desktop runtime/local-source adapter, deep-link opening policy and visual verification remain; no commits/pushes. See docs/tasks/desktop-feature-search.md.
- 2026-11-21 · Shared feature UI/tasks, step 2 · Added controlled shared TasksView, list/update/assignees client hooks and retry-once helper; web page and editor consume them. Host Link adapter restores Next Link prefetching. Shared toolbar and row structures align loading/final layouts. Package 50 tests, web 242 tests, vocabulary 16 tests, package typecheck/lint and web typecheck passed. Visual verification and desktop runtime remain unchecked; no commits/pushes. See docs/tasks/desktop-feature-search.md.
- 2026-11-21 · Shared feature UI/assistant, step 3 · Extracted assistant threads, AI SDK session, markdown/citations, proposals, transcript reader and helpers into @oat/feature-ui/assistant. Typed client handles JSON; toFetch(host transport) streams chat with stop/abort cleanup. Web retains editor application/in-place citations through an injectable integration and binds page thread selection to URL. Package 93 tests, web 220 tests, vocabulary 16 tests, package typecheck/lint and web typecheck passed. No visual, desktop runtime or full CI verification; no commits/pushes. See docs/tasks/desktop-feature-search.md.
- 2026-11-22 · Shared feature UI/desktop, step 4 · Committed steps 1–3 locally as 3ed807e, then wired signed-in api/apiTransport provider, Sonner, shared palette/full search with local FTS + server fallback, Assistant/My tasks sidebar views and native cached-meeting navigation. Uncached documents temporarily open through main's configured web origin using validated document-relative external links. Preserved recording controls across feature views; added theme commands and renderer stream-cancellation coverage. Final desktop typecheck/lint pass, 60 files/511 tests; shared feature UI 8 files/93 tests; root `pnpm run ci --fast`: every step pass, `ci: ok` (58.9s). No visual or real Electron runtime checks, no push. Independent review pending. See docs/tasks/desktop-feature-search.md; full log /home/ubuntu/feature-ui-ci-fast.log.
- 2026-11-22 · Shared feature UI/verification, step 5 · Started healthy local stack; reused AI mock and extended Assistant/Tasks/Search command-menu e2e with light/dark WCAG 2.2 AA axe scans. Fixed selected conversation-date contrast and nested palette option/link semantics, including CommandItem asChild composition. Final e2e 11 passed/1 opt-in screenshot-only skip; search/tasks/chat route integration 3 files/33 tests passed. Shared feature UI 94 tests, UI component/vocabulary 36 tests, web 220 tests and desktop shell 16 tests passed; relevant typecheck/lint green. Built desktop renderer and verified fixture bridge SSE/chat, populated Tasks, offline palette and sidebar with no browser console/page errors. Captured 20 light/dark PNGs under /home/ubuntu/screens (not committed); scratch bridge at /home/ubuntu/feature-ui-scratch/desktop.mjs. Native Electron/OS bridge smoke and independent review remain pending; no step-5 commit or push. See docs/tasks/desktop-feature-search.md.
- 2026-11-21 · Desktop workspace parity, step 1 · Extracted @oat/workspace-ui host/routes/REST loader and shared sidebar/tree/trash/workspace dialogs; web now supplies Next navigation and theme/account/search slots. Shared tests: 4 files/32 passed. All fast CI steps pass (final split runs); web production build passes. Initial formatting issue fixed; Docker Hub actionlint pull rate limit resolved through the same pinned image on Google's mirror, no config changes. Visual/e2e checks and desktop/document/template wiring remain. No commit/push. See docs/tasks/desktop-workspace-parity.md.
- 2026-11-21 · Desktop workspace parity, step 2 · Step 1 committed locally as 8b08aee. Shared PageEditor/autosave, ShareDialog, FolderView/ShellFolderView and page primitives now serve web; web-only enhancement/history/pipeline/Notion/assistant/task/portal/keepalive behavior stays in its adapter. Removed moved implementations. Shared tests: 5 files/46 passed (14 new). Fast CI passed, then affected gates and web production build passed after final conflict-reload cleanup. UI visually unverified; e2e/axe not run. Desktop integration/templates and desktop share-link origin remain later work. Step 2 committed locally; nothing pushed. See docs/tasks/desktop-workspace-parity.md.
- 2026-11-22 · Desktop workspace parity, step 3 · Added host appOrigin for copied share links and extracted templates gallery/new/detail/editor/preview/icon/delete/duplicate plus the reusable Enhance/Regenerate template picker. Web pages remain server-loaded adapters; gallery gets calm flat-card styling. Browser bundling @oat/ai/templates confirmed no external runtime imports. Fast CI and web build passed; final affected gates passed after correcting a new accessible-name assertion to the original adjacent-span name. Shared suite: 6 files/62 passed. UI visually unverified; e2e/axe not run. Local commit only; desktop integration remains. See docs/tasks/desktop-workspace-parity.md.
- 2026-11-22 · Desktop workspace parity, step 4 · Desktop now provides the workspace host, observed API status/public origin, REST shell data plus local meeting notes, shared sidebar and document/folder/template routes. Existing local search, recording/start shortcuts, onboarding, settings, conflicts and sync remain; recording controls stay available on server-only routes. Public origin added to existing app:info, no new channel. Workspace REST switches reconcile the local recording target through existing sync/workspace IPC. Shared trash/share gain offline states; ZIP export is web-only with a desktop notice. C3 surfaces and Join are placeholders. Initial fast CI exposed unstable Link identity and a missing meeting-route hint for search hits absent from the roster; fixed and final affected gates passed. Desktop 59 files/513 tests; shared 6 files/63 tests. Desktop production build passed with a large-chunk warning. UI visually unverified; e2e/axe not run. Local commit only; nothing pushed. See docs/tasks/desktop-workspace-parity.md.
- 2026-11-22 · Desktop workspace parity, step 5 · Captured/inspected 12 built-renderer Chromium desktop surfaces and 3 real-stack web comparison surfaces at 1280×800 in /home/ubuntu/evidence/c2; both capture console logs report errors: []. Fixed offline workspace count/icon fallback (cached 4 members no longer becomes 1; local roles remain authoritative), added regression coverage and re-captured. Web documents/private-shared/sharing/templates/workspaces/a11y specs: 24 passed, 1 skipped (existing screenshot-only dark editor), 0 failed; route/sidebar/leave axe passed in both themes. Initial setup failed only because Playwright Chromium was missing; installed through the project's Playwright and reran. Final affected CI: ci: ok; desktop 59 files/514 tests. Rebuilt desktop successfully (existing size warning). Native macOS/Electron recording/window chrome not tested; C3/Join remain the explicitly allowed placeholders. Local fix commit only; no push. See docs/tasks/desktop-workspace-parity.md.
- 2026-11-21 · C1 settings parity · Shared Graphite settings panels now render in web routes and inside desktop. Replaced the web-settings redirect bridge with file-save ZIP export and system-browser provider consent. Focused Playwright: 9 passed, including settings axe in both themes; authorization: 130 passed. 26 screenshots under `/home/ubuntu/screens/settings/`; macOS Electron e2e and independent review pending. See [task](tasks/settings-parity.md).
- 2026-11-22 · Shared feature UI/settings integration merge · Committed STEP 5 locally as 19ad04d, fetched and merged origin/devin/1795304500-parity-integration at 0f9060e (PR #24). Kept in-app settings/export/connect IPC, the incoming shared ThemeProvider/root Toaster, and all Assistant/Tasks/Search navigation with recording controls. Removed duplicate feature Toaster and superseded desktop theme helper; palette commands now update the settings theme store. Desktop typecheck/lint pass, 60 files/510 tests; feature UI 8 files/94 tests; root ci --fast: every stage pass, ci: ok (129.3s). Rebuilt renderer and re-shot 10 desktop feature PNGs plus two Settings PNGs under /home/ubuntu/screens, with single-Toaster and bidirectional theme assertions; no console/page errors. Both task-board/log histories retained; DECISIONS.md unchanged. Native Electron/OS smoke and independent review pending; no push. See docs/tasks/desktop-feature-search.md and /home/ubuntu/feature-ui-merge-ci.log.
- 2026-11-22 · Shared feature UI STEP 6 visual hill-climb · Matched desktop sidebar order to web; shared Tasks/Search title/subtitle headers; unified flat divided hover rows; spaced superscript citation chips and a cited-note footer; centered new-chat greeting/composer with ghost suggestions; quiet bordered thread column; proper Avatar owner badges aligned with due badges. Added semantic/layout regressions and resolved the new footer's axe label/content mismatch. Final web Assistant/Tasks/Search e2e + light/dark axe: 11 passed, 1 existing opt-in skip; feature UI: 9 files/100 tests; ci --fast: all stages pass, ci: ok (55.5s). Rebuilt desktop renderer and refreshed 24 web/desktop PNGs under /home/ubuntu/screens, including full desktop Search; fixture console/page errors []. No PNGs or scratch harness tracked. Native Electron/OS smoke and independent review remain pending. See docs/tasks/desktop-feature-search.md and /home/ubuntu/feature-ui-step6-ci.log. Local commit only; no push.
- 2026-11-22 · PR #26 review finding 1 · Forwarded x-oat-thread-id through desktop's safe stream-header allowlist; documented why chat needs it and checked enhancement headers for other client-required metadata (none). Added main-proxy safe-header coverage and a real bridgeTransport UI follow-up regression with header-only identity. Feature UI: 9 files/101 tests; desktop: 60 files/510 tests; shared typecheck passed. Pagination review fix next; push once after both commits, then continue CI loop.
- 2026-11-22 · PR #26 review finding 2 · Replaced pagination concat with provenance-aware search-page merging: server documents supersede local hits across sections, note/segment ids dedupe repeated hits, distinct server segments remain, counts/cursors stay accurate. Added page/replacement/empty/error regressions. Feature UI: 9 files/106 tests; desktop: 60 files/510 tests; ci --fast all stages pass, ci: ok (62.2s). Separate review-fix commits pushed together before C2 workspace-shell merge.
- 2026-11-22 · Desktop workspace parity, step 6 · Merged integration base 0f9060e (PR #24 settings) without rebasing. Resolved seven content conflicts, retaining workspace/settings styles, both log histories, workspace shell/meeting routing and shared in-app SettingsView. Settings/Invite members/Workspace settings/Profile target the appropriate shared section. Removed duplicate workspace-host Toaster in favor of #24's theme-aware root Toaster. Sidebar leave now reuses settings-ui's dialog and native settings:export-notes callback, with count/empty/cancel/error coverage and recording/stopping guard. Shared avatar also reuses settings-ui; no platform imports in shared workspace UI. Reinstalled merged dependencies/lockfile. Initial fast gate caught unsupported Testing Library exact options and missing error cause, fixed; actionlint passed initially and final affected format/typecheck/lint/test gates passed. Desktop 61 files/527 tests, workspace-ui 6 files/67 tests, settings-ui 2 files/12 tests. Final desktop build passed with the existing size warning. No post-merge visual/e2e or native file-save check; no push. See docs/tasks/desktop-workspace-parity.md.
- 2026-11-22 · Desktop workspace parity, step 7 · Screenshot-review fixes: New meeting note is now a brand-colored SidebarMenuButton with IconEdit/⌘N in Search's menu; pending/disabled/shortcut behavior retained, including native disabled propagation through the tooltip. Offline API status now overrides the last-success sync snapshot to show amber cloud-off, Offline label/tooltip. Rebuilt and re-captured/inspected all 14 post-merge desktop light/dark surfaces, now including shared Settings opened from the sidebar; capture console errors: []. Web set plus settings: initially 24 passed/2 failed/1 skipped; both failures were export-confirmation wording introduced by the shared-settings merge. Restored web's downloads wording while preserving desktop's ZIP-file wording, without changing e2e expectations; focused rerun 3 passed (setup + both leave cases), giving all 26 distinct non-skipped selected cases passing. Axe passed for routes/sidebar/leave/settings in both themes. Final format/typecheck/lint passed; an unchanged main-process transcript-backfill test timed out once at 5s, then the failed test step passed in full without edits after e2e completed. Actionlint passed initially, inputs unchanged. Desktop 61 files/527 tests; workspace-ui 6 files/68 tests. Final desktop build passed with existing size warning. Evidence in /home/ubuntu/evidence/c2; task records exact commands/logs. Push to existing feature branch authorized; no PR action. Native macOS recording/file-save remains unverified. See docs/tasks/desktop-workspace-parity.md.
- 2026-11-22 · PR #26 C2 integration · Merged 085930f after separately committing/pushing review fixes f2ea253 and b98e7de. Incoming shared workspace shell wins; replaced desktop feature placeholders and duplicate feature navigation with real feature views and one WorkspaceHost-to-FeatureUiAdapter helper used by both hosts. Retained web Next Link, desktop local/server search, shared palette host commands, cached-meeting/external-document fallback, settings/root Toaster and recording controls. Adapter/renderer regressions pass: feature-ui 116, workspace-ui 69, desktop 534, web 207 tests. Browser run plus focused search rerun gives all 11 distinct selected non-skipped cases passing, with light/dark axe. Fixed transcript URL ordering, test focus/portal readiness and a pre-existing random English-stemming fixture; screenshot review caught and fixed desktop Assistant's missing flex parent, with real composer-geometry assertions in the scratch harness. Rebuilt/refreshed 24 web/desktop PNGs in /home/ubuntu/screens. Final fast gate all stages pass, ci: ok (93.0s); live PR gate follows push. Native Electron/OS checks remain unverified. No D-number. See docs/tasks/desktop-feature-search.md and /home/ubuntu/pr26-c2-*.log.
- 2026-11-22 · PR #26 web source stability · Review of 20a2d69 found URL-only tab changes recreating the web client/feature search sources, refetching page one and dropping loaded pages. Memoized the client per shell, host by canonical AppRoute, and sources by client. Added real-root Playwright pagination/URL-tab regression with debounced no-refetch assertions. Fast CI all stages pass, ci: ok (41.1s); Search e2e 4 passed/1 existing opt-in skip; Assistant/Tasks e2e 9 passed, giving all 12 distinct selected non-skipped browser cases passing with light/dark axe. Web screenshots refreshed; markup and desktop unchanged. One fix commit/push, then live PR gate. See docs/tasks/desktop-feature-search.md and /home/ubuntu/pr26-client-stability-*.log.
- 2026-11-22 · PR #26 native document navigation · Corrected obsolete external fallback: uncached feature documents now use C2's native document AppRoute/PageEditor, retaining block/segment/time fields; cached meetings retain MeetingView. Reference search confirmed externalDocumentUrl had no independent callers, so removed helper/document-relative main wiring/tests. Retained safe absolute HTTP(S) shell:open-external for calendar conference links. Added deep-link provider regressions and real-renderer PageEditor/MeetingView assertions. Desktop 63 files/535 tests and feature-ui 10 files/116 tests passed; final fast gate all stages pass, ci: ok (60.9s), remote gate follows push. Native Electron/OS and visual checks not repeated; no D-number. See docs/tasks/desktop-feature-search.md and /home/ubuntu/pr26-native-document-*.log.
- 2026-11-22 · PR #26 plain-page citation focus · Follow-up to 497a29a: native DocumentRoute now consumes query.block using the existing web scrolling/highlighting mechanism extracted into @oat/editor/react; web retains a thin Next wrapper. Preserved reduced motion, bounded editor-mount waiting and highlight duration; added cleanup and same-page retargeting coverage. Desktop route regression plus shared helper tests pass; existing real web block-link E2E 2 passed. Fast format/actionlint/typecheck/lint passed. Unchanged Node-only markdown property test twice exceeded local 5000ms; failed test stage passed in full with repository CI OAT_TEST_TIMEOUT_SCALE=3, without test/config timeout edits (24 tasks, ci: ok, 24.4s). Desktop 536/editor 186/feature-ui 116/workspace-ui 69/web 207 tests pass. Separate fix commit/push, then live PR gate; native Electron/OS and visual verification not repeated. See docs/tasks/desktop-feature-search.md and /home/ubuntu/pr26-block-focus-*.log.
- 2026-11-22 · Functional parity audit after PR #28 · Added docs/tasks/functional-parity.md with Before route/view, package ownership, menus/dialogs, shortcuts, state/feedback, external exits and local-first inventories. Proposed fixes are not implemented; D-38 remains the last decision. Static source audit only; no native/browser/visual execution or production access. Updated PLAN. Acceptance gates: targeted Prettier check and git diff --check; product CI/tests intentionally not run for Markdown-only changes. Local commit on devin/1795313872-parity-audit; no push.
- 2026-11-22 · Functional parity G2 + G5 · Extracted typed-client JoinChoiceList/JoinWorkspace into workspace-ui, used by web and desktop; invitation/domain/request/pending/create/back and authoritative no-workspace bootstrap retained. Desktop syncs/selects the joined membership locally; Google Upcoming now opens native Integrations, including empty compact Home, with obsolete main browser callback removed. Minimal existing presentation reused; common upcoming-row extraction deferred. Fast gate format/actionlint/lint/test passed; initial typecheck found an undeclared test dependency, fixed via existing React server renderer; affected format/typecheck/lint rerun all pass, ci: ok. Unit totals: workspace-ui 83, desktop 543, web 208. Join e2e initially cold-compile setup timeout; supported timeout scaling/2 workers rerun 5 passed (2.5m), light/dark axe included. Web screenshot inspected; evidence /home/ubuntu/oat-parity-evidence, logs /home/ubuntu/oat-parity-*.log. Desktop/native macOS rendering/permissions and real OAuth remain unverified. Updated task After matrix/PLAN; one local handoff commit, no push, no new decision.
- 2026-11-22 · Functional parity G3 + G14 + G13 · Shared authenticated InviteResponse in workspace-ui, typed POST invite lookup plus existing recipient-authorized accept/decline; web keeps browser/email default and offers canonical native links only to authenticated recipients. Main validates fixed 32-character base64url oat://invite links and queues validated route delivery across sign-in/setup/account switching; renderer never receives a bearer. Shared feature-ui host commands align navigation/Templates/Pages/New page/sidebar/settings/workspaces/themes with visible check; desktop Start recording stays guarded, web New note retained. Desktop search tab/task filters are route-controlled and serialize to web-compatible query parameters; G1 history/restart restoration remains separate. Initial fast gate caught missing Next Route cast and incomplete test fixture, fixed; two 5-second desktop timeouts passed with supported OAT_TEST_TIMEOUT_SCALE=3. Final affected format/typecheck/lint/test gates pass, ci: ok (92.0s); initial unchanged actionlint pass retained. Unit totals: workspace-ui 98, feature-ui 122, desktop 551, web 209. API lookup/entry-point authz integration: 145 passed. Invite/workspace + command/search browser specs: 7 passed (3.6m), 1 existing opt-in evidence skip, axe included. Startup/native palette regressions cover invitation preservation after setup and typed workspace switching/error behavior. API/browser inputs unchanged by final native fixes; their earlier passes retained. Logs /home/ubuntu/oat-parity-g3-g14-g13-{fast,correction,final}.log, oat-parity-invite-int.log and oat-parity-invite-command-e2e.log. Browser behavior checked, visual/native OS registration/launch and macOS/provider checks unverified. Updated After matrix/PLAN; local commit only, no push or new decision.
- 2026-11-22 · Functional parity G7 + G11 implementation, gate blocked · Added main-owned typed authorized meeting reads through existing document/workspace APIs and newly declared paginated sync.backfill; atomic local-store cache preserves local documents/pending writes and emits no outbox echo. MeetingView consumes shared segment/time normalization and BlockFocus, with navigation revisions for identical repeated citations. Load/offline/missing/error/retry/empty transcript and cache/permission/account/focus tests added. Initial new type/lint failures corrected; final affected format/typecheck/lint pass, initial actionlint pass retained. Desktop standalone: 70 files/571 tests passed (18.98s); local-store 85/core 507/client 59/feature-ui 122/web 209 passed in gate. Full test stage twice failed unchanged workspace-ui Join Back callback assertion (onHome expected once, got zero). Suspected pending-transition readiness race, not confirmed; detached committed baseline standalone workspace suite passes 98 tests, so parallel-baseline failure remains unverified. Stopped retries, no unrelated changes; commit deferred for blocker decision. Logs /home/ubuntu/oat-parity-g7-g11-*.log; task After matrix and PLAN record pending verification. No web sources changed/browser e2e rerun; native runtime/visuals unverified; no push or new decision.
- 2026-11-22 · Functional parity G7 + G11 complete, G2 test readiness follow-up · Authorized follow-up verified Back already carries native disabled state and disabled styling during transitions, so only the test needed adjustment: wait until Back is enabled before clicking; added member deferred-acceptance coverage proving disabled Back cannot navigate. Five concurrent workspace-ui suites constrained with taskset -c 0-3 all passed, 8 files/99 tests each (495 executions). Full OAT_TEST_TIMEOUT_SCALE=3 pnpm run ci --fast passed every stage: format 22.0s/actionlint 0.4s/typecheck 22.2s/lint 6.3s/test 31.6s, total 82.5s, ci: ok; all 24 test tasks successful, desktop 571/workspace-ui 99 tests. Removed /home/ubuntu/oat-g7-baseline via git worktree remove. Updated matrix/PLAN verification state; logs oat-parity-g7-g11-final-fast.log and stress-{1,2,3,4,5}.log under /home/ubuntu. One local group commit, no push. Web implementation unchanged, browser e2e not repeated; native runtime/visuals remain unverified.
- 2026-11-22 · Functional parity G8 + G18 · Moved document assistant panel/editor bridge into feature-ui with thin web navigation and native meeting/page adapters. Native meetings flush local autosave and sync/check server-visible content before sends/approvals; explicitly approved bodies use meeting:save/outbox, with a pre-approval base snapshot guarding concurrent incoming edits. Existing server-authorized decisions retained; plain pages retain their existing server-backed PageEditor transport (D-38). Existing proxy thread/stream headers already allowed; no token/endpoint changes. UI shared K/B/J handlers align modifier/repeat/handled/editor guards; desktop-only N unchanged. Full fast attempts caught new DTO-import/ref-factory static errors, fixed; final affected format/typecheck/lint/test gate passes (21.6s/20.9s/13.3s/36.5s, total 92.4s), ci: ok; unchanged actionlint pass retained. All 24 test tasks successful, desktop 580/feature-ui 135/ui 124/web 209/workspace-ui 99 tests. Initial assistant/document/search browser run: 19 passed, 1 existing evidence skip; shared-layout assistant/documents rerun: 15 passed (2.6m); final approval-base assistant rerun: 8 passed (2.1m). Updated After matrix/PLAN and recorded detailed evidence/log paths in task. Native runtime/macOS and all visual review remain unverified. One local group commit, no push or new decision.
- 2026-11-22 · Functional parity G9 + G10 + G6 · Extracted enhancement/history/restore/Undo composition, Notion document actions and PageEditor slots to feature-ui; web keeps thin navigation/topbar/pipeline/keepalive adapters. Native meetings flush/sync before mutations, capture the local write base before server requests and verify returned server version/body before meeting:save/outbox adoption; view-only results refresh through sync without edit writes. Plain pages share task-assignee and Notion slots with preflight sync, native integrations navigation and validated external Notion open. Typed resumable SSE replaces browser EventSource; existing endpoint declarations/proxy headers suffice. Added ai type/sonner importer dependencies. Initial fast gate caught nullable URL/type-only import issues and hook warnings; fixed. Final affected gate format/typecheck/lint/test passes 28.4s/20.8s/11.7s/36.3s (97.2s, ci: ok), unchanged actionlint 0.6s retained; desktop 588/feature-ui 160/core 507/web 209 tests, all 24 tasks successful. Browser enhance/history/Notion/tasks: 8 passed (3.5m), 8 passed (3.0m); final enhancement rerun: 5 passed (2.2m). One destination-stream diagnostic also appears in an earlier G8 log; no browser failure. Updated matrix/PLAN and task evidence. Native runtime/macOS and visual review unverified; local group commit only, no push/new decision.
- 2026-11-22 · Functional parity G17 + G16 + G4 + G12 + G1 · Shared renderer recovery with renderer-only Retry/Reload (main recording untouched), conflict status/comparison with retry and main-generated snapshot revision checks retaining local/outbox resolution, authorized server Home merged with pending/cached meetings, shared lifecycle slots and in-note trash restore/delete (including offline native dispatch for known trash rows), and one account-scoped route history/restore/invite router. Existing recordings no longer override restored routes; new recordings still open their note. No navigation-guard, bearer, endpoint or response-header changes. Fixed new boundary override typing and updated shell fixtures for persisted routes/relocated actions/explicit offline observation. Final requested --fast passes all five gates (16.6s, ci: ok; all 24 validated test tasks cached). Preceding affected format/typecheck/lint/test gate passes 14.9s/12.2s/6.9s/15.7s (49.7s, ci: ok); unchanged actionlint 0.3s retained, 24 tasks successful. Desktop 631/workspace-ui 112/UI 129/feature-ui 166/core 508/web 210 tests. Broad browser run: 29 passed, 1 palette failure; isolated failure reproduced. Fixed the earlier G18 Ctrl+K collision with cmdk in shared SearchDialog, with real-cmdk regression tests. Final smoke/search: 17 passed, 1 opt-in evidence skip (1.1m); unchanged remaining browser passes retained. Expected error-probe and previously seen Next destination-stream diagnostics remain non-fatal. Updated After matrix/PLAN; detailed evidence and log paths in task. Native Electron/macOS runtime, real input delivery, live capture-through-reload and visual review remain unverified. One local group commit; no push/new decision.
- 2026-11-22 · Phase 3a visual hill-climb round 1 · Unified Graphite sidebar/header presentation across web and desktop: 293px sidebar, 48px header, New note in sidebar, account/avatar footer with shared theme control, neutral sync detail in desktop account menu. Matched secondary multiline assistant composer, suggestions, metadata, divided settings rows/navigation, home empty states, Coming up, compact palette and share controls to ziiz showcase. Preserved permissions, recording guards, transports and account utilities. Fixed provider-width overlap found by screenshot review and measured loading-row spacing. Rebuilt desktop and captured/inspected both apps in light/dark under /home/ubuntu/shots/r1; capture logs report zero failures. Fast CI all five stages pass, ci: ok (24 package test tasks). Screenshot tooling stays outside the repository; native Electron/OS behavior remains unverified. No push. See docs/tasks/phase3a-visual-hillclimb.md.
- 2026-11-22 · Phase 3a visual hill-climb round 2 · Aligned primary/tree/sidebar section columns, quieted disclosure/add actions, replaced floating utilities with Templates/Trash navigation and menu-based Settings. Shared 256px grouped account menus remove duplicate identity. Desktop meeting Share/actions now use the shell header, trash is in ellipsis, centered secondary recording/Transcript controls lose the caption, transcript bubbles use gray/default geometry. Shared Home heading/container, one Coming up surface, reduced settings top space/no short divider/secondary Save, inline empty conversation history. Swept remaining requested light/dark surfaces. Renderer build succeeds; fast CI all five stages pass, ci: ok (42.2s). Final capture had one scratch-harness overlapping-menu selector failure; targeted recovery captured both account menus and verified Settings navigation. All 120 resulting app PNGs are 1440×900. Existing settings light/dark E2E passed; folder/trash transient save-status timeout passed unchanged on focused rerun. Retained real desktop recording actions rather than invent a contextual assistant action absent from MeetingView. Native Electron/macOS remains unverified; no push. See docs/tasks/phase3a-visual-round2.md.
- 2026-11-22 · Phase 3a final polish/gate · Sidebar section captions align to the icon column with tighter spacing; account menus share strong name/muted email, Profile/Settings, Workspace, quiet sync, native utilities and final Sign out. Web sync presentation follows the existing SSE marker, without transport changes. Matched Google/email/CTA sizing, secondary Google/rule divider, centered unavailable/not-found AuthPanels, task filter geometry and shared task/search/trash/home empty states. Full gate exposed old relocation/typography assertions and lost accessible member metadata; updated only intended relocation assertions, restored metadata, and fixed the real half-pixel collapsed-footer offset without weakening geometry/axe checks. Fast CI all pass (34.8s); requested E2E gate ci: ok (378.7s), web 88 passed/17 opt-in skips, editor 16 passed/2 skips; desktop build passed, 29 macOS-only tests skipped on Linux. Restarted web after the Next dev-directory conflict; cleared generated dev cache to recover capture-only HMR churn. Captured/inspected 120 light/dark app images under /home/ubuntu/shots/r3 and prepared identical after layout, retaining all baseline paths. Recovered cold-route empty-state captures after real content readiness. Tooling/images outside git; native Electron/OS behavior remains unverified. Commit and authorized origin push follow this evidence update. See docs/tasks/phase3a-visual-round3.md.
- 2026-11-22 · PR 30 macOS title-bar follow-up · Fixed the native close-button overlap introduced by removing the desktop top spacer: Mac-only 48px drag row with controls at x=80px, no-drag buttons/links, and hidden collapsed sidebar-header controls. Existing collapsed/mobile shell-header safe insets remain; web/non-Mac unchanged. Added MacIntel/Linux expanded/collapsed regression tests (desktop shell 26 passed). Fast CI caught and resolved a missing cn import; final all stages pass, ci: ok (42.8s). Separate fix commit and authorized single push precede continued PR CI monitoring. No native macOS visual/drag verification on Linux. See docs/tasks/phase3a-visual-round3.md and /home/ubuntu/shots/pr30-macos-ci.log.
- 2026-11-22 · Functional parity / PR 30 integration · Fetched/merged origin/main at 710ec51, resolving nine conflicts in favor of shared shell/sidebar/account/settings/composer/empty-state structures while preserving parity routes, invite queue, merged Home data and local-first actions. Portaled existing native meeting lifecycle actions into the shell toolbar with no duplicate in-note controls; retained inline trash recovery. Shared greeting uses a trimmed first name or neutral fallback, never email. Browser proposal failure exposed an immediate saved-thread read before React's ready commit; queued refresh after the commit, with timing/unmount regressions. Fixed stale relocation fixtures, type-import lint and new test rerender fixture. Final forced uncached fast gate: all stages pass, ci: ok (137.4s), 24 test tasks / 0 cached; desktop 634, feature-ui 174, workspace-ui 117, web 210 tests. Final requested five-spec web E2E: 33 passed / 1 existing opt-in skip (3.9m); intentional error-probe diagnostics non-fatal. DECISIONS identical on both parents, last D-38; no renumbering. Updated PLAN/task evidence; native runtime/macOS and visual review unverified. One local merge/fix commit, no push. Logs: /home/ubuntu/oat-parity-merge-main-verified-{fast,e2e}.log.
- 2026-11-22 · Functional parity screenshot closeout · Reconstructed the documented built-renderer/Chromium/window.oat capture harness because the old helper was absent. Captured/personally inspected all twelve requested desktop surfaces at 1440×900 light (14 final PNGs including Google CTA → native Integrations and conflicts error → successful retry), outside git at /home/ubuntu/oat-parity-shots/. Corrected fixture DTOs/pending flag, not product behavior. Real visual defect: renderer crash fallback collapsed to content height; added full-window height and regression coverage, rebuilt and re-inspected recovery. Final electron-vite build exits 0 (existing large-chunk advisory); after code change fast CI all stages pass, ci: ok (61.2s), 24 successful test tasks/23 cached, changed desktop suite executed. Prior forced zero-cache gate and 33-pass/1-skip web E2E retained; no web changes. Finalized After matrix (17 implemented, optional G15 explicitly deferred), P1–P13 boundary list and evidence. Native Electron/macOS, real provider consent/protocol dispatch and live recording-through-reload remain unverified. Final commit and authorized feature-branch push follow this entry; no new decision or security-boundary changes.
- 2026-11-22 · PR #31 visual round 3c baseline only · Prepared origin/main branch, dependencies, compose/web/ziiz servers and built desktop renderer. External Playwright harness captured 28 web + 34 desktop + 4 Graphite-reference light/dark PNGs, reviewed through contact sheets and selected full images. Source-linked audit, commands and limitations at /home/ubuntu/oat-shots/README.md. Web meeting transient/offline and desktop invalid invite uncaptured; intentional crash fixture error retained, native runtime/provider/recording unverified. No product edits, tests, commit or push. See docs/tasks/visual-hillclimb-3c-baseline.md.
- 2026-11-22 · PR #31 visual round 3c step 2 · Shared secondary supporting actions, secondary/ghost crash recovery, neutral conflict banner with amber icon, ghost-sm History/quieter preview, default command width, panel-only heading-24/truncated greeting; page heading-32 retained. Also quieted Enhance separator/error retry. Rebuilt renderer; all three external harness scripts captured 62 AFTER app PNGs plus reference, reviewed 19 side-by-side light/dark comparison sheets at /home/ubuntu/oat-shots/compare. Conflict axe AA zero violations/incomplete both themes; real Back-to-Oat link/home navigation and greeting sizing pass. Existing private/shared leaving E2E 3 passed (2.0m). Fast format/actionlint/typecheck/lint pass; unchanged editor property exceeded 5s during concurrent browser work. After browser completion, test-only retry passes all 24 package tasks (17 cached; editor 186, feature-ui 176, workspace-ui 118, UI 129, desktop 634, web 210 tests). Static passes retained; no timeout/test-config changes. Task has exact tails/log paths and baseline/native limitations. No commit/push; awaiting review.
- 2026-11-22 · PR #31 visual round 3c step 3 · User accepted visuals and authorized commit/push. Chromium install exit 0. Full DATABASE_URL-prefixed `ci --only e2e` passes (546.3s): web 91 passed/17 skipped, editor 16 passed/2 skipped. Final `ci --fast` passes format/actionlint/typecheck/lint/test (18.8s), all 24 test tasks cached; no timeout scaling or product/test fixes needed. Exact tails/log paths in task; screenshots and harness remain outside git. Conventional commit and feature-branch push follow this closeout; baseline/native limitations retained.
- 2026-11-22 · PR #25 review follow-up · Confirmed initial HEAD 0e6a883. CI had four passes/no failures when review interrupted; stopped monitoring when #25 merged. Created devin/1795308701-workspace-review-fixes from integration 085930f; no push to the merged PR branch. All four findings are real: network save failure unmounted a loaded page and discarded in-memory retries; trash/restore refreshed shell but not open detail; offline workspace picks incorrectly used REST and could be reverted by old remote selection; cold offline shell hard-coded owned shared meetings to Private. Separate commits retain the loaded editor with offline/retry banner (7cb7f85), refresh detail from shell changes without remounting it (fb95a5f), delegate desktop switching to cached setActive offline/REST online and preserve cached choice when reloading (b5dea14), and preserve local summary visibility (this commit). Regression coverage includes retained textarea identity/draft and successful retry, read-only/restore transitions, host delegation, offline/network/403/persistence paths, reconnect selection and private/workspace/link classification. Full pnpm run ci --fast passed: format 11.8s, actionlint 0.3s, typecheck 9.2s, lint 5.3s, test 14.1s; total 40.6s. Desktop 62 files/536 tests, workspace-ui 6 files/70 tests. Log /home/ubuntu/oat-review25-ci-fast.log. No fresh visual/e2e/native check; keep-loaded banner visually unverified. Push authorized only for the new follow-up branch. See docs/tasks/desktop-workspace-parity.md.
- 2026-11-22 · PR #27 online-switch race · Confirmed HEAD e2afdcb. Review finding real: with a warm online shell at workspace w, select next while next's tree request is pending; stale reconciliation writes w back through IPC, restoring recording target w. New regression feeds that IPC notification into local state and failed before the fix (expected next, received w). Store successful shell data atomically with its requested workspace id; reconcile only results requested for the current local selection. Tests cover delayed success, delayed failure and legitimate removed-membership fallback. Full pnpm run ci --fast passed: format 12.0s, actionlint 0.3s, typecheck 8.3s, lint 5.1s, test 12.3s; total 37.9s. Logs /home/ubuntu/oat-review27-race-red.log and /home/ubuntu/oat-review27-ci-fast.log. No UI/style or IPC contract change; no fresh visual/native check. One fix commit/push authorized on existing follow-up branch, then resume PR CI monitoring. See docs/tasks/desktop-workspace-parity.md.
- 2026-11-23 · Dev-only sidebar lab · Added gated mock-only A/B/C/D comparison route using shared UI primitives; real AppSidebar untouched. Local navigation/workspace/theme menus and collapsed state exercised. Focused web tsc and new-file eslint pass; Chromium interaction harness passes without browser errors. Nine 1280×800 screenshots inspected at /home/ubuntu/sidebar-lab-shots/; corrected B bottom utility clipping before final checks. Dev server remains on port 3000. Production gate source-reviewed only; full CI/mobile/dark visual pass not run. See docs/tasks/sidebar-lab.md. Local commit only, no push.
- 2026-11-23 · Sidebar lab group-collapse follow-up · Added shared lab group composition matching TreeSection label/chevron/hover-add structure, native button toggles and independent default-expanded local state for Private, Shared, Chats and D's Ask Oat list. Mock note creation menus and chat plus actions do not toggle sections. Focused web tsc/new-file eslint pass; extended Chromium harness passes click/keyboard, hidden rows, hover/focus controls, variant state retention and existing probe checks without browser errors. Refreshed and inspected a/b/c/d and a-groups-collapsed at /home/ubuntu/sidebar-lab-shots/. Port 3000 stays running; real sidebar untouched. Local commit only; no push.
- 2026-11-23 · Sidebar lab B-selected iteration · Replaced A/B/C/D comparison with B1–B4 query/control variants: muted text-only View all; Dots/More with compact footer utilities; label-based all-chats navigation with separate collapse/hover arrow and task count; text-only chats with Messages action and Library menu. Old queries fall back to B1; kept B New note/Search/Tasks and collapsible sections. Focused web tsc/eslint and Chromium variant/group/navigation/utility/collapsed-switcher/default-query checks pass; B3 hover arrow and independent plus action additionally verified. Personally inspected 1280×800 b1..b4.png plus b3-hover.png under /home/ubuntu/sidebar-lab-shots/. Port 3000 HTTP 200, left running. Real sidebar untouched; local commit, no push. See docs/tasks/sidebar-lab.md.
- 2026-11-23 · Sidebar lab refined B1 · Dropped layout variants and moved Tasks/Templates/Trash exclusively into switcher Library before Theme. Added none/dots/arrow/list/bubbles View all icon control and query with muted fixed-width slots. Focused web tsc/eslint and Chromium group/Library/navigation/query/collapsed-switcher checks pass without browser errors; bounding boxes prove unchanged chat-title alignment across all five options. Captured/personally inspected final.png, final-switcher.png (1280×800) and viewall-strip.png (1280×201 actual Chats crops composed in HTML) at /home/ubuntu/sidebar-lab-shots/. Port 3000 HTTP 200; left running. No production sidebar changes; local commit only, no push. See docs/tasks/sidebar-lab.md.
- 2026-11-23 · Sidebar lab avatar fix · Swapped footer/list hand-rolled avatars for settings-ui WorkspaceAvatar and defaulted View all icon to dots. Focused web tsc/eslint pass; browser verifies all three fill/ring radii match, query defaults/explicit none and Personal switching. Refreshed/personally inspected final-switcher.png and actual 4× avatar-zoom.png under /home/ubuntu/sidebar-lab-shots/. Port 3000 HTTP 200; left running. No shared component changes; local commit only, no push. See docs/tasks/sidebar-lab.md.
- 2026-11-23 · Sidebar lab menu simplification · Consolidated Profile/workspace/invite/Theme links into one Settings entry with right-aligned ⌘, Kbd hint; Workspaces now ends with Create workspace, then Library and Sign out. Focused web tsc/eslint pass; Chromium exact order/separators/header/hint/local-action/workspace checks pass without browser errors. Refreshed/personally inspected final-switcher.png (1280×800) at /home/ubuntu/sidebar-lab-shots/. Port 3000 remains HTTP 200. No production changes; local commit only, no push. See docs/tasks/sidebar-lab.md.
- Sidebar lab alignment follow-up: round user avatar now matches workspace tile size, fill, ring and initial typography; leading action slots are consistently 24px. Browser geometry check caught sm variant overriding size-5; aligned to actual workspace size. Focused tsc/eslint, menu interactions and computed alignment pass. Refreshed and visually inspected final-switcher.png and 4× menu-zoom.png. Local commit only; no push.
- Sidebar lab shape correction: changed user avatar fill/root/after ring to rounded-md, identical to workspace tiles. Focused tsc/eslint and menu interactions pass; browser computed radii match across all three avatars. Retaken and visually inspected final-switcher.png and menu-zoom.png, confirming identical shapes. Local commit, no push.
- Sidebar lab header alignment: changed identity row to items-start, aligning avatar top with name line box. Focused tsc/eslint and computed avatar/slot checks pass. Retaken and visually inspected 4× menu-zoom.png; no other UI changes. Local commit only, no push.
- Production sidebar rollout verified: shared refined B1 layout, five recent threads via existing client/API, collapsible groups, footer workspace switcher/Settings/Library and retired mock route. Preserved desktop titlebar/account/sync slots; explicit null assistant selection clears the previous chat on desktop, and Next native-history notification keeps web sidebar threads/active state current. Final fast gate passes all five steps (48.0s); required e2e passes (390.9s: web 91 passed/17 skipped; editor 16 passed/2 skipped; desktop 29 skipped on Linux). Unchanged-HEAD Notion/pipeline comparison passed; final full run also passes those cases and the prior interrupted permission check. Authenticated real-expanded/real-switcher/real-collapsed 1280×800 screenshots under ~/sidebar-lab-shots/ inspected against approved lab. Settings retains profile/theme/members/invite/leave; existing sign-out paths retained. Native macOS runtime and independent review unverified. Commit/push authorized; publication follows verification closeout. See docs/tasks/sidebar-production.md.
- PR #34 review follow-up: verified and fixed all five findings in focused commits (independent Settings export, fresh-chat reset intent, expand-on-create, shared Settings shortcut, icon-mode label focus). Affected regression suites pass (Settings 8; Assistant 38; final shell/Chats 27; shortcut hook 9); final fast gate passes all five steps (62.2s). PR checks monitored after publication. New export row/collapsed-label layout visually unverified; native macOS remains unverified. See docs/tasks/sidebar-production.md.
- PR #34 second review: both reopened findings verified. Fresh-chat reset now intercepts only the same unselected Assistant URL; saved threads keep normal host navigation/history. Settings shortcut moved from the sheet's switcher to AppSidebar root; 600px closed-sheet tests cover both hosts. Targeted Chats (11) and shell (22) tests pass; final fast gate passes all steps (49.6s). PR monitoring resumes after publication. See docs/tasks/sidebar-production.md.
- 2026-11-21 · Setup as a dialog (D-39) · Human-led design pass on desktop first-run setup: prototyped three container directions (soft panel, stage + caption, inset well), then built setup as a centred, fixed-height dialog over the signed-in app with four clickable progress bars and no Oat mark, leave button or "Signed in as" line; a click outside or Escape closes it and skips setup; a Settings re-run closes back to Settings. Shared dialog and alert-dialog backdrops return to Ziiz's `bg-black/10` (the ramp token lightened the app behind in dark). Desktop typecheck/lint and onboarding + window unit tests pass (45), `@oat/ui` 117 tests pass. Not run: desktop e2e (`onboarding.spec`, `a11y.spec`), any visual check by the agent; `evidence/9.2` screenshots are now stale. Uncommitted. See docs/tasks/9.2-onboarding.md.

- 2026-11-23 · macOS recording startup · Wait for a working device before publishing the Recording state, preserve native startup failures, and cancel a pending capture when quitting. Fixed the live transcript viewport and stale playback state found on the Mac. All Swift gates, 7 bridge integration tests, and 4 desktop recording and playback E2E tests passed. Two real-microphone sessions passed through Electron, mock STT, and local playback. A simulated device-open failure displayed an error and recovered on retry. Linux CI passed through integration tests, then failed 4 web E2E assertions also reproduced on the base revision. System-audio permission remains a human checkpoint. See docs/tasks/mac-recording-startup.md.

- 2026-11-23 · macOS recording startup hardware verification · After Nafis confirmed availability for the permission check, the patched Electron test passed with the real Mac microphone and system audio. Both sources produced live and final transcript segments via mock STT and complete archives in two consecutive recordings. Pause, resume, stop and playback passed. See docs/tasks/mac-recording-startup.md.

- 2026-11-23 · macOS recording startup PR review · A first recording now updates meeting timestamps only after capture starts. Stop stays available in the note during device startup. Targeted unit tests and all four checked-in Mac recording and playback E2E tests passed. On the Mac, the updated build also passed same-note failure, cancellation and retry, plus two more recordings with both real sources. See docs/tasks/mac-recording-startup.md.

- 2026-11-23 · macOS recording startup PR follow-up · New recording notes enter the sync outbox with a start time once capture is ready. Continuing a meeting holds its pending end during capture startup. A canceled restart keeps the previous stop time and deadline. Focused desktop tests cover sync publication, timer expiry, cancellation and crash recovery. See docs/tasks/mac-recording-startup.md.

- 2026-11-23 · macOS recording startup storage failure · The controller stops capture and returns a storage error if writing the meeting fails at readiness. A failed resume keeps its original pending end. The injected SQLite failure and retry tests passed, along with all four Mac auto-stop and grace-period E2E tests on the preceding revision. See docs/tasks/mac-recording-startup.md.

- 2026-11-23 · macOS recording startup end recovery · If SQLite also rejects the original end after a failed resume, Oat keeps the end on disk and retries it when the account database opens. Recovery waits for any restart of the same meeting to reach capture readiness or be canceled. Tests cover repeated write failures, preserving the original stop time and both restart outcomes. See docs/tasks/mac-recording-startup.md.

- 2026-11-23 · Hosted Mac recording verification · The hosted Mac passed the desktop unit tests, compiled-helper integration, recording and playback suites. The compiled helper captured both synthetic sources because the hosted Mac has no audio devices. Manual Stop now waits until the archive is playable before telling the renderer to refresh playback. The auto-stop fixture gives the detector time to recognize the simulated call. See docs/tasks/mac-recording-startup.md.

- 2026-11-24 · Mic echo cancellation on 48 kHz Macs · Voice processing never started on the dev Mac (AVAudioEngine -10875, "client-side input and output formats do not match"), so every recording fell back to the raw microphone and showed the echo-cancellation warning. Touching `mainMixerNode` wired the output side at 44.1 kHz against a 48 kHz microphone. The helper no longer touches the mixer. Real 3 s captures on the Mac (helper alone and through `SidecarSource`, microphone and system audio) report `aec=true` with no `aec_unavailable` event. 101 Swift tests and the 10 compiled-helper integration tests pass. Not checked: how much echo is removed, and the banner in the Electron window.

- 2026-11-24 · Floating meeting note dock · Web and desktop meeting notes now group recording, transcript and Ask in a floating bottom dock. The transcript gained search and copy; Ask uses existing note prompts, threads and citations. Fast CI and focused web e2e passed. Light and dark renderer evidence and the limits of the mock bridge are recorded in docs/tasks/ui-note-dock.md.

- 2026-11-24 · Dock icon follow-up · The recording and transcript buttons now use icons and Oat tooltips; the transcript uses a waveform with a live dot. The elapsed timer remains visible. Light, dark and tooltip captures are recorded in docs/tasks/ui-note-dock.md.

- 2026-11-24 · Dock button group follow-up · Web and desktop now attach the transcript, recording buttons and elapsed time using Oat’s existing ButtonGroup. Ask remains separate.

- 2026-11-24 · Two-control note dock · Web and desktop show record or pause/resume next to the waveform. Stop moves to the transcript footer, and the timer is gone from the dock. The waveform animates while recording unless reduced motion is requested. The buttons and Ask use Oat’s large sizes.

- 2026-11-24 · Expanded note dock · Transcript and Ask now replace the full dock row and keep the same bottom edge. The capture controls move into the active panel footer.

- 2026-11-24 · Rounded note dock · Floating capture and Ask controls use pill shapes, and expanded panels use Oat’s large radius. The expanded Ask composer now matches the collapsed 40 px height for a single line.

- 2026-11-24 · Stationary dock controls · Transcript and Ask expand around the existing dock positions instead of shifting the controls inward.

- 2026-11-24 · Minimal transcript panel · The waveform no longer looks selected when open. The header keeps only Copy and Minimise; missing audio no longer has a placeholder row. Bubbles align by speaker without visible speaker or timestamp captions.

- 2026-11-24 · Minimal live transcript · The footer drops source labels, level meters and recording badges but keeps Stop. The live body is blank until speech arrives, and still surfaces transcription failures. A microphone picker is a follow-up; recording still uses the default input.

- 2026-11-24 · CI fast only (D-42) · Remove the repeatedly timed-out hosted Linux full job and the
  capacity-constrained hosted macOS Swift job. Keep the parallel fast matrix and the local gates. Job evidence:
  [ci-fast-only](tasks/ci-fast-only.md).

- 2026-11-24 · Stale-test maintenance · Updated local test expectations and added the rule to update
  affected tests and run relevant local gates with every change. The full Linux gate passed in 621.5 s;
  desktop E2E, acceptance and Swift were skipped on Linux. [Evidence](tasks/update-stale-tests.md).

- 2026-11-24 · Meeting header facts row (option B) · One uniformly styled row under the title: Private only when
  private, Live, recorded time (or the calendar slot until something is recorded), Join until the event ends,
  attendees, View only / In trash. No workspace badge (desktop shows it only for a note from another workspace),
  no shared-audience badge, no duration. Attendees are an "N people" (or one name) trigger opening a small
  DropdownMenu, one row per person with an inline trash button (Delete on the focused row); the header no longer
  adds attendees (API kept). Dev playground at `/dev-probes/meeting-header`. Local web E2E `meeting` + `calendar`
  passed (6/6); desktop E2E is macOS-only and was not run.
- 2026-11-25 · Meeting header pills, Enhanced menu, link a calendar event (human-driven session, D-43) · The
  header row under a meeting title is now `sm` pills (`MeetingMetaRow` defaults to `look="pill"`); once enhanced,
  the control is one "Enhanced" menu button with the current template + Regenerate on top and the templates
  below (history/original/undo items removed from it; `TemplatePicker` gained `leading`/`align`). New
  `/api/documents/[id]/calendar-event` (GET candidates around the note's time, PUT link, DELETE unlink;
  `server/meeting-event.ts`, `listEventsNear` in `server/calendar.ts`, `@oat/client` methods) and
  `MeetingEventPicker` on the web's date pill. Local: fast CI; int `meeting-event` 5 passed; web E2E `calendar`,
  `enhance-versions`, `meeting`, `enhance`, `recording` passed; `tasks.spec` fails its axe target-size check on
  the sidebar "Oat" link on /tasks (not touched here, not checked against `main`). Not run: full `pnpm run ci`,
  desktop E2E. Not done: linking from the desktop header (needs IPC + EventKit lookup for past dates).
- 2026-11-25 · [Compact Enhanced dropdown](tasks/enhanced-menu-sm.md) · The shared template menu
  now uses one standard `sm` Regenerate item with the current template name. Format, typecheck, lint,
  unit tests and the focused Chromium spec passed. Native desktop and visual checks were not run.
- 2026-11-26 · [Enhanced dropdown follow-up](tasks/enhanced-menu-sm.md) · Kept the web trigger
  inline with the meeting facts and restored the icon-only Regenerate control in the shared
  compact menu. Fast local checks passed; the browser verified the menu and confirmation,
  then timed out on the later original-notes restoration toast.
- 2026-11-26 · [Note history restore feedback](tasks/enhanced-menu-sm.md) · Reproduced the
  original-notes toast timeout on main, despite the note being restored. History success
  messages now get fresh toast IDs so an exiting toast cannot remove the next confirmation.
  Chromium checks active success messages and still verifies restored content and persistence.
- 2026-12-05 · [Bound the web shell payload](tasks/bound-shell-payload.md) · Paged the sidebar
  and Home, and deferred Trash until it opens. At 404 live and 400 trashed notes, decoded HTML
  fell from 2.32 MB to 309 KB on Home and from 1.91 MB to 272 KB on Settings.
- 2026-12-05 · First-run Home actions · An empty Home shows New note as its primary action while the
  sidebar is out of sight (phones, collapsed sidebar), with a lighter Connect calendar link under it
  until a calendar is connected. Unit and web E2E tests cover both; 320, 390 and 1440px screenshots in
  light and dark compared before and after.
- 2026-12-05 · [Desktop packaging](tasks/9.1-desktop-packaging.md) · The Linux packaging smoke
  test launched the app from its ASAR and verified the configured origin. macOS artifacts are
  verified by the Desktop installer workflow; signing, notarization and auto-update remain deferred.
- 2026-12-05 · [Failed-save drafts](tasks/3.3-documents.md#follow-up-failed-save-drafts) ·
  Retain unsaved title and body by account and document. Web workspace navigation tries saving and
  asks before leaving if it still cannot save; reopening restores the draft and retries.
  Review follow-up: preserve independent fields edited in separate tabs, retire conflict toasts
  when their editor closes, and confirm before creating a note or switching workspaces.
  Recovery matches stored fields independently, so a concurrent title save cannot prevent
  explicit body discard, and another open editor cannot retry that discarded body.
- 2026-12-05 · [Tasks fetch failures](tasks/tasks-fetch-error.md) · Reproduced the silent 503
  in the web app. The shared Tasks view now scopes its last successful result to the same query and
  shows a recoverable alert independently of retained rows.
- 2026-12-05 · [My Tasks phone toolbar](tasks/tasks-toolbar-mobile.md) · Shortened visible tab
  labels on phones and put filters on their own row. Chromium's overflow test failed before and
  passed after at 320px and 390px; the 1440px screenshots are pixel-identical.
- 2026-12-05 · [Web production configuration](tasks/web-prod-config.md) · Production startup
  validates provider settings, and the web app sends a site-wide security policy. Verified
  exit 1 with missing config and a 200 response with all configured headers in a mock-free setup.
- 2026-12-05 · [Hosted integration and web E2E gates](tasks/ci-full-test-gates.md) · Kept the fast jobs
  and added migration/integration and two web Playwright shards, each backed by the test Compose stack.
  Hosted verification is tracked in the task file.
- 2026-12-05 · [Settings load failure copy](tasks/settings-load-error.md) · Reproduced raw 503
  copy in Settings Profile. The shared alert now explains the failed load in plain language;
  Chromium verified that Try again loads the form once the request recovers.
- 2026-12-05 · [Dock Stop](tasks/dock-stop.md) · A recording note with the transcript closed showed
  only the waveform and Pause, so Stop was absent from the page. Web and desktop now show Stop in the
  dock group while the transcript is closed; the open transcript still keeps Stop in its footer.
- 2026-12-05 · [STT Gateway migration](tasks/stt-ai-gateway.md) · D-44: live transcription and archive backfill moved to AI Gateway; verification tracked in the task file.
- 2026-12-05 · [STT Gateway review](tasks/stt-ai-gateway.md) · Kept replay-loss warnings visible, preserved timed finals after untimed ones, and added per-account STT request limits.
- 2026-12-05 · [STT Gateway staging smoke](tasks/stt-ai-gateway.md) · Verified batch with OIDC and realtime with a scoped key; production startup now requires the key for realtime grants.
- 2026-12-05 · [Mobile Assistant history](tasks/mobile-chat-history-retry.md) · Reproduced the false empty state in Chromium; the Previous chats menu now shows the history error and offers Retry without dropping saved rows.
- 2026-12-05 · [Defer closed meeting transcripts](tasks/lazy-transcript-payload.md) · The
   authenticated web note loads transcript lines on open and still sends them for moment links and
   live recordings. A 5,000-line closed note dropped from 1.63 MB to 64 KB decoded in Chromium.
- 2026-12-05 · [Copy transcript feedback](tasks/copy-transcript-feedback.md) · Added a confirmation
  beside Copy and an error toast for clipboard failure. Verified both paths in the web app.
- 2026-12-05 · [Saved-chat load retry](tasks/saved-chat-retry.md) · Added an in-place Retry for
  saved conversations. Chromium recovered the same thread after an injected 503 without resending
  a prompt. The missing-conversation fallback remains New chat.
- 2026-12-05 · [Browser shortcut hints](tasks/platform-shortcut-hints.md) · The web label regressions
  went from two failures to three passing platform cases. Signed-in Linux Chromium runs captured the
  before and after sidebar and verified Ctrl+K and Ctrl+, still open the intended views.
- 2026-12-05 · [Search query validation](tasks/3.6-search.md#follow-up-query-length-validation) ·
  Unified the palette, page, and API limit; a long paste now explains the limit instead of showing an outage.
- 2026-12-05 · [Trash pagination](tasks/trash-pagination.md) · The web Trash requests up to 24
  notes on open and appends older notes on demand. Desktop keeps its existing list contract.
- 2026-12-05 · [Desktop sidebar idle sync](tasks/idle-sync-sidebar-reload.md) · The Linux Electron benchmark
  went from five sidebar GETs and 210,194 decoded bytes per idle pull to one join check and 30 bytes.
  Remote note and folder changes still appeared via live sync.
- 2026-12-05 · [Desktop Trash pagination](tasks/desktop-trash-pagination.md) · Desktop now
  loads 24 rows on open and appends older pages on demand. With 2,000 deleted notes on Linux
  Chromium, median first visible row fell from 1,018 ms to 268 ms. Both Trash actions passed
  against Postgres on the first and second pages; native macOS was not tested.
- 2026-12-05 · [Page large web folders](tasks/folder-pagination.md) · The 1,000-note folder
  now mounts 24 rows initially and sends 117,808 rather than 1,882,854 decoded HTML bytes in
  the local Chromium benchmark. Continuation checks the folder and each child's visibility.
- 2026-12-05 · [Unavailable post-meeting status](tasks/pipeline-status-unavailable.md) ·
  Local Chromium shows a quiet notice after two failed status reads and removes it on recovery.
  The existing idle cadence and mock-backed enhancement and Notion export still pass.
- 2026-12-05 · [Recover a web recording after losing its tab](tasks/stale-live-recording.md) ·
  Reproduced the Live badge and start failure after Chromium released the recording lock; added
  same-browser recovery without changing the guard for another device.
  Review follow-up: keep recognizing the first start if a restarted tab closes before syncing;
  verified in Chromium with the restart push forced to return HTTP 503.
- 2026-12-05 · [Assistant message paging](tasks/chat-message-paging.md) · Saved conversations
  open with the newest 50 messages and offer older pages without moving the reading position.
  The 500-message fixture dropped from 814,448 to 81,842 decoded bytes on open.
- 2026-12-05 · [Copy the full transcript](tasks/full-transcript-copy.md) · Chromium copied all
  5,001 initial-window and 5,002 centered-window segments without changing the reader window.
- 2026-12-06 · [Preserve spreadsheet paste](tasks/spreadsheet-paste.md) · Google Sheets HTML and
  plain TSV now produce the same separated rows in the shared editor without changing its schema.
- 2026-12-06 · [Coalesced draft writes](tasks/3.3-documents.md#follow-up-coalesced-draft-writes) ·
  Note edits no longer write a full draft per keystroke. Editor tests cover the checkpoint cadence
  and restoring newer edits across page hide, visibility change, and unmount after a failed save.
- 2026-12-06 · [Shift+Tab dismissal](tasks/3.1-editor.md#follow-up-shifttab-dismissal) · Keyboard-only
  Chromium tests reproduced block and mention insertion; the shared popup now dismisses without
  accepting the option or changing the note.
- 2026-12-06 · [Settings Profile single read](tasks/settings-profile-single-read.md) · Ready for
  review: cold production Chromium loads completed one Profile GET instead of two on all six
  trials; save, vocabulary validation and Try again still worked.
- 2026-12-06 · [Page My tasks](tasks/8.4-action-items.md#my-tasks-paging) · Keep the 500-task page
  size and use a cursor to reach later tasks without changing filters.
- 2026-12-06 · [Command palette folder search](tasks/palette-folder-search.md) · Blank opens no
  longer enumerate folders; Chromium verified typing, keyboard selection, Enter, and reopening
  during the exit animation.
- 2026-12-07 · [Note history preview recovery](tasks/history-preview-restore.md) · A failed or loading
  preview now blocks Restore; Retry reloads the selected preview in place. Chromium verified the
  failed, loading and recovered states and the existing restore snapshot safeguard.
- 2026-12-07 · [Stable search pages](tasks/3.6-search.md#follow-up-stable-load-more-pages) · Load more
  continues after the previous page's last hit instead of an offset, so trashing a result on screen
  no longer skips the next matching note or transcript line.
- 2026-12-07 · [Stale Home page recovery](tasks/home-stale-page.md) · Chromium reproduced the
  first-run message after the lone note on Home page two was trashed; reloading the same URL
  now returns to the 24 live notes on page one.
- 2026-12-07 · [Search past 1,000 notes](tasks/3.6-search.md#follow-up-load-more-past-1000-notes) · Load more
  no longer stops at 1,020 notes with that shown as the full count; the 1,000-row cap left over from
  offset paging is gone.
- 2026-12-07 · [Retry enhancement history](tasks/4.5-regenerate-versions.md#follow-up-enhancement-history-load-failure) ·
  A failed history load offers a retry; Enhance asks before replacing the note if history still
  can't be checked. Local Chromium recovered Enhanced and History by retrying after an isolated
  HTTP 503; native macOS/Electron was not tested.
- 2026-12-07 · [Copy link during reset](tasks/share-reset-copy.md) · Local Chromium verified in both
  themes that Copy leaves the clipboard alone during reset, then copies the new link; a rejected reset
  restores the previous link.
- 2026-12-07 · [Use enhanced version after a concurrent edit](tasks/4.4-enhance.md#follow-up-use-enhanced-version-after-a-concurrent-edit)
  · The action restores the run's output on the note's current version instead of autosaving on a stale one, so
  it no longer fails with 409 and the note it replaces is kept in Note history.
- 2026-12-07 · [Keep Ask dock drafts](tasks/ask-dock-draft.md) · The floating note dock now keeps
  unsent text on close and reopen, including follow-ups to saved conversations. New chat still clears it.
- 2026-12-07 · [Page long public transcripts](tasks/5.3-sharing.md#follow-up-page-long-public-transcripts)
  · Anonymous readers can load the rest of an opted-in transcript beyond line 5,000 without downloading it all at once.
- 2026-12-07 · [Assistant proposal refresh](tasks/assistant-proposal-refresh.md) · An applied edit stays
  closed after a failed message read; retry refreshes the saved message without resending approval.
  Verified the regression in the feature UI suite and Chromium.
- 2026-12-07 · [Reduce Motion for spinners](tasks/spinner-reduced-motion.md) · Local Chromium
  showed a stationary palette loader under Reduce Motion in light and dark; the released search
  still returned its result. Toast and desktop sync loaders now use the same shared spinner.
- 2026-12-07 · [Notion update toast](tasks/notion-update-toast.md) · Notion updates confirm the
  original page without naming the default destination; first sends still show their destination.
- 2026-12-07 · [Responsive large search](tasks/3.6-search.md#follow-up-responsive-search-with-a-thousand-loaded-results) ·
  with about 1,000 loaded results, typing drops from 296 to 80 ms per keystroke and Load more from about
  450 to 160 ms (4x CPU throttle); rows are memoized and both tab panels stay mounted.
- 2026-12-07 · [Remove unused desktop meeting list](tasks/remove-meeting-list.md) · No runtime
  callers. Chromium rendered identical Home and sidebar screens before and after.
- 2026-12-07 · [Retry failed Desktop page loads](tasks/desktop-detail-retry.md)
  · A regular page detail 5xx now offers an in-place Retry; 403 and 404 do not.
- 2026-12-07 · [Bound Move to destinations](tasks/move-folder-destinations.md) · Chromium on
  an 801-folder workspace measured 801 → 1 mounted options on open and verified a move into
  an unloaded deep folder. The fast gate hit the editor Markdown property timeout.
- 2026-12-07 · [Audio cap confirmation](tasks/3.8-storage-settings.md#follow-up-confirm-audio-cap-deletions-against-a-fresh-estimate)
  · Storage changes invalidate the dry run and any open confirmation. The immediate sweep cannot
  exceed the authorized estimate. Verified with renderer and storage regressions plus fixture-only
  Chromium runs in light and dark.
- 2026-12-07 · [Template preview wrapping](tasks/template-preview-wrap.md) · In local Chromium at
  320px, opening the literal prompt keeps the page at 320px wide instead of 641px in both themes.
  The 1280px desktop preview is pixel-identical for the same template.
- 2026-12-07 · [Desktop Auto-stop settings save failure](tasks/desktop-auto-stop-save.md) ·
  A failed settings write leaves Auto-stop unchanged and restores the switch with an alert.
  Verified real disk failure and success through the built renderer in Linux Chromium.
- 2026-12-07 · [Retry a failed first Trash load](tasks/trash-first-load-retry.md)
  · Trash offers in-place recovery for the initial read; continued loading and Restore are unchanged.
- 2026-12-07 · [Retry failed retention estimates](tasks/3.8-storage-settings.md#follow-up-retry-failed-retention-estimates)
  · Storage shows an in-place Retry after a rejected preview and blocks Save until a fresh estimate.
- 2026-12-07 · [Load finished Desktop transcripts on demand](tasks/desktop-lazy-transcript.md)
  · The 2,400-line Chromium fixture made zero stored transcript requests while closed (down from one,
  459,370 JSON bytes); first open, reopen, live streaming and citation focus verified.
- 2026-12-07 · [Desktop conflicted copy summaries](tasks/desktop-conflict-summaries.md) ·
  At 200 conflicts, the SQLite sidebar list drops from 100.280 ms to 0.823 ms; comparing a copy
  still loads both note bodies.
- 2026-12-07 · [Windowed search results](tasks/3.6-search.md#follow-up-windowed-full-search-results) ·
  with about 1,000 loaded results, the slowest 5% of scroll frames drop from 200 to 34-50 ms (4x CPU
  throttle); lists past 100 rows mount only the rows near the viewport.
- 2026-12-07 · [Sidebar recent chats](tasks/sidebar-recent-chats.md) · The sidebar requests five
  chats and refreshes after a save or a document access change instead of on route changes.
  The 105-chat browser benchmark cut the initial decoded payload from 23,092 to 1,242 bytes and
  removed all three navigation reads.
- 2026-12-07 · [Bound Desktop Home reads](tasks/desktop-home-bounded.md) · Chromium verified paging
  in Home and the sidebar and opened an older sidebar note. At 5,000 notes, cold Home mounted 24
  rows and the sidebar 48; decoded initial note/tree payload fell from 3.36 MB to 15.1 KB.
- 2026-12-07 · [Trim the web Templates gallery read](tasks/template-gallery-summary.md)
  · At 100 custom templates, decoded HTML fell from 593,642 to 223,208 bytes.
  The shared list API and full editor and enhancement reads are unchanged.
- 2026-12-07 · [Keep New page visible on phones](tasks/folder-header-wrap.md) · Long folder titles
  wrap above the action without widening a 320px page; the 1280px desktop view is pixel-identical.
- 2026-12-07 · [Dismiss the mobile sidebar after navigation](tasks/mobile-sidebar-navigation.md)
  · Tapping a note in the drawer now reveals it once navigation commits. Verified in light and dark
  touch Chromium; the desktop web comparison is pixel-identical.
- 2026-12-07 · [Hide obsolete Calendar event choices](tasks/calendar-stale-events.md)
  · Reopening the event menu shows Loading until the latest choices arrive; link eligibility is
  still checked by the server.
- 2026-12-07 · [Preserve workspace renames during icon saves](tasks/workspace-icon-save.md) ·
  A two-tab Chromium regression showed the stale tab now saves only the icon, preserving the
  name already saved in the other tab.
- 2026-12-07 · [Name Trash Restore buttons](tasks/trash-restore-names.md)
  · Local Chromium verified note-specific accessible names and keyboard focus moving to the next or previous Restore button, then Close when the last row is restored.
- 2026-12-07 · [Remove stale Desktop playback tests and docs](tasks/desktop-stale-playback.md)
  · Tests and docs no longer expect the Desktop player #47 removed; the shared player helper tests
  now run in `@oat/meeting-ui`. macOS Electron e2e and the acceptance journey were not run.
- 2026-12-07 · [Recover Desktop meeting edits after failed local saves](tasks/desktop-meeting-save-recovery.md)
  · Home still opens during a locked write. Reopening the meeting restores the draft and retries
  the SQLite write without retyping.
- 2026-12-07 · [Keep transcript excerpts visible beside long speaker labels](tasks/search-speaker-label.md)
  · At 320px, the long-label excerpt grew from 0px to 98.7px and the page no longer scrolls
  sideways. The short-label row is unchanged in light and dark.
- 2026-12-07 · [Give phone transcript excerpts the full line](tasks/search-speaker-label.md)
  · Stacking the timestamp and speaker above the match gives both excerpts 220px at 320px,
  versus 0px and 141px on main. The 1280px layout stays inline.
- 2026-12-07 · [Stop vocabulary saves undoing Profile edits](tasks/profile-partial-save.md)
  · Profile now submits only changed fields and `PUT /api/profile` / `saveUserProfile` leave omitted
  fields untouched; verified with a two-tab Playwright E2E regression and DB/API integration tests.
- 2026-12-07 · [Highlight the clicked transcript search hit](tasks/search-hit-segment.md)
  · Full Search and the command palette preserve the segment ID and fallback timestamp. Local
  Chromium verified both clicks select the intended line when two lines start in the same second.
