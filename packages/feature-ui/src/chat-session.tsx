'use client';

import { useChat } from '@ai-sdk/react';
import { toFetch, type OatTransport } from '@oat/client';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@oat/ui/components/alert';
import { cn } from '@oat/ui/lib/utils';
import { Button } from '@oat/ui/components/button';
import { InputGroup, InputGroupAddon, InputGroupTextarea } from '@oat/ui/components/input-group';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@oat/ui/components/message-scroller';
import { Spinner } from '@oat/ui/components/spinner';
import {
  IconAlertCircle,
  IconArrowUp,
  IconCornerDownLeft,
  IconPlayerStopFilled,
  IconX,
} from '@tabler/icons-react';
import { DefaultChatTransport } from 'ai';
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { describeChatError } from './chat-client';
import { DockControlsOutlet } from './note-dock-controls';
import { useFeatureUi } from './provider';
import type {
  ChatScope,
  ChatSources,
  ChatThreadDetail,
  ChatUIMessage,
} from '@oat/services/dto/chat';

import { AssistantMessage, UserMessage } from './chat-message';
import { ChatSessionContext, type ChatSessionApi } from './session-context';
import { useAssistantIntegration } from './assistant-integration';

/** Mirrors the server's per-message limit (`CHAT_LIMITS.userChars`). */
const MAX_QUESTION_CHARS = 8000;
const EMPTY_SOURCES: ChatSources = { citations: {}, documents: {} };
const RECIPE_LABELS = ['Summarize meeting', 'Decisions & next steps', 'Open questions'];
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });

function mergePageSources(current: ChatSources, page: ChatThreadDetail): ChatSources {
  const citations = { ...current.citations };
  const documents = { ...current.documents };
  for (const { metadata } of page.messages) {
    for (const { kind, id } of metadata?.citations ?? []) delete citations[`${kind}:${id}`];
    for (const { documentId } of metadata?.proposals ?? []) delete documents[documentId];
  }
  return {
    citations: { ...citations, ...page.sources.citations },
    documents: { ...documents, ...page.sources.documents },
  };
}

function holdThread(initialId: string | null) {
  let id = initialId;
  return {
    read: () => id,
    remember: (threadId: string) => {
      if (id !== null) return false;
      id = threadId;
      return true;
    },
  };
}

/**
 * The AI SDK transport for one session. Only the new question goes out (the server loads the history from
 * the thread, D-27); the thread id comes back as a header before any token, so later turns continue it.
 */
function createTransport(
  scope: ChatScope,
  thread: ReturnType<typeof holdThread>,
  transport: OatTransport,
  beforeSend: () => Promise<void>,
  onSendRejected: () => void,
  onThreadIdentified?: (id: string) => void,
) {
  const fetch = toFetch(transport);
  return new DefaultChatTransport<ChatUIMessage>({
    api: '/api/chat',
    prepareSendMessagesRequest: ({ messages }) => {
      const threadId = thread.read();
      return {
        body: {
          ...(threadId ? { threadId } : {}),
          scope,
          messages: messages.slice(-1),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      };
    },
    fetch: async (input, init) => {
      init?.signal?.throwIfAborted();
      try {
        await beforeSend();
      } catch (error) {
        if (!init?.signal?.aborted) onSendRejected();
        throw error;
      }
      init?.signal?.throwIfAborted();
      const res = await fetch(input, init);
      const id = res.headers.get('x-oat-thread-id');
      if (id && thread.remember(id) && !init?.signal?.aborted) onThreadIdentified?.(id);
      // A rate limit or service rejection precedes the turn. A disconnect or generic server
      // error can happen after persistence, so don't offer to replay those or stream errors.
      if (!id && (res.status === 429 || res.status === 503)) onSendRejected();
      return res;
    },
  });
}

export type DraftState<T> = readonly [T, Dispatch<SetStateAction<T>>];

export type ChatSessionProps = {
  scope: ChatScope;
  /** The saved thread this session continues; `null` for a new conversation. */
  threadId: string | null;
  initialMessages?: ChatUIMessage[];
  initialSources?: ChatSources;
  initialOlderCursor?: string | null | undefined;
  /** A new thread was created by the first question, or a turn was saved (refresh thread lists). */
  onThreadSaved?: (threadId: string) => void;
  onThreadIdentified?: (threadId: string) => void;
  onBusyChange?: (busy: boolean) => void;
  draftState?: DraftState<string | null>;
  placeholder: string;
  suggestions: readonly string[];
  emptyTitle: string;
  emptyDescription: string;
  layout?: 'page' | 'panel' | 'dock';
  /** Focus the question box on mount. */
  autoFocus?: boolean;
};

/**
 * One conversation: the AI SDK `useChat` over our UI message stream (`POST /api/chat`). Only the new question
 * is sent (the server keeps the history, D-27). When a turn ends, the saved thread is read back so citations
 * resolve against current access and proposals carry their server-side status.
 */
export function ChatSession({
  scope,
  threadId: initialThreadId,
  initialMessages = [],
  initialSources = EMPTY_SOURCES,
  initialOlderCursor = null,
  onThreadSaved,
  onThreadIdentified,
  onBusyChange,
  draftState,
  placeholder,
  suggestions,
  emptyTitle,
  emptyDescription,
  layout = 'page',
  autoFocus,
}: ChatSessionProps) {
  const { client, transport: hostTransport } = useFeatureUi();
  const integration = useAssistantIntegration();
  const lifecycle = useRef<AbortController | null>(null);
  // Mutable on purpose (set by the transport); never read during render.
  const [thread] = useState(() => holdThread(initialThreadId));
  const [sources, setSources] = useState<ChatSources>(initialSources);
  const [olderCursor, setOlderCursor] = useState(initialOlderCursor);
  const [olderStatus, setOlderStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const loadingOlder = useRef(false);
  const [savedIds, setSavedIds] = useState<ReadonlySet<string>>(
    () => new Set(initialMessages.map((m) => m.id)),
  );
  const onSaved = useRef(onThreadSaved);
  useEffect(() => {
    onSaved.current = onThreadSaved;
  });
  const [announcement, setAnnouncement] = useState('');
  const [sendRejected, setSendRejected] = useState(false);
  const localDraft = useState<string | null>(null);
  const [draft, setDraft] = draftState ?? localDraft;
  const refreshRef = useRef<(expectMessageId?: string) => Promise<void>>(async () => {});
  const finishedMessage = useRef<string | null>(null);

  const transport = useMemo(
    () =>
      createTransport(
        scope,
        thread,
        hostTransport,
        async () => {
          await integration.beforeSend?.(scope);
        },
        () => setSendRejected(true),
        onThreadIdentified,
      ),
    [scope, thread, hostTransport, integration, onThreadIdentified],
  );

  const chat = useChat<ChatUIMessage>({
    transport,
    messages: initialMessages,
    onFinish: ({ message, isAbort, isError }) => {
      if (lifecycle.current?.signal.aborted) return;
      if (message.metadata?.threadId) finishedMessage.current = message.id;
      // One announcement per turn for screen readers (the streamed text itself is not a live region).
      setAnnouncement(isAbort ? 'Stopped.' : isError ? '' : 'Answer ready.');
    },
  });
  const { messages, status, error, sendMessage, stop, setMessages, clearError } = chat;
  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    return () => {
      controller.abort();
      void stop();
    };
  }, [stop]);
  const statusRef = useRef({ status, sendRejected });
  useEffect(() => {
    statusRef.current = { status, sendRejected };
  });

  const rememberPage = useCallback((page: ChatThreadDetail) => {
    setSources((current) => mergePageSources(current, page));
    setSavedIds((current) => new Set([...current, ...page.messages.map((m) => m.id)]));
  }, []);

  async function loadOlder() {
    const id = thread.read();
    const signal = lifecycle.current?.signal;
    if (!id || !signal || signal.aborted || !olderCursor || loadingOlder.current) return;
    loadingOlder.current = true;
    setOlderStatus('loading');
    try {
      const page = await client.chat.thread(id, { before: olderCursor, signal });
      if (signal.aborted) return;
      setMessages((current) => {
        const ids = new Set(current.map((m) => m.id));
        return [...page.messages.filter((m) => !ids.has(m.id)), ...current];
      });
      rememberPage(page);
      setOlderCursor(page.olderCursor);
      setOlderStatus('idle');
    } catch {
      if (!signal.aborted) setOlderStatus('error');
    } finally {
      loadingOlder.current = false;
    }
  }

  const refreshMessage = useCallback(
    async (messageId: string) => {
      const id = thread.read();
      const signal = lifecycle.current?.signal;
      if (!id || !signal || signal.aborted) return false;
      const page = await client.chat.thread(id, { messageId, signal }).catch(() => null);
      if (!page || signal.aborted) return false;
      const updated = page.messages.find((m) => m.id === messageId);
      if (!updated) return false;
      setMessages((current) => current.map((m) => (m.id === messageId ? updated : m)));
      rememberPage(page);
      onSaved.current?.(id);
      return true;
    },
    [client, rememberPage, setMessages, thread],
  );

  const refresh = useCallback(
    async (expectMessageId?: string) => {
      const id = thread.read();
      const signal = lifecycle.current?.signal;
      if (!id || !signal || signal.aborted) return;
      for (let attempt = 0; attempt < 30; attempt++) {
        const detail = await client.chat.thread(id, { signal }).catch(() => null);
        if (signal.aborted) return;
        if (detail && (!expectMessageId || detail.messages.some((m) => m.id === expectMessageId))) {
          const { status, sendRejected } = statusRef.current;
          if (status === 'ready' || status === 'error') {
            const ids = new Set(detail.messages.map((m) => m.id));
            setMessages((current) => {
              const overlap = current.findIndex((m) => ids.has(m.id));
              const refreshed = [
                ...(overlap < 0
                  ? []
                  : current.slice(0, overlap).filter((m) => m.metadata?.threadId)),
                ...detail.messages,
              ];
              const rejected = sendRejected ? current.at(-1) : undefined;
              return rejected?.role === 'user' && !ids.has(rejected.id)
                ? [...refreshed, rejected]
                : refreshed;
            });
            rememberPage(detail);
          }
          onSaved.current?.(id);
          return;
        }
        await sleep(Math.min(100 * (attempt + 1), 500), signal);
      }
    },
    [setMessages, thread, client, rememberPage],
  );
  useEffect(() => {
    refreshRef.current = refresh;
  });

  const busy = status === 'submitted' || status === 'streaming';
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  useEffect(() => {
    if (busy || !finishedMessage.current) return;
    const id = finishedMessage.current;
    finishedMessage.current = null;
    void refreshRef.current(id);
  });
  const last = messages.at(-1);
  const rejected = error && sendRejected && last?.role === 'user' ? last : undefined;
  const rejectedQuestion = rejected?.parts.find((part) => part.type === 'text')?.text;
  const ask = useCallback(
    (text: string, { keepRejectedDraft = true } = {}) => {
      const question = text.trim().slice(0, MAX_QUESTION_CHARS);
      if (!question || busy) return;
      if (keepRejectedDraft) {
        setDraft((current) => {
          const composerText = current ?? rejectedQuestion;
          return composerText === question ? null : (composerText ?? null);
        });
      }
      clearError();
      setSendRejected(false);
      setAnnouncement('The assistant is answering…');
      void sendMessage({
        text: question,
        ...(rejected ? { messageId: rejected.id } : {}),
      });
    },
    [busy, clearError, sendMessage, rejected, rejectedQuestion, setDraft],
  );

  const api: ChatSessionApi = useMemo(
    () => ({
      threadId: thread.read,
      sources,
      isSaved: (id) => savedIds.has(id),
      refresh: refreshMessage,
      ask,
      busy,
    }),
    [sources, savedIds, refreshMessage, ask, busy, thread],
  );

  const failure = error ? describeChatError(error) : null;
  const composer = {
    busy,
    placeholder,
    autoFocus,
    value: draft ?? rejectedQuestion ?? '',
    onChange: setDraft,
    onSend: (text: string) => {
      setDraft(null);
      ask(text, { keepRejectedDraft: false });
    },
    onStop: () => void stop(),
  };
  const latestQuestion = messages.findLast((message) => message.role === 'user');
  const pendingQuestionId =
    latestQuestion && !latestQuestion.metadata?.threadId && !savedIds.has(latestQuestion.id)
      ? latestQuestion.id
      : undefined;

  return (
    <ChatSessionContext.Provider value={api}>
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col',
          messages.length === 0 && 'justify-center overflow-y-auto',
        )}
        data-testid="chat-session"
        data-status={status}
        data-empty={messages.length === 0}
      >
        <p role="status" className="sr-only" data-testid="chat-status">
          {announcement}
        </p>
        {layout === 'page' && messages.length > 0 && <h2 className="sr-only">Conversation</h2>}
        {messages.length === 0 ? (
          layout === 'dock' ? null : (
            <EmptyChat title={emptyTitle} description={emptyDescription} layout={layout} />
          )
        ) : (
          <MessageList
            messages={messages}
            busy={busy}
            lastId={last?.id}
            pendingQuestionId={pendingQuestionId}
            answerActions={layout === 'dock'}
            olderControl={
              olderCursor && (
                <div className="flex flex-col items-center gap-2 px-4 pt-5">
                  {olderStatus === 'error' && (
                    <p role="alert" className="text-copy-13 text-gray-900">
                      Couldn’t load older messages.
                    </p>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={olderStatus === 'loading' || busy}
                    onClick={() => void loadOlder()}
                  >
                    {olderStatus === 'loading' && <Spinner data-icon="inline-start" />}
                    Load older messages
                  </Button>
                </div>
              )
            }
          >
            {status === 'submitted' && last?.role === 'user' && (
              <p className="flex items-center gap-1.5 text-label-13 text-gray-900">
                <Spinner aria-hidden role={undefined} className="size-3.5" />
                Thinking…
              </p>
            )}
            {failure && (
              <Alert
                variant="destructive"
                role="alert"
                data-testid="chat-error"
                data-kind={failure.kind}
              >
                <IconAlertCircle />
                {rejectedQuestion && <AlertTitle>Couldn’t send your question.</AlertTitle>}
                <AlertDescription>{failure.message}</AlertDescription>
                {rejectedQuestion && (
                  <AlertAction>
                    <Button size="sm" variant="outline" onClick={() => ask(rejectedQuestion)}>
                      Retry
                    </Button>
                  </AlertAction>
                )}
              </Alert>
            )}
          </MessageList>
        )}
        {layout !== 'dock' && <Composer {...composer} />}
        {(layout === 'dock' || messages.length === 0) && (
          <div
            className={cn(
              'flex shrink-0 gap-1',
              layout === 'dock' ? 'overflow-x-auto p-2' : 'flex-wrap justify-center px-4 pb-4',
            )}
            data-testid="chat-suggestions"
          >
            {suggestions.map((s, index) => (
              <Button
                key={s}
                size="sm"
                variant={layout === 'dock' ? 'ghost' : 'secondary'}
                shape={layout === 'dock' ? 'rounded' : undefined}
                className={
                  layout === 'dock'
                    ? 'shrink-0'
                    : 'h-auto min-h-8 max-w-full text-start whitespace-normal'
                }
                disabled={busy || undefined}
                onClick={() => ask(s)}
              >
                {layout === 'dock' ? (RECIPE_LABELS[index] ?? s) : s}
              </Button>
            ))}
          </div>
        )}
        {layout === 'dock' && (
          <div className="flex shrink-0 items-end gap-2 px-2 pb-2">
            <DockControlsOutlet panel="assistant" />
            <Composer {...composer} compact />
          </div>
        )}
      </div>
    </ChatSessionContext.Provider>
  );
}

function MessageList({
  messages,
  answerActions,
  busy,
  lastId,
  pendingQuestionId,
  olderControl,
  children,
}: {
  messages: ChatUIMessage[];
  answerActions: boolean;
  busy: boolean;
  lastId: string | undefined;
  pendingQuestionId: string | undefined;
  olderControl: React.ReactNode;
  children: React.ReactNode;
}) {
  // Each answer's question (for a stale proposal's "Re-run").
  const questions = new Map<string, string>();
  let question: string | undefined;
  for (const message of messages) {
    if (message.role === 'user') {
      question = message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
    } else if (question !== undefined) {
      questions.set(message.id, question);
    }
  }
  // Follows the stream while the reader is at the end; leaves them alone once they scroll up.
  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller className="flex-1">
        <MessageScrollerViewport aria-label="Conversation" data-testid="chat-messages">
          {olderControl}
          <MessageScrollerContent className="gap-5 px-4 py-5">
            {messages.map((message) => {
              if (message.role !== 'user' && message.role !== 'assistant') return null;
              return (
                <MessageScrollerItem
                  key={message.id}
                  messageId={message.id}
                  scrollAnchor={message.id === pendingQuestionId}
                >
                  {message.role === 'user' ? (
                    <UserMessage message={message} />
                  ) : (
                    <AssistantMessage
                      message={message}
                      question={questions.get(message.id)}
                      streaming={busy && message.id === lastId}
                      actions={answerActions}
                    />
                  )}
                </MessageScrollerItem>
              );
            })}
            {children}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        {olderControl && (
          <MessageScrollerButton
            direction="start"
            aria-label="Scroll to older messages"
            title="Scroll to older messages"
          />
        )}
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

function EmptyChat({
  title,
  description,
  layout,
}: {
  title: string;
  description: string;
  layout: 'page' | 'panel';
}) {
  const { user } = useFeatureUi();
  const name = user.name?.trim();
  const firstName = name && !name.includes('@') ? name.split(/\s+/)[0] : 'there';
  return (
    <section
      className="flex shrink-0 flex-col items-center gap-2 px-4 pb-5 text-center"
      data-testid="chat-empty"
    >
      <h2
        className={cn(
          'max-w-full text-gray-1000',
          layout === 'panel' ? 'truncate text-heading-24' : 'text-heading-32',
        )}
      >
        Hello, {firstName}
      </h2>
      <p className="text-copy-16 text-gray-1000">{title}</p>
      <p className="text-copy-14 text-gray-900">{description}</p>
    </section>
  );
}

function Composer({
  busy,
  compact,
  placeholder,
  autoFocus,
  value,
  onChange,
  onSend,
  onStop,
}: {
  busy: boolean;
  compact?: boolean;
  placeholder: string;
  autoFocus?: boolean;
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const send = () => {
    if (busy || !value.trim()) return;
    onSend(value);
  };
  return (
    <form
      className={compact ? 'min-w-0 flex-1' : 'p-3 pt-0'}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <InputGroup
        variant="secondary"
        size={compact ? 'lg' : undefined}
        className={compact ? 'min-h-10 rounded-full' : undefined}
      >
        <InputGroupTextarea
          aria-label="Ask the assistant"
          data-testid="chat-input"
          value={value}
          rows={compact ? 1 : 2}
          maxLength={MAX_QUESTION_CHARS}
          placeholder={placeholder}
          autoFocus={autoFocus}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          className={cn(
            '[field-sizing:content]',
            compact
              ? 'max-h-[clamp(2rem,calc(57dvh-9rem),15rem)] min-h-0 overflow-y-auto data-[size=lg]:py-1.5'
              : 'max-h-60 min-h-16',
          )}
        />
        <InputGroupAddon
          align={compact ? 'inline-end' : 'block-end'}
          className={compact ? 'py-0' : undefined}
        >
          {!compact && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Clear message"
                title="Clear message"
                disabled={!value}
                onClick={() => onChange('')}
              >
                <IconX />
              </Button>
              <span className="flex flex-1 items-center gap-1.5 text-label-12 text-gray-900">
                <IconCornerDownLeft className="size-3.5 shrink-0" /> Shift + Enter for a new line
              </span>
            </>
          )}
          {busy ? (
            <Button
              type="button"
              size="icon-sm"
              shape={compact ? 'rounded' : undefined}
              variant="secondary"
              aria-label="Stop"
              data-testid="chat-stop"
              onClick={onStop}
            >
              <IconPlayerStopFilled />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon-sm"
              shape={compact ? 'rounded' : undefined}
              aria-label="Send"
              disabled={!value.trim()}
            >
              <IconArrowUp />
            </Button>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}
