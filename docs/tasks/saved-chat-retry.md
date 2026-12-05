# Saved-chat load retry

status: review
branch: devin/1796442231-chat-thread-retry

## Goal

Recover an existing saved conversation after a temporary detail-load failure without leaving the thread.
The chat-history list is out of scope.

## Acceptance criteria

- [x] Retry reloads the same conversation after a failed detail request, without sending a prompt or opening a new chat.
- [x] A missing conversation still offers New chat rather than Retry.

## Verification

- `pnpm --filter @oat/feature-ui test`
- `pnpm --filter @oat/feature-ui lint` and `pnpm --filter @oat/feature-ui typecheck`
- With `pnpm dev:up` and the web E2E server, open a saved chat with only its detail GET returning 503;
  restore that GET and choose Retry. Check that the original messages return without a chat POST.

## Evidence

The component regression failed on `main` because the alert had no Retry button, and all 187
feature UI tests passed with the fix. In Chromium, the saved thread showed New chat on `main`
and Retry on the branch under the same 503. Retry returned the original prompt and answer at the
same URL with a successful detail GET and no chat POST. Captured matching 1440×900 screenshots
and the recovered view. The existing Chromium Assistant suite passed; native Electron was not run.
