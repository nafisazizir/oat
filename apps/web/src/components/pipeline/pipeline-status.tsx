'use client';

import type { SyncEvent } from '@oat/core/sync';
import { IconInfoCircle } from '@tabler/icons-react';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { toast } from 'sonner';

import { SYNC_CHANGE_EVENT } from '@/components/app-shell/use-sync-events';
import { pipelineApi } from '@/lib/api-client';
import { isLivePipelineStatus, type PipelineRunResponse } from '@/lib/pipeline';

const POLL_LIVE_MS = 2_000;
const POLL_IDLE_MS = 15_000;
const UNAVAILABLE_AFTER_FAILURES = 2;

function pollIn(status: PipelineRunResponse): number | null {
  if (status.run && isLivePipelineStatus(status.run.status)) return POLL_LIVE_MS;
  return status.meetingInProgress ? POLL_IDLE_MS : null;
}

/**
 * Watcher for a meeting's post-meeting pipeline (8.3): polls `GET /api/documents/:id/pipeline`
 * while a run is live or the meeting is still going so `onEnhancing` lets the editor follow the live
 * enhancement. A failed run gets a toast; repeated read failures get an inline status notice.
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
  const [unavailable, setUnavailable] = useState(false);
  const [revision, refresh] = useReducer((count: number) => count + 1, 0);
  const enhancing = useRef(onEnhancing);
  const failedAttempt = useRef<string | null>(null);
  const consecutiveReadFailures = useRef(0);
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
        consecutiveReadFailures.current = 0;
        setUnavailable(false);
        delay = pollIn(next);
        apply(next);
      } else if (++consecutiveReadFailures.current === UNAVAILABLE_AFTER_FAILURES) {
        setUnavailable(true);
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

  return (
    <p
      role="status"
      className={
        unavailable
          ? 'flex w-fit items-start gap-2 rounded-lg bg-gray-100 px-2.5 py-2 text-copy-13 text-gray-900'
          : 'sr-only'
      }
    >
      {unavailable && (
        <>
          <IconInfoCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            <span className="text-label-13 text-gray-1000">Post-meeting status unavailable</span>.
            We’ll check again automatically.
          </span>
        </>
      )}
    </p>
  );
}
