'use client';

import type { OatClient } from '@oat/client';
import { useEffect, useState } from 'react';

import { useFeatureUi } from './provider';

type Matches = Awaited<ReturnType<OatClient['folders']['search']>>;

export function useFolderSearch(q: string, attempt: number, loadedFolderIds?: readonly string[]) {
  const { client, workspaceId, user } = useFeatureUi();
  const key = JSON.stringify([workspaceId, user.id, q, attempt]);
  const [result, setResult] = useState<{
    key: string;
    loadedFolderIds: readonly string[];
    data: Matches | null;
  }>();
  const current =
    result?.key === key && result.loadedFolderIds === loadedFolderIds ? result : undefined;
  if (result && !current) setResult(undefined);

  useEffect(() => {
    if (!q || !loadedFolderIds) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void client.folders
        .search({ workspaceId, q, excludeIds: loadedFolderIds }, { signal: controller.signal })
        .then(
          (data) => {
            if (!controller.signal.aborted) setResult({ key, loadedFolderIds, data });
          },
          () => {
            if (!controller.signal.aborted) setResult({ key, loadedFolderIds, data: null });
          },
        );
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [client, key, loadedFolderIds, q, workspaceId]);

  return {
    data: current?.data ?? undefined,
    failed: current?.data === null,
    searching: !!q && !!loadedFolderIds && !current,
  };
}
