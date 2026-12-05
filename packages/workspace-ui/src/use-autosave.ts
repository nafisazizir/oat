'use client';

import type { JSONContent } from '@oat/editor';
import { OatApiError } from '@oat/client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  announceDocumentChange,
  DOCUMENT_CHANGED_EVENT,
  type DocumentChangedDetail,
} from './document-events';
import { registerBeforeWorkspaceLeave } from './switch-workspace';
import type {
  ApiErrorBody,
  DocumentDetail,
  UpdateDocumentInput,
} from '@oat/services/dto/api-types';
import { canRebase } from '@oat/services/json-equal';
import { useWorkspaceHost } from './host';

const isApiError = (error: unknown, code?: string): error is OatApiError =>
  error instanceof OatApiError && (code === undefined || error.code === code);

export type SaveDocument = (
  id: string,
  input: UpdateDocumentInput,
  options?: { keepalive?: boolean },
) => Promise<DocumentDetail>;

/** Wait this long after the last keystroke… */
export const SAVE_DEBOUNCE_MS = 400;
/** …but never longer than this after the first unsaved change (task 3.3: autosave ≤ 1 s). */
export const SAVE_MAX_WAIT_MS = 1000;
/** Retry delay after a network or server error. */
const RETRY_MS = 4000;
/** Consecutive 409s we re-send on top of the server copy before giving up (see `canRebase`). */
const MAX_REBASES = 3;
/** `fetch(…, { keepalive })` bodies are capped at 64 KB by browsers. */
const KEEPALIVE_LIMIT = 60_000;

export type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error' | 'conflict';

type Patch = { title?: string; contentJson?: JSONContent };
type Snapshot = { title: string; contentJson: JSONContent };
type SaveConflict = { local: Snapshot; remote: DocumentDetail | null };

const staleDocument = (error: unknown) =>
  isApiError(error, 'stale_version')
    ? (error.details as ApiErrorBody | undefined)?.document
    : undefined;

/** Puts a failed patch back in front of anything typed since (newer values win). */
function keepUnsaved(pending: { current: Patch | null }, failed: Patch) {
  return (pending.current = { ...failed, ...pending.current });
}

/**
 * Debounced autosave with optimistic concurrency (D-19). Changes are merged into one pending patch and
 * sent as `PATCH /api/documents/:id` with the version this editor last saw as `baseVersion`; one request
 * at a time, newer edits queue behind it.
 *
 * On a 409 the server copy is compared with what this editor last saved (`base`): if nobody touched the
 * fields the pending patch writes (e.g. the page was only renamed while the body was edited),
 * the patch is re-sent on the new version. Otherwise saving pauses with both versions for recovery.
 * Network/server errors keep the edits and retry while the editor is open; leaving the page
 * flushes what's pending once.
 */
export function useAutosave({
  id,
  version,
  initial,
  enabled,
  onSaved,
  onResolved,
  onExternalChange,
  save,
}: {
  id: string;
  version: number;
  /** The document as loaded (the base the first patch is made on). */
  initial: Snapshot;
  enabled: boolean;
  onSaved?: (doc: DocumentDetail, patch: Patch) => void;
  onResolved?: (doc: DocumentDetail, savedPatch?: Patch) => void;
  /** Same-tab change from elsewhere in the app (e.g. a sidebar rename) — already applied server-side. */
  onExternalChange?: (change: DocumentChangedDetail) => void;
  save?: SaveDocument;
}) {
  const { client } = useWorkspaceHost();
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<SaveConflict | null>(null);
  const [resolving, setResolving] = useState(false);
  const recoveryInFlight = useRef(false);
  const versionRef = useRef(version);
  const base = useRef<Snapshot>(initial);
  const pending = useRef<Patch | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const rebases = useRef(0);
  const firstDirtyAt = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopped = useRef(false);
  const unmounted = useRef(false);
  const callbacks = useRef({ onSaved, onResolved, onExternalChange });
  useEffect(() => {
    callbacks.current = { onSaved, onResolved, onExternalChange };
  });

  /** `flush` itself, for retries and follow-up saves scheduled from inside it. */
  const again = useRef<() => Promise<void>>(async () => {});
  const flush = useCallback(
    async (options: { keepalive?: boolean } = {}) => {
      clearTimeout(timer.current);
      if (inFlight.current || stopped.current || !pending.current) return;
      const patch = pending.current;
      pending.current = null;
      firstDirtyAt.current = null;
      setState('saving');
      const sentBase = base.current;
      const body = { baseVersion: versionRef.current, ...patch };
      const keepalive = options.keepalive && JSON.stringify(body).length < KEEPALIVE_LIMIT;
      /** Send what's pending right away (edits typed meanwhile, or a rebased patch). */
      let sendNext = false;
      const run = (async () => {
        try {
          const doc = save
            ? await save(id, body, keepalive ? { keepalive: true } : {})
            : await client.documents.update(id, body);
          versionRef.current = doc.version;
          base.current = { title: doc.title, contentJson: doc.contentJson };
          rebases.current = 0;
          setError(null);
          // Keeps the sidebar's copy of the version current (renames from there send it).
          announceDocumentChange(doc);
          callbacks.current.onSaved?.(doc, patch);
          if (pending.current) sendNext = true;
          else setState('saved');
        } catch (err) {
          const unsaved = keepUnsaved(pending, patch);
          const server = staleDocument(err);
          if (server && rebases.current < MAX_REBASES && canRebase(unsaved, sentBase, server)) {
            rebases.current += 1;
            versionRef.current = server.version;
            base.current = { title: server.title, contentJson: server.contentJson };
            sendNext = true;
          } else if (isApiError(err, 'stale_version')) {
            stopped.current = true;
            setConflict({ local: { ...sentBase, ...unsaved }, remote: server ?? null });
            setError(null);
            setState('conflict');
          } else {
            // Keep the edits and retry transient failures while the editor is open.
            setState('error');
            setError(err instanceof Error ? err.message : 'Couldn’t save.');
            const transient = isApiError(err) && (err.status === 0 || err.status >= 500);
            if (transient && !unmounted.current) {
              timer.current = setTimeout(() => void again.current(), RETRY_MS);
            }
          }
        } finally {
          inFlight.current = null;
        }
      })();
      inFlight.current = run;
      await run;
      if (sendNext) void again.current();
    },
    [id, client, save],
  );

  useEffect(() => {
    again.current = flush;
  }, [flush]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    const now = Date.now();
    firstDirtyAt.current ??= now;
    const wait = Math.max(
      0,
      Math.min(SAVE_DEBOUNCE_MS, SAVE_MAX_WAIT_MS - (now - firstDirtyAt.current)),
    );
    timer.current = setTimeout(() => void flush(), wait);
  }, [flush]);

  /** Records a change (title and/or content) to be saved soon. */
  const queue = useCallback(
    (patch: Patch) => {
      if (!enabled || stopped.current) return;
      pending.current = { ...pending.current, ...patch };
      setState('pending');
      if (!inFlight.current) schedule();
    },
    [enabled, schedule],
  );

  // Same-tab changes made elsewhere (sidebar rename/move, restore): adopt their version.
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<DocumentChangedDetail>).detail;
      if (stopped.current || detail.id !== id || detail.version <= versionRef.current) return;
      versionRef.current = detail.version;
      base.current = { ...base.current, title: detail.title };
      callbacks.current.onExternalChange?.(detail);
    };
    window.addEventListener(DOCUMENT_CHANGED_EVENT, listener);
    return () => window.removeEventListener(DOCUMENT_CHANGED_EVENT, listener);
  }, [id]);

  // Leaving: warn while something is unsaved; flush when the tab is hidden or the editor unmounts.
  useEffect(() => {
    unmounted.current = false;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (pending.current || inFlight.current) event.preventDefault();
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') void flush({ keepalive: true });
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('visibilitychange', hidden);
      // One last best-effort save; no timed retries once the editor is gone.
      void flush({ keepalive: true });
      unmounted.current = true;
      clearTimeout(timer.current);
    };
  }, [flush]);

  const retry = useCallback(() => void flush(), [flush]);

  /**
   * Saves everything pending and waits until nothing is in flight (before a server-side write such as
   * enhancing). `false` if edits are still unsaved after a few attempts or saving stopped (conflict).
   */
  const settle = useCallback(async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 10; attempt++) {
      if (stopped.current) return false;
      if (!pending.current && !inFlight.current) return true;
      if (inFlight.current) {
        await inFlight.current;
      } else {
        await flush();
        if (pending.current && !inFlight.current) return false; // the save failed; edits kept
      }
    }
    return false;
  }, [flush]);

  useEffect(
    () =>
      registerBeforeWorkspaceLeave(async () => {
        if (!pending.current && !inFlight.current) return true;
        const ok = await settle();
        if (!ok) {
          toast.error(
            'Your latest edits aren’t saved yet. Save or reload before switching workspaces.',
          );
        }
        return ok;
      }),
    [settle],
  );

  /** Takes over a version the server wrote itself (e.g. the enhanced body), as the base for later saves. */
  const adopt = useCallback((doc: { version: number; contentJson: JSONContent }) => {
    if (stopped.current || doc.version <= versionRef.current) return;
    versionRef.current = doc.version;
    base.current = { ...base.current, contentJson: doc.contentJson };
  }, []);

  /** The version the next save is based on (e.g. a restore's `baseVersion`). */
  const currentVersion = useCallback(() => versionRef.current, []);

  const resolveConflict = useCallback(
    async (choice: 'latest' | 'local') => {
      if (!conflict || !stopped.current || recoveryInFlight.current || !pending.current) return;
      const savedPatch = choice === 'local' ? pending.current : undefined;
      const remote = conflict.remote;
      if (savedPatch && !remote) return;
      recoveryInFlight.current = true;
      setResolving(true);
      setError(null);
      try {
        const doc =
          savedPatch && remote
            ? await (save ?? client.documents.update)(id, {
                baseVersion: remote.version,
                ...savedPatch,
              })
            : await client.documents.get(id);
        if (unmounted.current) return;
        callbacks.current.onResolved?.(doc, savedPatch);
        pending.current = null;
        stopped.current = false;
        rebases.current = 0;
        firstDirtyAt.current = null;
        versionRef.current = doc.version;
        base.current = { title: doc.title, contentJson: doc.contentJson };
        setConflict(null);
        setState(savedPatch ? 'saved' : 'idle');
        announceDocumentChange(doc);
      } catch (err) {
        if (isApiError(err, 'stale_version')) {
          setConflict({ ...conflict, remote: staleDocument(err) ?? null });
          setError(
            'The note changed again. Review the latest saved version before keeping your edits.',
          );
        } else {
          setError(
            savedPatch
              ? 'Couldn’t save your edits. Try again.'
              : 'Couldn’t load the latest version. Try again.',
          );
        }
      } finally {
        recoveryInFlight.current = false;
        setResolving(false);
      }
    },
    [client, conflict, id, save],
  );
  const loadLatest = useCallback(() => resolveConflict('latest'), [resolveConflict]);
  const keepLocal = useCallback(() => resolveConflict('local'), [resolveConflict]);
  const isConflictLocked = useCallback(() => stopped.current, []);

  return {
    state,
    error,
    conflict,
    resolving,
    queue,
    retry,
    flush,
    settle,
    adopt,
    currentVersion,
    loadLatest,
    keepLocal,
    isConflictLocked,
  };
}
