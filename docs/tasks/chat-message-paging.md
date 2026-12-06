# Page messages within long Assistant conversations

status: in-review

milestone: M9 · branch: devin/1796449775-chat-message-paging

## Goal

Opening a long saved conversation should fetch and mount only its recent messages until the reader asks for more.

## Context and scope

- Seventh scout batch, finding 6. This pages the messages within one thread, not the separate threads in history.
- Web and desktop share the Assistant session and API. Model history still uses the existing message and token limits.

## Acceptance criteria

- A saved thread opens at the newest message with at most 50 mounted rows and a way to reach older pages.
- Loading older messages prepends them without skipping or duplicating rows or moving the reading position.
- Sending and streaming still work, and the saved-turn refresh keeps older loaded messages.
- Citations resolve across page boundaries and proposal refresh reads only the changed message.

## Verification

With dependencies and Chromium installed:

```sh
docker compose up --build -d --wait postgres redis mailpit oauth && DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e assistant.spec.ts -g 'long chat'
```

Run `pnpm run ci --fast` and `DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web test:int src/server/api/chat.int.test.ts` for the fast gate and route integration coverage.

## Evidence

The scout baseline and Chromium regression use the same synthetic payload: 20 alternating user and assistant messages, then 480 more rows of the same shape appended to the same thread. After opening the thread by URL and waiting for the saved messages to render, the measurement uses the decoded detail GET body length and counts mounted `[data-testid="chat-message"]` nodes.

| Thread messages | Decoded bytes before | Decoded bytes after | Mounted rows before | Mounted rows after |
| --------------: | -------------------: | ------------------: | ------------------: | -----------------: |
|              20 |               32,847 |              32,866 |                  20 |                 20 |
|             500 |              814,448 |              81,842 |                 500 |                 50 |

The browser test verifies the scroll offset after prepending a page, then checks the streamed answer is visible and that saving it retains the older rows. Route integration covers timestamp ties, access checks and citations across a page boundary.

Native desktop behavior, real-provider chats, production latency and payloads for citation-heavy threads were not benchmarked.
