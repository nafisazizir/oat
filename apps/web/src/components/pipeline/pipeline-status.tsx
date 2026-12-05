'use client';

import type { SyncEvent } from '@oat/core/sync';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { toast } from 'sonner';

import { SYNC_CHANGE_EVENT } from '@/components/app-shell/use-sync-events';
import { pipelineApi } from '@/lib/api-client';
import { isLivePipelineStatus, type PipelineRunResponse } from '@/lib/pipeline';

const POLL_LIVE_MS = 2_000;
const POLL_IDLE_MS = 15_000;

function pollIn(status: PipelineRunResponse): number | null {
  if (status.run && isLivePipelineStatus(status.run.status)) return POLL_LIVE_MS;
  return status.meetingInProgress ? POLL_IDLE_MS : null;
}

/**
 * Silent watcher for a meeting's post-meeting pipeline (8.3): polls `GET /api/documents/:id/pipeline`
 * while a run is live or the meeting is still going so `onEnhancing` lets the editor follow the live
 * enhancement, and surfaces a toast if a run fails. Renders no header chrome.
 */
export function PipelineStatus({
  documentId,
  canRun: editable,
  onEnhancing,
}: {
  documentId: string;
  /** The note is editable here (not trashed, edit access): may retry on failure. */
  canRun: boolean;
  /** The pipeline is (or was just) enhancing this note. */
  onEnhancing?: () => void;
}) {
  const [state, setState] = useState<PipelineRunResponse | null>(null);
  const [revision, refresh] = useReducer((count: number) => count + 1, 0);
  const enhancing = useRef(onEnhancing);
  const failedAttempt = useRef<string | null>(null);
  useEffect(() => {
    enhancing.current = onEnhancing;
  });

  const apply = useCallback((next: PipelineRunResponse) => {
    setState(next);
    const run = next.run;
    if (
      run &&
      (run.currentStep === 'enhance' ||
        run.steps.some((s) => s.step === 'enhance' && s.outcome === 'ran'))
    ) {
      enhancing.current?.();
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay: number | null | undefined;
    const tick = async () => {
      const next = await pipelineApi.run(documentId).catch(() => undefined);
      if (cancelled) return;
      if (next) {
        delay = pollIn(next);
        apply(next);
      }
      if (delay !== null) timer = setTimeout(tick, (next ? delay : undefined) ?? POLL_IDLE_MS);
    };
    // A recording can start on another device while the note is open and not polling.
    const onSyncChange = (event: Event) => {
      const { tables, ids } = (event as CustomEvent<SyncEvent>).detail;
      if (typeof delay !== 'number' && tables.includes('meeting') && ids.includes(documentId))
        refresh();
    };
    window.addEventListener(SYNC_CHANGE_EVENT, onSyncChange);
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener(SYNC_CHANGE_EVENT, onSyncChange);
    };
  }, [documentId, revision, apply]);

  const run = state?.run ?? null;
  const mayRun = editable && state?.canRun === true;

  useEffect(() => {
    if (!run || run.status !== 'failed') {
      failedAttempt.current = null;
      return;
    }
    const key = `${run.id}:${run.attempt}`;
    if (failedAttempt.current === key) return;
    failedAttempt.current = key;
    toast.error(run.retryable ? 'Post-meeting steps failed' : 'Post-meeting steps couldn’t run', {
      id: `pipeline-failed-${key}`,
      description: run.error ?? undefined,
      ...(run.retryable && mayRun
        ? {
            action: {
              label: 'Retry',
              onClick: () => {
                failedAttempt.current = null;
                void pipelineApi.start(documentId).then(
                  (next) => {
                    apply(next);
                    if (pollIn(next) !== null) refresh();
                  },
                  (error: unknown) => {
                    toast.error('Couldn’t retry', {
                      description: error instanceof Error ? error.message : 'Please try again.',
                    });
                  },
                );
              },
            },
          }
        : {}),
    });
  }, [run, mayRun, documentId, apply]);

  return null;
}
