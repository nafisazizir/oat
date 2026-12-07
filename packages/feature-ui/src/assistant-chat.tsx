'use client';

import { cn } from '@oat/ui';
import { announceChatSaved, NEW_WORKSPACE_CHAT_EVENT } from '@oat/ui/lib/assistant-events';
import { Button } from '@oat/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@oat/ui/components/dropdown-menu';
import { Alert, AlertAction, AlertDescription } from '@oat/ui/components/alert';
import { Item, ItemContent, ItemDescription, ItemTitle } from '@oat/ui/components/item';
import { Kbd, KbdGroup } from '@oat/ui/components/kbd';
import { useShortcutModifier } from '@oat/ui/hooks/use-app-shortcut';
import { Skeleton } from '@oat/ui/components/skeleton';
import { Spinner } from '@oat/ui/components/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@oat/ui/components/tooltip';
import {
  IconAlertCircle,
  IconFileText,
  IconHistory,
  IconMessage,
  IconMaximize,
  IconPlus,
  IconRefresh,
  IconX,
} from '@tabler/icons-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { isApiError, describeChatError } from './chat-client';
import { TargetLink, useFeatureUi } from './provider';
import type {
  ChatScope,
  ChatSources,
  ChatThreadList,
  ChatThreadSummary,
  ChatUIMessage,
} from '@oat/services/dto/chat';
import { formatDay } from './format';

import { ChatSession, type DraftState } from './chat-session';

type Active =
  | {
      state: 'ready';
      key: string;
      /** The conversation's own scope: a note thread opened from /assistant stays about that note. */
      scope: ChatScope;
      threadId: string | null;
      messages: ChatUIMessage[];
      sources?: ChatSources;
      olderCursor?: string | null;
    }
  | { state: 'loading'; key: string }
  | { state: 'error'; key: string; unavailable: boolean };

type History = ChatThreadList & { workspaceId: string; documentId?: string; loadedMore?: true };
type ThreadPagination = { loadingMore: boolean; loadMore?: () => void };
export type ConversationDraft = { threadId: string | null; text: string } | null;

const NOTE_SUGGESTIONS = [
  'Summarize this meeting in five bullets',
  'What did we decide, and who owns the next steps?',
  'What questions were left open?',
] as const;

const WORKSPACE_SUGGESTIONS = [
  'What did I discuss in meetings last week?',
  'List the open action items across my meetings',
  'What have customers said about pricing?',
] as const;

/**
 * The assistant with its conversations: a note's side panel (`layout="panel"`, scope = that note) or the
 * global Assistant page (`layout="page"`, scope = the workspace). Threads are private to the user (6.3); a new
 * conversation becomes a thread with its first question.
 */
export type AssistantChatProps = {
  scope: ChatScope;
  workspaceId: string;
  layout: 'panel' | 'page' | 'dock';
  onClose?: () => void;
  draftState?: DraftState<ConversationDraft>;
  selectedThreadId?: string | null;
  onThreadChange?(id: string | null): void;
};

export function AssistantChat({
  scope,
  workspaceId,
  layout,
  onClose,
  draftState,
  selectedThreadId,
  onThreadChange,
}: AssistantChatProps) {
  const { client, navigate, notify } = useFeatureUi();
  const shortcutModifier = useShortcutModifier();
  const listRequest = useRef<AbortController | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const documentId = scope.kind === 'document' ? scope.documentId : undefined;
  const [history, setHistory] = useState<History | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const currentHistory =
    history?.workspaceId === workspaceId && history.documentId === documentId ? history : null;
  const threads = currentHistory?.threads ?? null;
  const [busy, setBusy] = useState(false);
  const counter = useRef(0);
  const [draft, setDraft] = draftState ?? [];
  const [active, setActive] = useState<Active>(() => {
    const threadId = selectedThreadId ?? (draft?.text ? draft.threadId : null);
    return threadId
      ? { state: 'loading', key: threadId }
      : { state: 'ready', key: 'new-0', scope, threadId: null, messages: [] };
  });

  const [previousSelection, setPreviousSelection] = useState(selectedThreadId);
  if (selectedThreadId !== previousSelection) {
    setPreviousSelection(selectedThreadId);
    const currentId = active.state === 'ready' ? active.threadId : active.key;
    if (selectedThreadId !== undefined && selectedThreadId !== currentId) {
      setActive(
        selectedThreadId
          ? { state: 'loading', key: selectedThreadId }
          : { state: 'ready', key: `new-${active.key}`, scope, threadId: null, messages: [] },
      );
    }
  }

  const loadThreads = useCallback(
    (cursor?: string, unavailableId?: string) => {
      listRequest.current?.abort();
      const controller = new AbortController();
      listRequest.current = controller;
      const { signal } = controller;
      const scope = { workspaceId, ...(documentId ? { documentId } : {}) };
      return client.chat
        .threads(cursor ? { ...scope, cursor } : scope, { signal })
        .then(
          (result) => {
            if (signal.aborted) return;
            setHistory((current) => {
              if (current?.workspaceId !== workspaceId || current.documentId !== documentId)
                return { ...scope, ...result };
              if (!cursor) {
                if (!current.loadedMore) return { ...scope, ...result };
                const freshIds = new Set(result.threads.map(({ id }) => id));
                const older = current.threads.filter(
                  ({ id }) => id !== unavailableId && !freshIds.has(id),
                );
                return older.length
                  ? { ...current, threads: [...result.threads, ...older] }
                  : { ...scope, ...result };
              }
              const ids = new Set(current.threads.map(({ id }) => id));
              return {
                ...scope,
                threads: [...current.threads, ...result.threads.filter(({ id }) => !ids.has(id))],
                nextCursor: result.nextCursor,
                loadedMore: true,
              };
            });
            if (!cursor) setThreadError(null);
          },
          (error) => {
            if (signal.aborted) return;
            if (cursor) {
              notify.error('Couldn’t load more conversations.');
            } else {
              setThreadError(describeChatError(error).message);
            }
          },
        )
        .finally(() => {
          if (listRequest.current === controller) {
            listRequest.current = null;
            setLoadingMore(false);
          }
        });
    },
    [client, workspaceId, documentId, notify],
  );

  useEffect(() => {
    void loadThreads();
    return () => {
      listRequest.current?.abort();
      listRequest.current = null;
    };
  }, [loadThreads]);
  const nextCursor = currentHistory?.nextCursor;
  const pagination: ThreadPagination = {
    loadingMore,
    ...(nextCursor
      ? {
          loadMore: () => {
            if (listRequest.current) return;
            setLoadingMore(true);
            void loadThreads(nextCursor);
          },
        }
      : {}),
  };

  const newChat = useCallback(() => {
    setDraft?.(null);
    onThreadChange?.(null);
    counter.current += 1;
    setActive({
      state: 'ready',
      key: `new-${counter.current}`,
      scope,
      threadId: null,
      messages: [],
    });
  }, [onThreadChange, scope, setDraft]);

  useEffect(() => {
    if (layout !== 'page') return;
    const reset = (event: Event) => {
      if ((event as CustomEvent<{ workspaceId: string }>).detail?.workspaceId === workspaceId)
        newChat();
    };
    window.addEventListener(NEW_WORKSPACE_CHAT_EVENT, reset);
    return () => window.removeEventListener(NEW_WORKSPACE_CHAT_EVENT, reset);
  }, [layout, workspaceId, newChat]);

  const loadingThreadId = active.state === 'loading' ? active.key : null;
  useEffect(() => {
    if (!loadingThreadId) return;
    const controller = new AbortController();
    const id = loadingThreadId;
    client.chat.thread(id, { signal: controller.signal }).then(
      (detail) => {
        if (controller.signal.aborted) return;
        const { thread } = detail;
        setActive({
          state: 'ready',
          key: id,
          scope:
            thread.scope === 'document' && thread.documentId
              ? { kind: 'document', documentId: thread.documentId }
              : { kind: 'workspace', workspaceId: thread.workspaceId },
          threadId: id,
          messages: detail.messages,
          sources: detail.sources,
          olderCursor: detail.olderCursor,
        });
      },
      (error) => {
        if (controller.signal.aborted) return;
        const unavailable =
          isApiError(error) && (error.status === 404 || error.code === 'not_found');
        setActive({ state: 'error', key: id, unavailable });
        if (unavailable) void loadThreads(undefined, id);
      },
    );
    return () => controller.abort();
  }, [client, loadingThreadId, loadThreads]);

  const activeThreadId = active.state === 'ready' ? active.threadId : active.key;
  const pickThread = (id: string) => {
    if (id !== activeThreadId) setDraft?.(null);
    else if (draftState && active.state !== 'error') return;
    setActive({ state: 'loading', key: id });
    onThreadChange?.(id);
  };

  const rememberActiveThread = useCallback(
    (threadId: string) => {
      setDraft?.((current) => (current?.threadId === null ? { ...current, threadId } : current));
      setActive((current) =>
        current.state === 'ready' && current.threadId === null ? { ...current, threadId } : current,
      );
    },
    [setDraft],
  );
  const onThreadSaved = (threadId: string) => {
    onThreadChange?.(threadId);
    rememberActiveThread(threadId);
    announceChatSaved(workspaceId);
    void loadThreads();
  };

  const updateDraft: DraftState<string | null>[1] = useCallback(
    (update) => {
      setDraft?.((current) => {
        const text = current?.threadId === activeThreadId ? current.text : null;
        const next = typeof update === 'function' ? update(text) : update;
        return next === null ? null : { text: next, threadId: activeThreadId };
      });
    },
    [setDraft, activeThreadId],
  );
  const retryThreads = () => void loadThreads();
  const threadMenu = (
    <ThreadMenu
      threads={threads}
      error={threadError}
      activeId={activeThreadId}
      onPick={pickThread}
      onRetry={retryThreads}
      {...pagination}
    />
  );
  const listError = threadError ? (
    <Alert role="alert" className="mx-3 my-2">
      <IconAlertCircle />
      <AlertDescription>{threadError}</AlertDescription>
      <AlertAction>
        <Button size="sm" variant="ghost" onClick={retryThreads}>
          Retry
        </Button>
      </AlertAction>
    </Alert>
  ) : null;
  const session =
    active.state === 'loading' ? (
      <div
        className="flex flex-1 flex-col gap-6 p-4"
        role="status"
        aria-busy="true"
        aria-label="Loading conversation"
      >
        <Skeleton className="ms-auto h-9 w-2/3 rounded-xl" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    ) : active.state === 'error' ? (
      <div className="p-4">
        <Alert role="alert">
          <IconAlertCircle />
          <AlertDescription>
            {active.unavailable
              ? 'This conversation is no longer available.'
              : "Couldn't load this chat."}
          </AlertDescription>
          <AlertAction>
            <Button
              size="sm"
              variant="outline"
              onClick={
                active.unavailable
                  ? newChat
                  : () => setActive({ state: 'loading', key: active.key })
              }
            >
              {active.unavailable ? 'New chat' : 'Retry'}
            </Button>
          </AlertAction>
        </Alert>
      </div>
    ) : (
      <>
        {layout === 'page' && active.scope.kind === 'document' && (
          <p
            data-testid="note-thread-banner"
            className="mx-4 mt-3 flex items-center gap-2 rounded-lg bg-gray-100 px-3 py-2 text-copy-13 text-gray-900"
          >
            <IconFileText aria-hidden className="size-4 shrink-0" />
            <span className="flex-1">About one note; follow-ups stay within it.</span>
            <TargetLink
              target={{ kind: 'document', id: active.scope.documentId }}
              className="text-label-13 text-gray-1000 underline-offset-2 hover:underline"
            >
              Open note
            </TargetLink>
          </p>
        )}
        <ChatSession
          layout={layout}
          key={`${active.scope.kind}:${active.key}`}
          scope={active.scope}
          threadId={active.threadId}
          initialMessages={active.messages}
          initialOlderCursor={active.olderCursor}
          {...(active.sources ? { initialSources: active.sources } : {})}
          onThreadSaved={onThreadSaved}
          onBusyChange={layout === 'dock' ? setBusy : undefined}
          {...(draftState
            ? {
                draftState: [draft?.threadId === activeThreadId ? draft.text : null, updateDraft],
                onThreadIdentified: rememberActiveThread,
              }
            : {})}
          placeholder={
            layout === 'dock'
              ? 'Ask anything'
              : active.scope.kind === 'document'
                ? 'Ask about this note…'
                : 'Ask about your meetings…'
          }
          suggestions={documentId ? NOTE_SUGGESTIONS : WORKSPACE_SUGGESTIONS}
          emptyTitle={documentId ? 'Ask about this note' : 'Ask across your meetings'}
          emptyDescription={
            documentId
              ? 'Answers come from this note and its transcript, with sources you can click.'
              : 'Answers come from the notes and transcripts you can see in this workspace.'
          }
          autoFocus={layout !== 'page'}
        />
      </>
    );

  if (layout !== 'page') {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-gray-alpha-400 ps-4 pe-2">
          <h2 className="flex-1 truncate text-heading-14">Assistant</h2>
          {threadMenu}
          {layout === 'dock' && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Open conversation in Assistant"
              title="Open conversation in Assistant"
              disabled={!activeThreadId || busy}
              onClick={() =>
                activeThreadId && navigate({ kind: 'assistant', threadId: activeThreadId })
              }
            >
              <IconMaximize />
            </Button>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={newChat} />
              }
            >
              <IconPlus />
            </TooltipTrigger>
            <TooltipContent>New chat</TooltipContent>
          </Tooltip>
          {onClose && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Close assistant"
                    onClick={onClose}
                  />
                }
              >
                <IconX />
              </TooltipTrigger>
              <TooltipContent>
                Close
                {shortcutModifier && (
                  <KbdGroup>
                    <Kbd>{shortcutModifier === '⌘' ? '⌘' : 'Ctrl'}</Kbd>
                    <Kbd>J</Kbd>
                  </KbdGroup>
                )}
              </TooltipContent>
            </Tooltip>
          )}
        </header>
        {listError}
        {session}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <h1 className="sr-only">Assistant</h1>
      <nav
        aria-label="Conversations"
        className="hidden w-60 shrink-0 flex-col gap-2 border-e border-gray-alpha-400 p-3 md:flex"
      >
        <Button variant="secondary" size="sm" className="justify-start" onClick={newChat}>
          <IconPlus data-icon="inline-start" />
          New chat
        </Button>
        {listError}
        {(!threadError || (threads && threads.length > 0)) && (
          <ThreadList
            threads={threads}
            activeId={activeThreadId}
            onPick={pickThread}
            {...pagination}
          />
        )}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-gray-alpha-400 px-4 py-2 md:hidden">
          {threadMenu}
          <Button variant="ghost" size="sm" onClick={newChat}>
            <IconPlus data-icon="inline-start" />
            New chat
          </Button>
        </div>
        <div className="mx-auto flex min-h-0 w-full max-w-content flex-1 flex-col">{session}</div>
      </div>
    </div>
  );
}

function ThreadList({
  threads,
  activeId,
  onPick,
  loadingMore,
  loadMore,
}: {
  threads: ChatThreadSummary[] | null;
  activeId: string | null;
  onPick: (id: string) => void;
} & ThreadPagination) {
  if (threads === null) {
    return (
      <div className="flex flex-col gap-0.5" role="status" aria-label="Loading conversations">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-1 px-2.5 py-2">
            <Skeleton className="my-0.5 h-4 w-4/5" />
            <Skeleton className="my-0.5 h-3 w-1/3" />
          </div>
        ))}
      </div>
    );
  }
  if (threads.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
        <IconMessage className="size-6 text-gray-900" />
        <p className="text-heading-14">No conversations yet.</p>
        <p className="text-copy-13 text-gray-900">
          Start a chat to explore your notes. Your conversations stay private.
        </p>
      </div>
    );
  }
  return (
    <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto" data-testid="thread-list">
      {threads.map((thread) => (
        <li key={thread.id}>
          <Item
            size="xs"
            render={<button type="button" />}
            onClick={() => onPick(thread.id)}
            aria-current={thread.id === activeId ? 'true' : undefined}
            className="rounded-md text-start hover:bg-gray-alpha-100 active:bg-gray-alpha-200 aria-[current=true]:bg-gray-alpha-200 aria-[current=true]:hover:bg-gray-alpha-300"
          >
            <ItemContent className="min-w-0 gap-0">
              <ItemTitle className="w-full truncate text-label-14">
                {thread.title || 'Untitled conversation'}
              </ItemTitle>
              <ItemDescription className="text-copy-13 text-gray-1000 tabular-nums">
                {thread.scope === 'document' ? 'About a note · ' : ''}
                {formatDay(thread.updatedAt)}
              </ItemDescription>
            </ItemContent>
          </Item>
        </li>
      ))}
      {loadMore && (
        <li className="px-2.5 pt-2">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
            {loadingMore && <Spinner data-icon="inline-start" />}
            Load more
          </Button>
        </li>
      )}
    </ul>
  );
}

function ThreadMenu({
  threads,
  error,
  activeId,
  onPick,
  onRetry,
  loadingMore,
  loadMore,
}: {
  threads: ChatThreadSummary[] | null;
  error: string | null;
  activeId: string | null;
  onPick: (id: string) => void;
  onRetry: () => void;
} & ThreadPagination) {
  return (
    <DropdownMenu size="sm">
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label="Previous chats" />}
            />
          }
        >
          <IconHistory />
        </TooltipTrigger>
        <TooltipContent>Previous chats</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Previous chats</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {error && (
            <>
              <div role="alert" className="flex items-start gap-2 px-2 py-1.5 text-copy-13">
                <IconAlertCircle aria-hidden className="size-4 shrink-0" />
                {error}
              </div>
              <DropdownMenuItem closeOnClick={false} onClick={onRetry}>
                <IconRefresh />
                Retry
              </DropdownMenuItem>
            </>
          )}
          {!error && (threads === null || threads.length === 0) && (
            <DropdownMenuItem disabled>
              {threads === null ? 'Loading…' : 'No conversations yet'}
            </DropdownMenuItem>
          )}
          {threads?.map((thread) => (
            <DropdownMenuItem
              key={thread.id}
              onClick={() => onPick(thread.id)}
              className={cn(thread.id === activeId && 'bg-gray-alpha-200')}
            >
              <IconMessage />
              <span className="flex-1 truncate">{thread.title || 'Untitled conversation'}</span>
              <span className="text-copy-13 text-gray-900 tabular-nums">
                {formatDay(thread.updatedAt)}
              </span>
            </DropdownMenuItem>
          ))}
          {loadMore && (
            <DropdownMenuItem closeOnClick={false} disabled={loadingMore} onClick={loadMore}>
              {loadingMore && <Spinner />}
              Load more
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
