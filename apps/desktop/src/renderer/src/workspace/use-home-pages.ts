import { HOME_PAGE_SIZE } from '@oat/client';
import type { DocumentNode } from '@oat/workspace-ui';
import { homeDocuments, type HomeDocument } from '@oat/workspace-ui/home-model';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';

type Page = Awaited<ReturnType<typeof api.documents.homePage>>;
type Loaded = {
  workspaceId: string;
  source: Page | undefined;
  page: Page;
  visible: number;
};

export function useHomePages(
  workspaceId: string,
  initial: Page | undefined,
  local: readonly HomeDocument[],
  trash: readonly DocumentNode[],
  online: boolean,
) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [request, setRequest] = useState<{ source: Page; failed: boolean } | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [workspaceId, initial],
  );
  const current = loaded?.workspaceId === workspaceId && loaded.source === initial ? loaded : null;
  const page = current?.page ?? initial;
  const visible = current?.visible ?? HOME_PAGE_SIZE;
  const rows = useMemo(
    () =>
      homeDocuments(page?.documents ?? [], local, {
        trash,
        includeCached: !online,
      }),
    [page, local, trash, online],
  );
  const offset = online ? (page?.nextOffset ?? null) : null;
  const status = initial && request?.source === initial ? request : null;

  async function loadMore() {
    if (offset === null || !initial || !page) {
      setLoaded({
        workspaceId,
        source: initial,
        page: page ?? { documents: [], nextOffset: null },
        visible: visible + HOME_PAGE_SIZE,
      });
      return;
    }
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setRequest({ source: initial, failed: false });
    try {
      const next = await api.documents.homePage(
        { workspaceId, offset },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      const documents = new Map([...page.documents, ...next.documents].map((doc) => [doc.id, doc]));
      setLoaded({
        workspaceId,
        source: initial,
        page: { ...next, documents: [...documents.values()] },
        visible: visible + HOME_PAGE_SIZE,
      });
      setRequest(null);
    } catch {
      if (!controller.signal.aborted) setRequest({ source: initial, failed: true });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  return {
    documents: rows.slice(0, visible),
    hasMore: offset !== null || rows.length > visible,
    loadingMore: Boolean(status && !status.failed),
    moreError: Boolean(status?.failed),
    loadMore,
  };
}
