'use client';

import { OatApiError } from '@oat/client';
import { useCallback, useEffect, useState, type ClipboardEvent } from 'react';

import { MAX_SEARCH_QUERY_LENGTH, SEARCH_QUERY_TOO_LONG_MESSAGE, type SearchType } from './helpers';
import { useFeatureUi } from './provider';
import { searchSources, type SearchResult } from './sources';

type SearchFailure = { status: 'validation' | 'error'; message: string };

export type SearchState =
  | { status: 'idle' }
  | ({ status: 'loading'; query: string } & Partial<SearchResult>)
  | ({ status: 'done'; query: string } & SearchResult)
  | (SearchFailure & { query: string });

export function useSearchInput(query: string, onQueryChange: (query: string) => void) {
  const [rejectedFor, setRejectedFor] = useState<string>();
  const changeQuery = useCallback(
    (next: string) => {
      setRejectedFor(undefined);
      onQueryChange(next);
    },
    [onQueryChange],
  );
  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    const selectedLength = (selectionEnd ?? 0) - (selectionStart ?? 0);
    const pasted = event.clipboardData.getData('text/plain').replace(/[\r\n]/g, '');
    if (value.length - selectedLength + pasted.length > MAX_SEARCH_QUERY_LENGTH) {
      event.preventDefault();
      setRejectedFor(query);
    } else {
      setRejectedFor(undefined);
    }
  }
  return {
    changeQuery,
    inputProps: { maxLength: MAX_SEARCH_QUERY_LENGTH, onPaste },
    pasteMessage: rejectedFor === query ? SEARCH_QUERY_TOO_LONG_MESSAGE : undefined,
  };
}

/**
 * Debounced search-as-you-type: fetches `delay` ms after `query` settles and aborts the previous request.
 * While the next results load, `loading` carries the previous ones (`data`) so the list doesn't flash.
 */
export function useSearch(
  query: string,
  options: {
    type: SearchType;
    workspaceId?: string;
    limit?: number;
    delay?: number;
    /** Bump to fetch again (retry after an error). */
    attempt?: number;
  },
): SearchState {
  const { searchSources: sources } = useFeatureUi();
  const { type, workspaceId, limit, delay = 150, attempt = 0 } = options;
  const q = query.trim();
  const tooLong = query.length > MAX_SEARCH_QUERY_LENGTH;
  const key = JSON.stringify([q, type, workspaceId, limit, attempt]);
  const [result, setResult] = useState<
    ({ key: string } & (SearchResult | SearchFailure)) | undefined
  >();

  useEffect(() => {
    if (!q || tooLong) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchSources(sources, q, { type, workspaceId, limit, signal: controller.signal }).then(
        (response) => {
          if (!controller.signal.aborted) setResult({ key, ...response });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          const validation = error instanceof OatApiError && error.status === 400;
          setResult({
            key,
            status: validation ? 'validation' : 'error',
            message: error instanceof Error ? error.message : 'Search failed.',
          });
        },
      );
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, q, tooLong, type, workspaceId, limit, delay, sources]);

  if (tooLong) return { status: 'validation', query: q, message: SEARCH_QUERY_TOO_LONG_MESSAGE };
  if (!q) return { status: 'idle' };
  if (result?.key === key) {
    return 'data' in result
      ? {
          status: 'done',
          query: q,
          data: result.data,
          offline: result.offline,
          serverDocuments: result.serverDocuments,
        }
      : { status: result.status, query: q, message: result.message };
  }
  return result && 'data' in result
    ? { status: 'loading', query: q, data: result.data, serverDocuments: result.serverDocuments }
    : { status: 'loading', query: q };
}
