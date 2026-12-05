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
    continuation: FolderContentsPage | null;
    status: 'idle' | 'loading' | 'error';
  }>({ continuation: null, status: 'idle' });
  const cursor = list.continuation ? list.continuation.nextCursor : initial.nextCursor;
  const seen = new Set(initial.nodes.map((node) => node.id));
  const nodes = [
    ...initial.nodes,
    ...(list.continuation?.nodes ?? []).filter((node) => {
      if (seen.has(node.id)) return false;
      seen.add(node.id);
      return true;
    }),
  ];

  async function loadMore() {
    if (cursor === null || list.status === 'loading') return;
    setList({ ...list, status: 'loading' });
    try {
      const next = await client.folders.children(folder.id, cursor);
      setList((current) => ({
        status: 'idle',
        continuation: {
          nodes: [...(current.continuation?.nodes ?? []), ...next.nodes],
          nextCursor: next.nextCursor,
        },
      }));
    } catch {
      setList((current) => ({ ...current, status: 'error' }));
    }
  }

  return (
    <FolderView
      folder={folder}
      workspace={workspace}
      children={nodes}
      contentsFooter={
        cursor !== null && (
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
