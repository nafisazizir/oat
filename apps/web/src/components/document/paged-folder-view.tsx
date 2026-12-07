'use client';

import { useEffect, useState } from 'react';
import { Button } from '@oat/ui/components/button';
import { FolderView } from '@oat/workspace-ui/folder-view';
import { useWorkspaceHost } from '@oat/workspace-ui/host';

import {
  MAX_FOLDER_CHILDREN_PAGES,
  type FolderContentsPage,
  type FolderSummary,
} from '@/lib/api-types';

function appendPage(current: FolderContentsPage, next: FolderContentsPage): FolderContentsPage {
  const seen = new Set(current.nodes.map(({ id }) => id));
  return {
    nodes: [...current.nodes, ...next.nodes.filter(({ id }) => !seen.has(id))],
    nextCursor: next.nextCursor,
  };
}

export function PagedFolderView({
  folder,
  workspace,
  initial,
}: {
  folder: FolderSummary;
  workspace: { name: string };
  initial: FolderContentsPage;
}) {
  const { client } = useWorkspaceHost();
  const { id } = folder;
  const [list, setList] = useState<{
    initial: FolderContentsPage;
    page: FolderContentsPage;
    pageCount: number;
    status: 'idle' | 'loading' | 'load-error' | 'refreshing' | 'refresh-error';
  }>({ initial, page: initial, pageCount: 1, status: 'idle' });
  const { page, pageCount, status } = list;
  const cursor = page.nextCursor;
  if (list.initial !== initial) {
    const replay = pageCount > 1 && initial.nextCursor !== null;
    setList({
      initial,
      page: replay ? page : initial,
      pageCount,
      status: replay ? 'refreshing' : 'idle',
    });
  }

  useEffect(() => {
    if (status !== 'refreshing') return;
    const controller = new AbortController();
    const { signal } = controller;
    async function refreshPages() {
      let refreshed = initial;
      try {
        for (
          let i = 1;
          i < pageCount && refreshed.nextCursor !== null;
          i += MAX_FOLDER_CHILDREN_PAGES
        ) {
          const pages = Math.min(pageCount - i, MAX_FOLDER_CHILDREN_PAGES);
          const next = await client.folders.children(id, refreshed.nextCursor, { pages, signal });
          refreshed = appendPage(refreshed, next);
        }
        if (!signal.aborted) {
          setList((current) =>
            current.initial === initial ? { ...current, page: refreshed, status: 'idle' } : current,
          );
        }
      } catch {
        if (!signal.aborted) {
          setList((current) =>
            current.initial === initial ? { ...current, status: 'refresh-error' } : current,
          );
        }
      }
    }
    void refreshPages();
    return () => controller.abort();
  }, [client, id, initial, pageCount, status]);

  async function loadMore() {
    if (status === 'refresh-error') {
      setList({ ...list, status: 'refreshing' });
      return;
    }
    if (cursor === null || status === 'loading' || status === 'refreshing') return;
    setList({ ...list, status: 'loading' });
    try {
      const next = await client.folders.children(id, cursor);
      setList((current) =>
        current.initial === initial
          ? { ...current, page: appendPage(page, next), pageCount: pageCount + 1, status: 'idle' }
          : current,
      );
    } catch {
      setList((current) =>
        current.initial === initial ? { ...current, status: 'load-error' } : current,
      );
    }
  }

  return (
    <FolderView
      folder={folder}
      workspace={workspace}
      children={page.nodes}
      contentsFooter={
        (cursor !== null || status === 'refreshing' || status === 'refresh-error') && (
          <div className="flex flex-col items-center gap-2">
            {(status === 'load-error' || status === 'refresh-error') && (
              <p role="alert" className="text-copy-13 text-gray-900">
                {status === 'refresh-error'
                  ? 'Couldn’t refresh folder items. Try again.'
                  : 'Couldn’t load more items. Try again.'}
              </p>
            )}
            <Button
              variant="outline"
              disabled={status === 'loading' || status === 'refreshing'}
              onClick={loadMore}
            >
              {status === 'refreshing'
                ? 'Refreshing…'
                : status === 'refresh-error'
                  ? 'Retry'
                  : status === 'loading'
                    ? 'Loading…'
                    : 'Load more'}
            </Button>
          </div>
        )
      }
    />
  );
}
