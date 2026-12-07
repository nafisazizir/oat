// @vitest-environment jsdom
import { createOatClient, OatApiError, type OatRequest, type OatResponse } from '@oat/client';
import { bridgeTransport } from '@oat/client/bridge';
import { requestNewWorkspaceChat } from '@oat/ui/lib/assistant-events';
import type {
  ChatProposal,
  ChatSources,
  ChatThreadDetail,
  ChatThreadSummary,
  ChatUIMessage,
} from '@oat/services/dto/chat';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AssistantChat, type ConversationDraft } from './assistant-chat';
import { ChatSession } from './chat-session';
import { AssistantIntegrationProvider, type AssistantIntegration } from './assistant-integration';
import { FeatureUiProvider, type FeatureUiAdapter, type LinkComponent } from './provider';

const scope = { kind: 'workspace', workspaceId: 'w' } as const;
const thread: ChatThreadSummary = {
  id: 'th1',
  workspaceId: 'w',
  scope: 'document',
  documentId: 'd1',
  title: 'Planning chat',
  createdAt: '2026-11-21T00:00:00Z',
  updatedAt: '2026-11-21T00:00:00Z',
};
const proposal: ChatProposal = {
  id: 'p1',
  documentId: 'd1',
  baseVersion: 3,
  summary: 'Clarify the plan',
  changes: [{ blockId: 'b1', before: 'Old plan', after: 'New plan' }],
  status: 'pending',
};
const sources: ChatSources = {
  documents: { d1: { title: 'Planning note' } },
  citations: {
    'block:b1': {
      kind: 'block',
      id: 'b1',
      documentId: 'd1',
      title: 'Planning note',
      text: 'The plan',
    },
    'seg:s1': {
      kind: 'seg',
      id: 's1',
      documentId: 'd1',
      title: 'Planning note',
      text: 'We agreed',
      speaker: 'Alex',
      startMs: 65000,
    },
  },
};
const messages: ChatUIMessage[] = [
  { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'What is the plan?' }] },
  {
    id: 'a1',
    role: 'assistant',
    metadata: { threadId: 'th1', proposals: [proposal] },
    parts: [{ type: 'text', text: '**The plan** [[block:b1]] and the discussion [[seg:s1]].' }],
  },
];
const detail = (status: ChatProposal['status'] = 'pending'): ChatThreadDetail => ({
  thread,
  messages: messages.map((message) => ({
    ...message,
    ...(message.metadata
      ? { metadata: { ...message.metadata, proposals: [{ ...proposal, status }] } }
      : {}),
    createdAt: thread.createdAt,
  })),
  sources,
  olderCursor: null,
});
const json = (value: unknown, status = 200): OatResponse => ({ status, json: async () => value });
function setup(
  handler: (request: OatRequest) => Promise<OatResponse> = async (request) =>
    json(request.path === '/api/chat/threads' ? { threads: [thread] } : detail()),
  integration?: AssistantIntegration,
) {
  const transport = vi.fn(handler);
  const value: FeatureUiAdapter = {
    client: createOatClient(transport),
    transport,
    navigate: vi.fn(),
    notify: { success: vi.fn(), error: vi.fn() },
    workspaceId: 'w',
    user: { id: 'u', name: 'Alex', email: 'alex@example.test' },
    searchSources: [],
  };
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FeatureUiProvider value={value}>
        <AssistantIntegrationProvider value={integration ?? {}}>
          {children}
        </AssistantIntegrationProvider>
      </FeatureUiProvider>
    );
  }
  return { transport, value, wrapper: Wrapper };
}
const sessionProps = {
  scope,
  threadId: null,
  placeholder: 'Ask…',
  suggestions: ['Summarize my notes'],
  emptyTitle: 'Ask across your meetings',
  emptyDescription: 'Answers cite your notes.',
};
async function send(text = 'Hello') {
  fireEvent.change(screen.getByRole('textbox', { name: 'Ask the assistant' }), {
    target: { value: text },
  });
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
}
function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let closed = false;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const push = (data: unknown) =>
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`));
  return {
    response(signal?: AbortSignal): OatResponse {
      signal?.addEventListener(
        'abort',
        () => {
          if (!closed) {
            closed = true;
            controller.error(new DOMException('Aborted', 'AbortError'));
          }
        },
        { once: true },
      );
      return {
        status: 200,
        headers: {
          'content-type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
          'x-oat-thread-id': 'th1',
        },
        body,
        json: async () => null,
      };
    },
    start(messageMetadata?: { threadId: string }) {
      push({
        type: 'start',
        messageId: 'stream-a',
        ...(messageMetadata ? { messageMetadata } : {}),
      });
      push({ type: 'text-start', id: 'text-1' });
    },
    text(delta: string) {
      push({ type: 'text-delta', id: 'text-1', delta });
    },
    fail() {
      push({ type: 'error', errorText: 'The answer stream failed.' });
      closed = true;
      controller.close();
    },
    finish() {
      push({ type: 'text-end', id: 'text-1' });
      push({ type: 'finish' });
      controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
      closed = true;
      controller.close();
    },
  };
}

describe('AssistantChat', () => {
  it('restores a follow-up to the same conversation after closing during its first stream', async () => {
    const reply = stream();
    const nextReply = stream();
    let releaseHeaders!: () => void;
    let sent = false;
    const env = setup(async (request) => {
      if (request.path === '/api/chat') {
        if (sent) return nextReply.response(request.signal);
        sent = true;
        return new Promise<OatResponse>((resolve) => {
          releaseHeaders = () => resolve(reply.response(request.signal));
        });
      }
      return json(request.path === '/api/chat/threads' ? { threads: [thread] } : detail());
    });
    function Note() {
      const draftState = useState<ConversationDraft>(null);
      const [open, setOpen] = useState(true);
      return open ? (
        <AssistantChat
          scope={{ kind: 'document', documentId: 'd1' }}
          workspaceId="w"
          layout="dock"
          draftState={draftState}
          onClose={() => setOpen(false)}
        />
      ) : (
        <button onClick={() => setOpen(true)}>Ask anything</button>
      );
    }
    render(<Note />, env);
    await send('What is the plan?');
    const draft = 'Who owns the next step?';
    fireEvent.change(screen.getByRole('textbox', { name: 'Ask the assistant' }), {
      target: { value: draft },
    });
    await act(async () => {
      releaseHeaders();
      reply.start({ threadId: thread.id });
      reply.text('The opening of the answer');
    });
    expect(await screen.findByText('The opening of the answer')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Close assistant' }));
    await userEvent.click(screen.getByRole('button', { name: 'Ask anything' }));
    const input = await screen.findByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask the assistant',
    });
    expect(input.value).toBe(draft);
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    const posts = env.transport.mock.calls.filter(([request]) => request.path === '/api/chat');
    expect(posts).toHaveLength(2);
    expect(posts[1]?.[0].body).toEqual(expect.objectContaining({ threadId: thread.id }));
    await act(async () => {
      nextReply.start();
      nextReply.finish();
    });
  });

  it('keeps a restored dock draft when reselecting its current conversation', async () => {
    const env = setup();
    const draft = 'Who owns the next step?';
    function Dock() {
      const draftState = useState<ConversationDraft>({ threadId: thread.id, text: draft });
      return <AssistantChat scope={scope} workspaceId="w" layout="dock" draftState={draftState} />;
    }
    render(<Dock />, env);
    const input = await screen.findByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask the assistant',
    });
    expect(input.value).toBe(draft);
    await userEvent.click(screen.getByRole('button', { name: 'Previous chats' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Planning chat/ }));
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask the assistant' }).value,
    ).toBe(draft);
    expect(
      env.transport.mock.calls.filter(([request]) => request.path.endsWith('/th1')),
    ).toHaveLength(1);
  });

  it('keeps loaded history and its continuation after saving a follow-up', async () => {
    const reply = stream();
    const older = { ...thread, id: 'th0', title: 'Older chat' };
    const oldest = { ...thread, id: 'th-oldest', title: 'Oldest chat' };
    const refreshed = { ...thread, title: 'Updated planning chat' };
    let saved = false;
    const env = setup(async (request) => {
      if (request.path === '/api/chat') return reply.response(request.signal);
      if (request.path === '/api/chat/threads') {
        if (request.query?.cursor === 'page-2')
          return json({ threads: [older], nextCursor: 'page-3' });
        if (request.query?.cursor === 'page-3')
          return json({ threads: [oldest], nextCursor: null });
        return json({ threads: [saved ? refreshed : thread], nextCursor: 'page-2' });
      }
      const history = detail();
      if (saved)
        history.messages.push({
          id: 'stream-a',
          role: 'assistant',
          parts: [{ type: 'text', text: 'Follow-up answer' }],
          createdAt: thread.createdAt,
        });
      return json(history);
    });
    render(
      <AssistantChat scope={scope} workspaceId="w" layout="page" selectedThreadId="th1" />,
      env,
    );
    await screen.findByTestId('chat-answer');
    expect(screen.getAllByRole('heading').map((heading) => heading.tagName)).toEqual([
      'H1',
      'H2',
      'H3',
    ]);
    expect(screen.getByRole('heading', { level: 2, name: 'Conversation' })).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await screen.findByRole('button', { name: /Older chat/ });
    await send('What should we do next?');
    await act(async () => {
      saved = true;
      reply.start({ threadId: 'th1' });
      reply.text('Follow-up answer');
      reply.finish();
    });
    await screen.findByRole('button', { name: /Updated planning chat/ });
    expect(screen.getAllByRole('button', { name: /Planning chat/i })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Older chat/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('button', { name: /Oldest chat/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it.each(['page', 'panel'] as const)(
    'sizes the %s greeting without changing its accessible name',
    (layout) => {
      const env = setup();
      env.value.user.name = 'Alexandertheverylongfirstname Morgan';
      render(<AssistantChat scope={scope} workspaceId="w" layout={layout} />, env);
      expect(
        screen.getByRole('heading', { name: 'Assistant', level: layout === 'page' ? 1 : 2 }),
      ).toBeTruthy();
      const heading = screen.getByRole('heading', { name: 'Hello, Alexandertheverylongfirstname' });
      expect(heading.className).toContain(
        layout === 'panel' ? 'text-heading-24' : 'text-heading-32',
      );
      expect(heading.classList.contains('truncate')).toBe(layout === 'panel');
    },
  );
  it.each([
    ['  Alex  Morgan  ', 'Alex'],
    ['', 'there'],
    ['   ', 'there'],
    ['x@studio.example', 'there'],
    ['  x@studio.example  ', 'there'],
  ])('greets by first name or a neutral fallback instead of email: %j', (name, greeting) => {
    const env = setup();
    env.value.user.name = name;
    render(<ChatSession {...sessionProps} layout="panel" />, env);
    expect(screen.getByRole('heading', { name: `Hello, ${greeting}` })).toBeTruthy();
    expect(screen.queryByText('Hello, x@studio.example')).toBeNull();
  });
  it('settles the document before streaming through the host transport', async () => {
    const current = stream();
    let release!: () => void;
    const beforeSend = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const env = setup(async (request) => current.response(request.signal), { beforeSend });
    const documentScope = { kind: 'document', documentId: 'd1' } as const;
    const view = render(<ChatSession {...sessionProps} scope={documentScope} />, env);
    await send('Read my latest edits');
    expect(beforeSend).toHaveBeenCalledWith(documentScope);
    expect(env.transport).not.toHaveBeenCalled();
    await act(async () => {
      release();
    });
    await waitFor(() => expect(env.transport).toHaveBeenCalledOnce());
    expect(env.transport.mock.calls[0]![0].body).toMatchObject({ scope: documentScope });
    view.unmount();
  });

  it('reports failed preflight without sending a question', async () => {
    const env = setup(undefined, {
      beforeSend: async () => {
        throw new Error('Your latest edits aren’t saved yet.');
      },
    });
    render(<ChatSession {...sessionProps} scope={{ kind: 'document', documentId: 'd1' }} />, env);
    await send();
    expect(await screen.findByText('Your latest edits aren’t saved yet.')).toBeTruthy();
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask the assistant' }).value,
    ).toBe('Hello');
    expect(env.transport).not.toHaveBeenCalled();
  });

  it('does not run document preflight for an empty question', async () => {
    const beforeSend = vi.fn();
    const env = setup(undefined, { beforeSend });
    render(<ChatSession {...sessionProps} />, env);
    fireEvent.submit(screen.getByTestId('chat-input').closest('form')!);
    expect(beforeSend).not.toHaveBeenCalled();
    expect(env.transport).not.toHaveBeenCalled();
  });

  it('uses a multiline secondary composer with a clear action and compact suggestions', async () => {
    const env = setup();
    render(<ChatSession {...sessionProps} />, env);
    const input = screen.getByRole('textbox', { name: 'Ask the assistant' });
    expect(input.getAttribute('rows')).toBe('2');
    expect(input.closest('[data-slot="input-group"]')?.className).toContain('bg-gray-100');
    expect(screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled')).toBe(true);
    const clear = screen.getByRole('button', { name: 'Clear message' });
    expect(clear.hasAttribute('disabled')).toBe(true);
    await userEvent.type(input, 'A draft');
    await userEvent.click(clear);
    expect((input as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByTestId('chat-suggestions').querySelector('button')?.className).toContain(
      'bg-gray-100',
    );
  });

  it('keeps the composer mounted when leaving the centered new-chat state', async () => {
    const current = stream();
    const env = setup(async (request) => current.response(request.signal));
    render(<ChatSession {...sessionProps} />, env);
    const input = screen.getByTestId('chat-input');
    expect(screen.getByTestId('chat-session').getAttribute('data-empty')).toBe('true');
    expect(screen.getByText('Hello, Alex')).toBeTruthy();
    expect(screen.getByTestId('chat-suggestions')).toBeTruthy();
    await send();
    expect(screen.queryByTestId('chat-empty')).toBeNull();
    expect(screen.getByTestId('chat-session').getAttribute('data-empty')).toBe('false');
    expect(screen.getByTestId('chat-input')).toBe(input);
  });

  it('renders titled citation chips and a deduplicated source-note footer', async () => {
    const env = setup();
    render(
      <ChatSession
        {...sessionProps}
        threadId="th1"
        initialMessages={messages}
        initialSources={sources}
      />,
      env,
    );
    const citation = screen.getByRole('button', { name: 'Source 1: Planning note' });
    expect(citation.getAttribute('title')).toBe('Planning note');
    expect(
      screen.getAllByRole('button', { name: /^Open source note\s*1 Planning note$/ }),
    ).toHaveLength(1);
    await userEvent.click(
      screen.getByRole('button', { name: /^Open source note\s*1 Planning note$/ }),
    );
    expect(env.value.navigate).toHaveBeenCalledWith({ kind: 'document', id: 'd1', blockId: 'b1' });
  });

  it('omits the source-note footer when saved citations are unavailable', () => {
    const env = setup();
    render(<ChatSession {...sessionProps} threadId="th1" initialMessages={messages} />, env);
    expect(screen.queryByTestId('answer-sources')).toBeNull();
    expect(screen.getAllByTestId('citation-chip')[0]?.getAttribute('data-state')).toBe(
      'unavailable',
    );
  });

  it('renders threads, loads messages and sources, and follows the selected thread scope', async () => {
    const env = setup();
    const onThreadChange = vi.fn();
    render(
      <AssistantChat scope={scope} workspaceId="w" layout="page" onThreadChange={onThreadChange} />,
      env,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Planning chat/ }));
    expect(await screen.findByText('The plan', { selector: 'strong' })).toBeTruthy();
    expect(screen.getByTestId('note-thread-banner')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Source 2: Planning note · 1:05 · Alex/ }),
    ).toBeTruthy();
    expect(onThreadChange).toHaveBeenCalledWith('th1');
    expect(env.transport).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/chat/threads', query: { workspaceId: 'w' } }),
    );
    expect(env.transport).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/chat/threads/th1' }),
    );
  });

  it('appends older desktop conversations and retries a failed page without changing selection', async () => {
    const older = { ...thread, id: 'th0', title: 'Older chat' };
    let attempts = 0;
    const env = setup(async (request) => {
      if (request.path !== '/api/chat/threads') return json(detail());
      if (!request.query?.cursor) return json({ threads: [thread], nextCursor: 'older' });
      if (++attempts === 1) throw new Error('Offline');
      return json({ threads: [thread, older], nextCursor: null });
    });
    render(
      <AssistantChat scope={scope} workspaceId="w" layout="page" selectedThreadId="th1" />,
      env,
    );
    await screen.findByTestId('chat-answer');
    const more = await screen.findByRole('button', { name: 'Load more' });
    await userEvent.click(more);
    await waitFor(() =>
      expect(env.value.notify.error).toHaveBeenCalledWith('Couldn’t load more conversations.'),
    );
    expect(screen.getByRole('button', { name: /Planning chat/ }).getAttribute('aria-current')).toBe(
      'true',
    );
    await userEvent.click(more);
    expect(await screen.findByRole('button', { name: /Older chat/ })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Planning chat/ })).toHaveLength(1);
    expect(screen.getByTestId('chat-answer')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(env.transport).toHaveBeenCalledWith(
      expect.objectContaining({ query: { workspaceId: 'w', cursor: 'older' } }),
    );
  });

  it.each(['page', 'panel'] as const)(
    'pages the Previous chats menu without closing it (%s)',
    async (layout) => {
      const env = setup(async (request) =>
        json(
          request.query?.cursor
            ? { threads: [{ ...thread, id: 'th0', title: 'Older chat' }], nextCursor: null }
            : { threads: [thread], nextCursor: 'older' },
        ),
      );
      render(
        <AssistantChat
          scope={layout === 'panel' ? { kind: 'document', documentId: 'd1' } : scope}
          workspaceId="w"
          layout={layout}
        />,
        env,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Previous chats' }));
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Load more' }));
      expect(await screen.findByRole('menuitem', { name: /Older chat/ })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: /Planning chat/ })).toBeTruthy();
      expect(screen.queryByRole('menuitem', { name: 'Load more' })).toBeNull();
      expect(env.transport).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            workspaceId: 'w',
            ...(layout === 'panel' ? { documentId: 'd1' } : {}),
            cursor: 'older',
          },
        }),
      );
    },
  );

  it('aborts an in-flight history continuation when the note changes', async () => {
    let finish: ((response: OatResponse) => void) | undefined;
    const env = setup(async (request) => {
      if (request.query?.cursor)
        return new Promise((resolve) => {
          finish = resolve;
        });
      return json(
        request.query?.documentId === 'd1'
          ? { threads: [thread], nextCursor: 'older' }
          : { threads: [], nextCursor: null },
      );
    });
    const props = { workspaceId: 'w', layout: 'panel' } as const;
    const { rerender } = render(
      <AssistantChat {...props} scope={{ kind: 'document', documentId: 'd1' }} />,
      env,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Previous chats' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Load more' }));
    const request = env.transport.mock.calls.find(([req]) => req.query?.cursor)?.[0];
    expect(request?.signal?.aborted).toBe(false);
    rerender(<AssistantChat {...props} scope={{ kind: 'document', documentId: 'd2' }} />);
    expect(request?.signal?.aborted).toBe(true);
    await screen.findByRole('menuitem', { name: 'No conversations yet' });
    await act(async () => finish?.(json({ threads: [thread], nextCursor: null })));
    expect(screen.queryByRole('menuitem', { name: /Planning chat/ })).toBeNull();
  });

  it('loads a URL-controlled initial thread and resets on external selection changes', async () => {
    const env = setup();
    const { rerender } = render(
      <AssistantChat scope={scope} workspaceId="w" layout="page" selectedThreadId="th1" />,
      env,
    );
    await screen.findByTestId('chat-answer');
    rerender(<AssistantChat scope={scope} workspaceId="w" layout="page" selectedThreadId={null} />);
    expect(await screen.findByText('Ask across your meetings')).toBeTruthy();
    expect(screen.queryByTestId('chat-answer')).toBeNull();
  });

  it('retries a failed saved conversation without changing the selection or sending a message', async () => {
    let attempts = 0;
    const env = setup(async (request) => {
      if (request.path === '/api/chat/threads') return json({ threads: [thread] });
      if (++attempts === 1) {
        return json({ error: { code: 'unavailable', message: 'Temporarily unavailable' } }, 503);
      }
      return json(detail());
    });
    const onThreadChange = vi.fn();
    render(
      <AssistantChat
        scope={scope}
        workspaceId="w"
        layout="page"
        selectedThreadId={thread.id}
        onThreadChange={onThreadChange}
      />,
      env,
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("Couldn't load this chat.");
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('What is the plan?')).toBeTruthy();
    expect(screen.getByTestId('chat-answer').textContent).toContain('The plan');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onThreadChange).not.toHaveBeenCalled();
    expect(env.transport.mock.calls.map(([{ method, path }]) => [method, path])).toEqual([
      ['GET', '/api/chat/threads'],
      ['GET', '/api/chat/threads/th1'],
      ['GET', '/api/chat/threads/th1'],
    ]);
  });

  it('resets an unsent draft when the sidebar requests a fresh workspace chat', async () => {
    const env = setup();
    const onThreadChange = vi.fn();
    const view = render(
      <AssistantChat
        scope={scope}
        workspaceId="w"
        layout="page"
        selectedThreadId={null}
        onThreadChange={onThreadChange}
      />,
      env,
    );
    const input = await screen.findByRole('textbox', { name: 'Ask the assistant' });
    fireEvent.change(input, { target: { value: 'Unsent draft' } });
    act(() => requestNewWorkspaceChat('another-workspace'));
    expect((input as HTMLTextAreaElement).value).toBe('Unsent draft');
    act(() => requestNewWorkspaceChat('w'));
    expect(
      (screen.getByRole('textbox', { name: 'Ask the assistant' }) as HTMLTextAreaElement).value,
    ).toBe('');
    expect(onThreadChange).toHaveBeenCalledWith(null);
    view.unmount();
    onThreadChange.mockClear();
    act(() => requestNewWorkspaceChat('w'));
    expect(onThreadChange).not.toHaveBeenCalled();
  });

  it('does not reset a document panel for a workspace new-chat request', async () => {
    const env = setup();
    render(
      <AssistantChat
        scope={{ kind: 'document', documentId: 'd1' }}
        workspaceId="w"
        layout="panel"
      />,
      env,
    );
    const input = await screen.findByRole('textbox', { name: 'Ask the assistant' });
    fireEvent.change(input, { target: { value: 'Note draft' } });
    act(() => requestNewWorkspaceChat('w'));
    expect((input as HTMLTextAreaElement).value).toBe('Note draft');
  });

  it('filters panel history to its note and supports new chat', async () => {
    const env = setup();
    render(
      <AssistantChat
        scope={{ kind: 'document', documentId: 'd1' }}
        workspaceId="w"
        layout="panel"
      />,
      env,
    );
    expect(await screen.findByText('Ask about this note')).toBeTruthy();
    expect(env.transport).toHaveBeenCalledWith(
      expect.objectContaining({ query: { workspaceId: 'w', documentId: 'd1' } }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.getByText('Ask about this note')).toBeTruthy();
  });

  it('shows empty history and retries a failed/offline thread list', async () => {
    let calls = 0;
    render(
      <AssistantChat scope={scope} workspaceId="w" layout="page" />,
      setup(async () => {
        if (++calls === 1) throw new OatApiError(0, 'unavailable', 'Disconnected');
        return json({ threads: [] });
      }),
    );
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining('offline'),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByText('No conversations yet.')).toBeTruthy();
    expect(screen.getByText('No conversations yet.').parentElement?.className).not.toContain(
      'border',
    );
  });

  it('shows the mobile history error instead of an empty state and reloads on Retry', async () => {
    const env = setup(async () => json({ threads: [thread] }));
    env.transport.mockRejectedValueOnce(new OatApiError(0, 'unavailable', 'Disconnected'));
    const user = userEvent.setup();
    render(<AssistantChat scope={scope} workspaceId="w" layout="page" />, env);

    await user.click(screen.getByRole('button', { name: 'Previous chats' }));
    const menu = within(await screen.findByRole('menu'));
    expect(await menu.findByText('You’re offline or the server can’t be reached.')).toBeTruthy();
    expect(menu.queryByText('No conversations yet')).toBeNull();

    await user.click(menu.getByRole('menuitem', { name: 'Retry' }));
    expect(await menu.findByRole('menuitem', { name: /Planning chat/ })).toBeTruthy();
    expect(menu.queryByText('You’re offline or the server can’t be reached.')).toBeNull();
    expect(env.transport).toHaveBeenCalledTimes(2);
  });

  it('keeps loaded conversations in the mobile menu when refreshing history fails', async () => {
    const env = setup(async (request) =>
      request.path === '/api/chat/threads'
        ? json({ error: { code: 'unavailable', message: 'History unavailable.' } }, 503)
        : json({ error: { code: 'not_found', message: 'Missing' } }, 404),
    );
    env.transport.mockResolvedValueOnce(json({ threads: [thread] }));
    const user = userEvent.setup();
    render(<AssistantChat scope={scope} workspaceId="w" layout="page" />, env);

    const previousChats = screen.getByRole('button', { name: 'Previous chats' });
    await user.click(previousChats);
    await user.click(await screen.findByRole('menuitem', { name: /Planning chat/ }));
    expect(await screen.findByText('This conversation is no longer available.')).toBeTruthy();
    await user.click(previousChats);

    const menu = within(await screen.findByRole('menu'));
    expect(await menu.findByText('History unavailable.')).toBeTruthy();
    expect(menu.getByRole('menuitem', { name: 'Retry' })).toBeTruthy();
    expect(menu.getByRole('menuitem', { name: /Planning chat/ })).toBeTruthy();
  });

  it('keeps a failed history refresh retryable after loading an older page', async () => {
    const older = { ...thread, id: 'th0', title: 'Older chat' };
    const newest = { ...thread, id: 'th2', title: 'Newest chat' };
    let firstPageRequests = 0;
    const env = setup(async (request) => {
      if (request.path !== '/api/chat/threads')
        return json({ error: { code: 'not_found', message: 'Missing' } }, 404);
      if (request.query?.cursor === 'older') return json({ threads: [older], nextCursor: null });
      if (++firstPageRequests === 1) return json({ threads: [thread], nextCursor: 'older' });
      if (firstPageRequests === 2)
        return json({ error: { code: 'unavailable', message: 'History unavailable.' } }, 503);
      return json({ threads: [newest], nextCursor: null });
    });
    const user = userEvent.setup();
    render(<AssistantChat scope={scope} workspaceId="w" layout="page" />, env);

    const previousChats = screen.getByRole('button', { name: 'Previous chats' });
    await user.click(previousChats);
    await user.click(await screen.findByRole('menuitem', { name: /Planning chat/ }));
    expect(await screen.findByText('This conversation is no longer available.')).toBeTruthy();
    await user.click(previousChats);

    const menu = within(await screen.findByRole('menu'));
    expect(await menu.findByText('History unavailable.')).toBeTruthy();
    await user.click(menu.getByRole('menuitem', { name: 'Load more' }));
    expect(await menu.findByRole('menuitem', { name: /Older chat/ })).toBeTruthy();
    expect(menu.getByText('History unavailable.')).toBeTruthy();

    await user.click(menu.getByRole('menuitem', { name: 'Retry' }));
    expect(await menu.findByRole('menuitem', { name: /Newest chat/ })).toBeTruthy();
    expect(menu.getByRole('menuitem', { name: /Older chat/ })).toBeTruthy();
    expect(menu.queryByText('History unavailable.')).toBeNull();
    expect(menu.queryByRole('menuitem', { name: 'Retry' })).toBeNull();
  });

  it('shows missing conversation errors and permits starting again', async () => {
    render(
      <AssistantChat scope={scope} workspaceId="w" layout="page" selectedThreadId="gone" />,
      setup(async (request) =>
        json(
          request.path === '/api/chat/threads'
            ? { threads: [] }
            : { error: { code: 'not_found', message: 'Missing' } },
          request.path === '/api/chat/threads' ? 200 : 404,
        ),
      ),
    );
    expect(await screen.findByText('This conversation is no longer available.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    await userEvent.click(screen.getAllByRole('button', { name: 'New chat' })[0]!);
    expect(await screen.findByText('Ask across your meetings')).toBeTruthy();
  });
});

describe('ChatSession transport and navigation', () => {
  it.each(['retry', 'edit'] as const)(
    'lets the user %s a rejected send without duplicating the question',
    async (action) => {
      const question = 'What is the plan?';
      const expected = action === 'retry' ? question : 'What is the updated plan?';
      const reply = stream();
      const env = setup(async (request) =>
        env.transport.mock.calls.length === 1
          ? json({ error: { message: 'Service unavailable' } }, 503)
          : reply.response(request.signal),
      );
      render(<ChatSession {...sessionProps} />, env);
      await send(question);
      const alert = await screen.findByTestId('chat-error');
      const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask the assistant' });
      expect(input.value).toBe(question);
      if (action === 'retry') {
        await userEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
      } else {
        await send(expected);
      }
      await act(async () => {
        reply.start();
        reply.text('Here is the plan.');
        reply.finish();
      });
      expect(await screen.findByText('Here is the plan.')).toBeTruthy();
      expect(screen.getAllByText(expected)).toHaveLength(1);
      if (action === 'edit') expect(screen.queryByText(question)).toBeNull();
      expect(input.value).toBe('');
      expect(screen.queryByTestId('chat-error')).toBeNull();
      expect(env.transport).toHaveBeenCalledTimes(2);
      expect(env.transport.mock.calls[1]?.[0].body).toEqual(
        expect.objectContaining({
          messages: [expect.objectContaining({ parts: [{ type: 'text', text: expected }] })],
        }),
      );
    },
  );

  it('keeps the rejected draft when a dock suggestion is also rejected', async () => {
    const env = setup(async () => json({ error: { message: 'Service unavailable' } }, 503));
    render(<ChatSession {...sessionProps} layout="dock" />, env);
    const question = 'What should we do next?';
    await send(question);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask the assistant' });
    await screen.findByRole('button', { name: 'Retry' });
    expect(input.value).toBe(question);
    await userEvent.click(screen.getByRole('button', { name: 'Summarize meeting' }));
    await screen.findByRole('button', { name: 'Retry' });
    expect(env.transport).toHaveBeenCalledTimes(2);
    expect(input.value).toBe(question);
  });

  it.each(['unchanged', 'edited'] as const)(
    'only clears an unchanged composer when resending an %s dock suggestion',
    async (draft) => {
      const reply = stream();
      const env = setup(async (request) =>
        env.transport.mock.calls.length === 1
          ? json({ error: { message: 'Service unavailable' } }, 503)
          : reply.response(request.signal),
      );
      render(<ChatSession {...sessionProps} layout="dock" />, env);
      const user = userEvent.setup();
      const suggestion = screen.getByRole('button', { name: 'Summarize meeting' });
      await user.click(suggestion);
      await screen.findByRole('button', { name: 'Retry' });
      const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask the assistant' });
      expect(input.value).toBe('Summarize my notes');
      const edit = ' with action items';
      if (draft === 'edited') await user.type(input, edit);
      await user.click(suggestion);
      await act(async () => {
        reply.start();
        reply.text('Here is the summary.');
        reply.finish();
      });
      expect(await screen.findByText('Here is the summary.')).toBeTruthy();
      expect(input.value).toBe(draft === 'edited' ? `Summarize my notes${edit}` : '');
      expect(screen.getAllByText('Summarize my notes')).toHaveLength(1);
      expect(env.transport).toHaveBeenCalledTimes(2);
    },
  );

  it('does not offer a resend when the answer stream fails after accepting the question', async () => {
    const reply = stream();
    const env = setup(async (request) => reply.response(request.signal));
    render(<ChatSession {...sessionProps} />, env);
    await send('What is the plan?');
    await act(async () => reply.fail());
    const alert = await screen.findByTestId('chat-error');
    expect(alert.textContent).toContain('The answer stream failed.');
    expect(within(alert).queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask the assistant' }).value,
    ).toBe('');
    expect(env.transport).toHaveBeenCalledTimes(1);
  });

  it('keeps a rejected follow-up when an earlier turn finishes refreshing', async () => {
    const reply = stream();
    const history = detail();
    history.messages.push({
      id: 'stream-a',
      role: 'assistant',
      parts: [{ type: 'text', text: 'Saved answer.' }],
      createdAt: thread.createdAt,
    });
    let finishRefresh!: (response: OatResponse) => void;
    const pending = new Promise<OatResponse>((resolve) => {
      finishRefresh = resolve;
    });
    const onThreadSaved = vi.fn();
    let sent = false;
    const env = setup(async (request) => {
      if (request.path !== '/api/chat') return pending;
      if (sent) return json({ error: { message: 'Service unavailable' } }, 503);
      sent = true;
      return reply.response(request.signal);
    });
    render(<ChatSession {...sessionProps} onThreadSaved={onThreadSaved} />, env);
    await send();
    await act(async () => {
      reply.start({ threadId: 'th1' });
      reply.text('Saved answer.');
      reply.finish();
    });
    await waitFor(() => expect(env.transport).toHaveBeenCalledTimes(2));
    const question = 'What is next?';
    await send(question);
    await screen.findByRole('button', { name: 'Retry' });
    await act(async () => finishRefresh(json(history)));
    expect(onThreadSaved).toHaveBeenCalledWith('th1');
    expect(within(screen.getByTestId('chat-messages')).getByText(question)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('reuses a new thread id returned through bridge stream headers on the next turn', async () => {
    const listeners = new Map<string, (value: unknown) => void>();
    const invoke = vi.fn(async (channel: string) => {
      if (channel !== 'api:stream-open') return { ok: true };
      const reply = stream();
      reply.start();
      reply.text('Bridge answer');
      reply.finish();
      const response = reply.response();
      listeners.get('api:stream-chunk')?.({
        streamId: 'bridge-stream',
        chunk: await new Response(response.body).text(),
      });
      listeners.get('api:stream-end')?.({ streamId: 'bridge-stream' });
      return {
        ok: true,
        value: { streamId: 'bridge-stream', status: 200, headers: response.headers },
      };
    });
    const transport = bridgeTransport({
      invoke,
      subscribe(channel: string, listener: (value: unknown) => void) {
        listeners.set(channel, listener);
        return () => listeners.delete(channel);
      },
    } as Parameters<typeof bridgeTransport>[0]);
    const env = setup(transport);
    render(<ChatSession {...sessionProps} />, env);
    await send();
    expect(await screen.findByText('Bridge answer')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId('chat-session').getAttribute('data-status')).toBe('ready'),
    );
    await send('Follow up through the bridge');
    expect(invoke).toHaveBeenLastCalledWith(
      'api:stream-open',
      expect.objectContaining({ body: expect.objectContaining({ threadId: 'th1' }) }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('chat-session').getAttribute('data-status')).toBe('ready'),
    );
    expect(invoke.mock.calls.filter(([channel]) => channel === 'api:stream-open')).toHaveLength(2);
  });

  it('streams a real AI SDK SSE reply and carries the returned thread id to follow-ups', async () => {
    let current = stream();
    const env = setup(async (request) => current.response(request.signal));
    render(<ChatSession {...sessionProps} />, env);
    expect(screen.getByText('Ask across your meetings')).toBeTruthy();
    await send();
    await act(async () => {
      current.start();
      current.text('Hello from ');
    });
    expect(await screen.findByText('Hello from')).toBeTruthy();
    await act(async () => {
      current.text('the assistant');
      current.finish();
    });
    expect(await screen.findByText('Hello from the assistant')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId('chat-session').getAttribute('data-status')).toBe('ready'),
    );
    expect(env.transport).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/api/chat',
        method: 'POST',
        stream: true,
        body: expect.objectContaining({
          scope,
          messages: [
            expect.objectContaining({ role: 'user', parts: [{ type: 'text', text: 'Hello' }] }),
          ],
        }),
      }),
    );
    current = stream();
    await send('Follow up');
    expect(env.transport).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: expect.objectContaining({ threadId: 'th1' }) }),
    );
    await act(async () => {
      current.start();
      current.text('Second answer');
      current.finish();
    });
    expect(await screen.findByText('Second answer')).toBeTruthy();
  });

  it('resolves saved sources without remounting a new session when its URL selection updates', async () => {
    const current = stream();
    const env = setup(async (request) => {
      if (request.path === '/api/chat') return current.response(request.signal);
      if (request.path === '/api/chat/threads') return json({ threads: [thread] });
      return json({
        ...detail(),
        messages: [
          {
            id: 'stream-a',
            role: 'assistant',
            parts: [{ type: 'text', text: 'Saved [[block:b1]]' }],
            metadata: { threadId: 'th1' },
          },
        ],
      });
    });
    function Host() {
      const [id, setId] = useState<string | null>(null);
      return (
        <AssistantChat
          scope={scope}
          workspaceId="w"
          layout="page"
          selectedThreadId={id}
          onThreadChange={setId}
        />
      );
    }
    render(<Host />, env);
    await send();
    await act(async () => {
      current.start({ threadId: 'th1' });
      current.text('Saved [[block:b1]]');
    });
    expect((await screen.findByTestId('citation-chip')).getAttribute('data-state')).toBe('pending');
    fireEvent.change(screen.getByRole('textbox', { name: 'Ask the assistant' }), {
      target: { value: 'Next question' },
    });
    await act(async () => current.finish());
    expect(await screen.findByRole('button', { name: 'Source 1: Planning note' })).toBeTruthy();
    expect(
      (screen.getByRole('textbox', { name: 'Ask the assistant' }) as HTMLTextAreaElement).value,
    ).toBe('Next question');
  });

  it('aborts the in-flight stream at the host transport on unmount', async () => {
    const current = stream();
    const env = setup(async (request) => current.response(request.signal));
    const { unmount } = render(<ChatSession {...sessionProps} />, env);
    await send();
    await act(async () => {
      current.start();
      current.text('Still answering');
    });
    await screen.findByText('Still answering');
    const signal = env.transport.mock.calls[0]?.[0].signal;
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('aborts a stream when switching to another thread', async () => {
    const current = stream();
    const env = setup(async (request) =>
      request.path === '/api/chat'
        ? current.response(request.signal)
        : json(request.path === '/api/chat/threads' ? { threads: [thread] } : detail()),
    );
    render(<AssistantChat scope={scope} workspaceId="w" layout="page" />, env);
    await screen.findByRole('button', { name: /Planning chat/ });
    await send();
    const signal = env.transport.mock.calls.find(([request]) => request.path === '/api/chat')?.[0]
      .signal;
    await userEvent.click(screen.getByRole('button', { name: /Planning chat/ }));
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByTestId('proposal-card')).toBeTruthy();
  });

  it('stops from the composer button', async () => {
    const current = stream();
    const env = setup(async (request) => current.response(request.signal));
    render(<ChatSession {...sessionProps} />, env);
    await send();
    await userEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    expect(env.transport.mock.calls[0]?.[0].signal?.aborted).toBe(true);
  });

  it('navigates citations to document block and segment/time AppTargets', async () => {
    const env = setup();
    render(
      <ChatSession
        {...sessionProps}
        threadId="th1"
        initialMessages={messages}
        initialSources={sources}
      />,
      env,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Source 1: Planning note' }));
    expect(env.value.navigate).toHaveBeenLastCalledWith({
      kind: 'document',
      id: 'd1',
      blockId: 'b1',
    });
    await userEvent.click(screen.getByRole('button', { name: /Source 2:/ }));
    expect(env.value.navigate).toHaveBeenLastCalledWith({
      kind: 'document',
      id: 'd1',
      segmentId: 's1',
      timeMs: 65000,
    });
  });

  it('allows the web bridge to handle open-note citations in place', async () => {
    const integration = { openCitation: vi.fn(() => true) };
    const env = setup(undefined, integration);
    render(
      <ChatSession {...sessionProps} initialMessages={messages} initialSources={sources} />,
      env,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Source 1: Planning note' }));
    expect(integration.openCitation).toHaveBeenCalledWith(sources.citations['block:b1']);
    expect(env.value.navigate).not.toHaveBeenCalled();
  });

  it('uses host links for document links and sanitizes model markdown', async () => {
    const env = setup();
    const Link: LinkComponent = (props) => <a {...props} data-host-link />;
    env.value.Link = Link;
    env.value.hrefFor = (target) => (target.kind === 'document' ? `/note/${target.id}` : '/');
    render(
      <ChatSession
        {...sessionProps}
        initialMessages={[
          {
            id: 'a',
            role: 'assistant',
            parts: [
              {
                type: 'text',
                text: '[Open note](/d/d1?block=b1) <script>bad()</script> [unsafe](javascript:alert(1))',
              },
            ],
          },
        ]}
      />,
      env,
    );
    const link = screen.getByRole('link', { name: 'Open note' });
    expect(link.getAttribute('href')).toBe('/note/d1');
    expect(link.hasAttribute('data-host-link')).toBe(true);
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it.each([
    ['offline', 0, 'unavailable', 'Disconnected'],
    ['error', 500, 'internal_error', 'Try again later'],
    ['rate_limited', 429, 'rate_limited', 'Slow down'],
  ])('describes %s send failures', async (kind, status, code, message) => {
    render(
      <ChatSession {...sessionProps} />,
      setup(async () => {
        if (status === 0) throw new OatApiError(status, code, message);
        return json({ error: { code, message } }, status);
      }),
    );
    await send();
    expect((await screen.findByTestId('chat-error')).getAttribute('data-kind')).toBe(kind);
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });
});

describe('proposal decisions', () => {
  it('keeps an approved proposal closed when its saved message cannot be refreshed', async () => {
    let reads = 0;
    const env = setup(async (request) => {
      if (request.method === 'POST') {
        return json({
          proposal: { ...proposal, status: 'applied' },
          document: { id: 'd1', version: 4 },
        });
      }
      if (++reads === 1) return json({ error: { message: 'Service unavailable' } }, 503);
      return json({ ...detail('applied'), sources: { ...sources, documents: {} } });
    });
    render(
      <ChatSession
        {...sessionProps}
        threadId="th1"
        initialMessages={messages}
        initialSources={sources}
      />,
      env,
    );
    const card = screen.getByTestId('proposal-card');
    await userEvent.click(within(card).getByRole('button', { name: 'Approve' }));

    expect(env.value.notify.success).toHaveBeenCalledWith('Change applied', expect.anything());
    expect(env.transport).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'GET', query: { messageId: messages[1]!.id } }),
    );
    expect(card.getAttribute('data-status')).toBe('applied');
    expect(within(card).queryByRole('button', { name: /Approve|Reject/ })).toBeNull();

    expect(await within(card).findByRole('status')).toHaveProperty(
      'textContent',
      'The latest details for this edit couldn’t be loaded.',
    );
    await userEvent.click(within(card).getByRole('button', { name: 'Retry' }));
    expect(await within(card).findByText('A note you can’t open anymore')).toBeTruthy();
    expect(within(card).queryByRole('status')).toBeNull();
    expect(card.getAttribute('data-status')).toBe('applied');
    expect(env.transport.mock.calls.map(([request]) => request.method)).toEqual([
      'POST',
      'GET',
      'GET',
    ]);
  });

  it('refreshes an approved proposal without losing a rejected follow-up', async () => {
    let status: ChatProposal['status'] = 'pending';
    const env = setup(async (request) => {
      if (request.path === '/api/chat')
        return json({ error: { message: 'Service unavailable' } }, 503);
      if (request.method === 'POST') {
        status = 'applied';
        return json({ proposal: { ...proposal, status }, document: { id: 'd1', version: 4 } });
      }
      return json(detail(status));
    });
    render(
      <ChatSession
        {...sessionProps}
        threadId="th1"
        initialMessages={messages}
        initialSources={sources}
      />,
      env,
    );
    const question = 'What should we do next?';
    await send(question);
    await screen.findByRole('button', { name: 'Retry' });
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(screen.getByTestId('proposal-card').getAttribute('data-status')).toBe('applied'),
    );
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(screen.getByTestId('chat-messages')).getByText(question)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it.each(['approve', 'reject'] as const)(
    'sends %s and refreshes the persisted proposal',
    async (decision) => {
      let status: ChatProposal['status'] = 'pending';
      const env = setup(async (request) => {
        if (request.method === 'POST') {
          status = decision === 'approve' ? 'applied' : 'rejected';
          return json({
            proposal: { ...proposal, status },
            ...(decision === 'approve' ? { document: { id: 'd1', version: 4 } } : {}),
          });
        }
        return json(detail(status));
      });
      render(
        <ChatSession
          {...sessionProps}
          threadId="th1"
          initialMessages={messages}
          initialSources={sources}
        />,
        env,
      );
      await userEvent.click(
        screen.getByRole('button', { name: decision === 'approve' ? 'Approve' : 'Reject' }),
      );
      await waitFor(() =>
        expect(screen.getByTestId('proposal-card').getAttribute('data-status')).toBe(status),
      );
      expect(env.transport).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'POST',
          path: '/api/chat/threads/th1/proposals/p1',
          body: { decision },
        }),
      );
      if (decision === 'approve')
        expect(env.value.notify.success).toHaveBeenCalledWith(
          'Change applied',
          expect.objectContaining({ description: 'Planning note' }),
        );
      expect(env.transport).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'GET',
          path: '/api/chat/threads/th1',
          query: { messageId: messages[1]!.id },
        }),
      );
    },
  );

  it('lets the editor bridge settle, apply and release around approval', async () => {
    const application = { applied: vi.fn(async () => {}), release: vi.fn() };
    const prepareProposal = vi.fn(async () => application);
    const env = setup(
      async (request) =>
        json(
          request.method === 'POST'
            ? { proposal: { ...proposal, status: 'applied' }, document: { id: 'd1', version: 4 } }
            : detail('applied'),
        ),
      { prepareProposal },
    );
    render(
      <ChatSession
        {...sessionProps}
        threadId="th1"
        initialMessages={messages}
        initialSources={sources}
      />,
      env,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(application.release).toHaveBeenCalledOnce());
    expect(prepareProposal).toHaveBeenCalledWith(proposal);
    expect(application.applied).toHaveBeenCalledWith(
      expect.objectContaining({ document: { id: 'd1', version: 4 } }),
    );
    expect(env.value.notify.success).toHaveBeenCalledWith('Change applied to this note');
  });

  it('keeps unsaved editor edits safe when preparation refuses approval', async () => {
    const env = setup(undefined, {
      prepareProposal: async () => {
        throw new Error('Your latest edits aren’t saved yet.');
      },
    });
    render(
      <ChatSession
        {...sessionProps}
        threadId="th1"
        initialMessages={messages}
        initialSources={sources}
      />,
      env,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Your latest edits aren’t saved yet.',
    );
    expect(env.transport.mock.calls.some(([request]) => request.method === 'POST')).toBe(false);
  });

  it('reports a failed decision, releases the bridge, and restores controls', async () => {
    const release = vi.fn();
    const env = setup(
      async (request) =>
        request.method === 'POST'
          ? json({ error: { code: 'forbidden', message: 'Read only' } }, 403)
          : json(detail()),
      { prepareProposal: async () => ({ applied: vi.fn(), release }) },
    );
    render(
      <ChatSession
        {...sessionProps}
        threadId="th1"
        initialMessages={messages}
        initialSources={sources}
      />,
      env,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Read only')).toBeTruthy();
    expect(release).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(false),
    );
  });
});
