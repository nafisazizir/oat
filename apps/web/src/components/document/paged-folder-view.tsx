'use client';

import { useState } from 'react';
import { Button } from '@oat/ui/components/button';
import { FolderView } from '@oat/workspace-ui/folder-view';
import { useWorkspaceHost } from '@oat/workspace-ui/host';

import type { FolderContentsPage, FolderSummary } from '@/lib/api-types';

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
  const [list, setList] = useState<{
    initial: FolderContentsPage;
    page: FolderContentsPage;
    status: 'idle' | 'loading' | 'error';
  }>({ initial, page: initial, status: 'idle' });
  if (list.initial !== initial) setList({ initial, page: initial, status: 'idle' });

  async function loadMore() {
    const cursor = list.page.nextCursor;
    if (cursor === null || list.status === 'loading') return;
    setList({ ...list, status: 'loading' });
    try {
      const next = await client.folders.children(folder.id, cursor);
      setList((current) => {
        if (current.initial !== initial) return current;
        return {
          ...current,
          status: 'idle',
          page: {
            nodes: [...current.page.nodes, ...next.nodes],
            nextCursor: next.nextCursor,
          },
        };
      });
    } catch {
      setList((current) =>
        current.initial === initial ? { ...current, status: 'error' } : current,
      );
    }
  }

  return (
    <FolderView
      folder={folder}
      workspace={workspace}
      children={list.page.nodes}
      contentsFooter={
        list.page.nextCursor !== null && (
          <div className="flex flex-col items-center gap-2">
            {list.status === 'error' && (
              <p role="alert" className="text-copy-13 text-gray-900">
                Couldn’t load more items. Try again.
              </p>
            )}
            <Button variant="outline" disabled={list.status === 'loading'} onClick={loadMore}>
              {list.status === 'loading' ? 'Loading…' : 'Load more'}
            </Button>
          </div>
        )
      }
    />
  );
}
