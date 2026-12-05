'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Area, DocumentNode } from '@/lib/tree';
import type { TreePage, TreePagination } from '@oat/workspace-ui/tree-pagination';

type Branch = { area: Area; parentId: string | null; offset: number };
type LoadedPage = { branch: Branch; page: TreePage; initial: readonly DocumentNode[] };

const branchKey = (area: Area, parentId: string | null) => JSON.stringify([area, parentId]);
const pageKey = (branch: Branch) =>
  JSON.stringify([branchKey(branch.area, branch.parentId), branch.offset]);

async function requestPage(
  workspaceId: string,
  { area, parentId, offset }: Branch,
  signal?: AbortSignal,
): Promise<TreePage> {
  const query = new URLSearchParams({ workspaceId, area, offset: String(offset) });
  if (parentId !== null) query.set('parentId', parentId);
  const response = await fetch(`/api/sidebar?${query}`, { signal });
  if (!response.ok) throw new Error('Couldn’t load the sidebar.');
  return response.json() as Promise<TreePage>;
}

export function useSidebarPages(
  workspaceId: string,
  initial: readonly DocumentNode[],
  roots: Record<Area, number | null> | null,
) {
  const [pages, setPages] = useState<LoadedPage[]>([]);
  const requested = useRef(new Map<string, { workspaceId: string; branch: Branch }>());
  const paginated = roots !== null;

  useEffect(() => {
    const controller = new AbortController();
    for (const [key, entry] of requested.current) {
      if (!paginated || entry.workspaceId !== workspaceId) requested.current.delete(key);
    }
    const branches = [...requested.current.values()].map((entry) => entry.branch);
    if (branches.length) {
      void Promise.allSettled(
        branches.map(async (branch) => ({
          branch,
          page: await requestPage(workspaceId, branch, controller.signal),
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
  }, [initial, paginated, workspaceId]);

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
      const page = await requestPage(workspaceId, branch);
      requested.current.set(key, { workspaceId, branch });
      setPages((previous) => [
        ...previous.filter((entry) => entry.initial === initial && pageKey(entry.branch) !== key),
        { branch, page, initial },
      ]);
    },
  };
  return { documents, pagination: roots ? pagination : null };
}
