'use client';

import type { OatClient } from '@oat/client';
import { useEffect, useState } from 'react';

import { useFeatureUi } from './provider';

type Matches = Awaited<ReturnType<OatClient['folders']['search']>>;

export function useFolderSearch(q: string, attempt: number) {
  const { client, workspaceId, user } = useFeatureUi();
  const key = JSON.stringify([workspaceId, user.id, q, attempt]);
  const [result, setResult] = useState<{ key: string; data: Matches | null }>();
  if (result && result.key !== key) setResult(undefined);

  useEffect(() => {
    if (!q) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void client.folders.search(workspaceId, q, { signal: controller.signal }).then(
        (data) => {
          if (!controller.signal.aborted) setResult({ key, data });
        },
        () => {
          if (!controller.signal.aborted) setResult({ key, data: null });
        },
      );
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [client, key, q, workspaceId]);

  const current = result?.key === key ? result : undefined;
  return {
    data: current?.data ?? undefined,
    failed: current?.data === null,
    searching: !!q && !current,
  };
}
