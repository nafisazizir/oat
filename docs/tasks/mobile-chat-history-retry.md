# TASK-40 — Show Retry when mobile chat history fails

Status: review

## Acceptance criteria

- A failed history load shows the error and Retry in Previous chats, not “No conversations yet.”
- A successful retry clears the error and shows the saved conversations without closing the menu.
- A failed refresh shows the error and Retry without discarding previously loaded conversations.

## Verification

Run `pnpm --filter @oat/feature-ui test src/assistant.test.tsx`. The two mobile regression tests
failed before the fix because Previous chats did not receive the error state. The request failed
independently of whether the history array was empty or already contained a saved chat.

For browser evidence, save a chat using the mock model, return a 503 for `GET /api/chat/threads`,
and reload `/assistant` at 390 × 844. After opening Previous chats, restore the endpoint and click
Retry. Chromium showed the saved conversation reappear in the open menu. All 40 Assistant component
tests and all nine existing Assistant Chromium tests passed after the change. Native Electron and
physical phones were not tested.
