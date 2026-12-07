'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { OatClient } from '@oat/client';
import type { SidebarPage, SidebarPageQuery } from '@oat/services/dto/api-types';
import type { Area, DocumentNode } from './tree';
import type { TreePagination } from './tree-pagination';

type Branch = Omit<SidebarPageQuery, 'workspaceId'>;
type LoadedPage = { branch: Branch; page: SidebarPage; initial: readonly DocumentNode[] };

const branchKey = (area: Area, parentId: string | null) => JSON.stringify([area, parentId]);
const pageKey = (branch: Branch) =>
  JSON.stringify([branchKey(branch.area, branch.parentId), branch.offset]);

export function useSidebarPages(
  client: OatClient,
  workspaceId: string,
  initial: readonly DocumentNode[],
  roots: Record<Area, number | null> | null,
  online = true,
) {
  const [pages, setPages] = useState<LoadedPage[]>([]);
  const requested = useRef(new Map<string, { workspaceId: string; branch: Branch }>());
  const activeRequest = useRef<AbortSignal | null>(null);
  const paginated = roots !== null;

  useEffect(() => {
    const controller = new AbortController();
    activeRequest.current = controller.signal;
    for (const [key, entry] of requested.current) {
      if (!paginated || entry.workspaceId !== workspaceId) requested.current.delete(key);
    }
    const branches = [...requested.current.values()].map((entry) => entry.branch);
    if (online && branches.length) {
      void Promise.allSettled(
        branches.map(async (branch) => ({
          branch,
          page: await client.sidebar.page(
            { workspaceId, ...branch },
            { signal: controller.signal },
          ),
          initial,
        })),
      ).then((results) => {
        if (controller.signal.aborted) return;
        setPages((previous) => {
          const next = new Map(
            results.flatMap((result) =>
              result.status === 'fulfilled'
                ? [[pageKey(result.value.branch), result.value] as const]
                : [],
            ),
          );
          for (const entry of previous) {
            if (entry.initial === initial) next.set(pageKey(entry.branch), entry);
          }
          return [...next.values()];
        });
      });
    }
    return () => controller.abort();
  }, [client, initial, online, paginated, workspaceId]);

  const current = pages.filter((entry) => entry.initial === initial);
  const documents = useMemo(
    () => [
      ...new Map(
        [
          ...initial,
          ...pages
            .filter((entry) => entry.initial === initial)
            .flatMap((entry) => entry.page.nodes),
        ].map((node) => [node.id, node]),
      ).values(),
    ],
    [initial, pages],
  );

  const nextOffset = (area: Area, parentId: string | null) => {
    const last = current
      .filter((entry) => entry.branch.area === area && entry.branch.parentId === parentId)
      .toSorted((a, b) => b.branch.offset - a.branch.offset)[0];
    return last ? last.page.nextOffset : parentId === null ? (roots?.[area] ?? null) : 0;
  };
  const pagination: TreePagination = {
    nextOffset,
    async loadMore(area, parentId) {
      const offset = nextOffset(area, parentId);
      if (offset === null) return;
      const branch = { area, parentId, offset };
      const key = pageKey(branch);
      const signal = activeRequest.current;
      if (!signal || signal.aborted) return;
      const page = await client.sidebar
        .page({ workspaceId, ...branch }, { signal })
        .catch((error) => {
          if (!signal.aborted) throw error;
        });
      if (signal.aborted || !page) return;
      requested.current.set(key, { workspaceId, branch });
      setPages((previous) => [
        ...previous.filter((entry) => entry.initial === initial && pageKey(entry.branch) !== key),
        { branch, page, initial },
      ]);
    },
  };
  return { documents, pagination: roots ? pagination : null };
}
