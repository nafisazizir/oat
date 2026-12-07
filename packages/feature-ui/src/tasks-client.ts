'use client';

import type { TaskOwner } from '@oat/editor';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useFeatureUi } from './provider';
import type { TaskDueFilter, TaskListResponse, TaskStatus, TaskView } from './task-helpers';

export type TaskQuery = {
  view: TaskView;
  status: TaskStatus;
  due: TaskDueFilter;
  /** The viewer's local day. */
  today: string;
  workspaceId: string;
};

/**
 * The owner picker's people source for one note (`OatEditor` `onTaskAssigneeQuery`): workspace members and the
 * meeting's attendees from `/api/tasks/assignees`. Stable per document; errors read as "nobody" (a typed name
 * still works).
 */
export function useTaskAssignees(documentId: string) {
  const { client } = useFeatureUi();
  const requests = useRef(new Set<AbortController>());
  useEffect(() => {
    const pending = requests.current;
    return () => {
      for (const controller of pending) controller.abort();
      pending.clear();
    };
  }, [client, documentId]);
  return useCallback(
    async (q: string): Promise<TaskOwner[]> => {
      const controller = new AbortController();
      requests.current.add(controller);
      try {
        const result = await client.tasks.assignees(
          { documentId, q },
          { signal: controller.signal },
        );
        return controller.signal.aborted ? [] : result.people;
      } catch {
        return [];
      } finally {
        requests.current.delete(controller);
      }
    },
    [client, documentId],
  );
}

export type TasksState =
  | { status: 'loading'; data?: TaskListResponse }
  | { status: 'done'; data: TaskListResponse }
  | { status: 'error'; message: string; data?: TaskListResponse };

type TaskContinuation = {
  firstPage: TaskListResponse;
  data: TaskListResponse;
  status: 'loading' | 'done' | 'error';
};

/**
 * Loads `/api/tasks` for `query`; refetches when it changes or `attempt` is bumped. Only a previous result
 * for the same query can stay visible during a refresh.
 */
export function useTasks(query: TaskQuery, attempt: number) {
  const { client } = useFeatureUi();
  const { view, status, due, today, workspaceId } = query;
  const queryKey = JSON.stringify([view, status, due, today, workspaceId]);
  const key = JSON.stringify([queryKey, attempt]);
  const [result, setResult] = useState<
    { key: string; data: TaskListResponse } | { key: string; error: string } | undefined
  >();
  const [last, setLast] = useState<{ queryKey: string; data: TaskListResponse } | undefined>();
  const [continuation, setContinuation] = useState<TaskContinuation>();
  const continuationRequest = useRef<AbortController | null>(null);
  const staleData = last?.queryKey === queryKey ? last.data : undefined;

  useEffect(() => {
    const controller = new AbortController();
    client.tasks
      .list({ view, status, due, today, workspaceId }, { signal: controller.signal })
      .then(
        (data) => {
          if (controller.signal.aborted) return;
          setResult({ key, data });
          setLast({ queryKey, data });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setResult({
            key,
            error: error instanceof Error ? error.message : 'Couldn’t load your tasks.',
          });
        },
      );
    return () => {
      controller.abort();
      continuationRequest.current?.abort();
      continuationRequest.current = null;
    };
  }, [key, queryKey, client, view, status, due, today, workspaceId]);

  let state: TasksState = { status: 'loading', data: staleData };
  if (result?.key === key) {
    state =
      'data' in result
        ? { status: 'done', data: result.data }
        : { status: 'error', message: result.error, data: staleData };
  }
  const more = continuation?.firstPage === state.data ? continuation : undefined;
  const data = more?.data ?? state.data;

  async function loadMore() {
    const firstPage = state.data;
    if (state.status !== 'done' || !firstPage || !data?.nextCursor || continuationRequest.current)
      return;
    const controller = new AbortController();
    continuationRequest.current = controller;
    setContinuation({ firstPage, data, status: 'loading' });
    try {
      const page = await client.tasks.list(
        { view, status, due, today, workspaceId, cursor: data.nextCursor },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      const seen = new Set(data.items.map((item) => item.id));
      setContinuation({
        firstPage,
        data: {
          ...page,
          items: [...data.items, ...page.items.filter((item) => !seen.has(item.id))],
        },
        status: 'done',
      });
    } catch {
      if (!controller.signal.aborted) setContinuation({ firstPage, data, status: 'error' });
    } finally {
      if (continuationRequest.current === controller) continuationRequest.current = null;
    }
  }

  return {
    ...state,
    items: data?.items,
    nextCursor: data?.nextCursor,
    more: more?.status,
    loadMore,
  };
}
