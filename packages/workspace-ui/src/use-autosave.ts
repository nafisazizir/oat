'use client';

import type { JSONContent } from '@oat/editor';
import { OatApiError } from '@oat/client';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  announceDocumentChange,
  DOCUMENT_CHANGED_EVENT,
  type DocumentChangedDetail,
} from './document-events';
import type {
  ApiErrorBody,
  DocumentDetail,
  UpdateDocumentInput,
} from '@oat/services/dto/api-types';
import { canRebase, jsonEqual } from '@oat/services/json-equal';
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
type Draft = { base: Snapshot; version: number; patch: Patch; updatedAt?: number };
type DraftEntry = { key: string; value: string; draft: Draft };

function parseDraft(value: string | null): Draft | null {
  if (!value) return null;
  try {
    const draft = JSON.parse(value) as Draft | null;
    return draft?.base && draft.patch && Number.isInteger(draft.version) ? draft : null;
  } catch {
    return null;
  }
}

/** Puts a failed patch back in front of anything typed since (newer values win). */
function keepUnsaved(pending: { current: Patch | null }, failed: Patch) {
  pending.current = { ...failed, ...pending.current };
}

/**
 * Debounced autosave with optimistic concurrency (D-19). Changes are merged into one pending patch and
 * sent as `PATCH /api/documents/:id` with the version this editor last saw as `baseVersion`; one request
 * at a time, newer edits queue behind it.
 *
 * On a 409 the server copy is compared with what this editor last saved (`base`): if nobody touched the
 * fields this patch writes (e.g. the page was only renamed from the sidebar while the body was edited),
 * the patch is re-sent on the new version. Otherwise saving stops and the state becomes `conflict` (the
 * page offers a reload; 3.5 adds conflicted copies). Network/server errors keep the edits and retry while
 * the editor is open. A local draft survives leaving; it is replayed only if it won't overwrite newer
 * server changes.
 */
export function useAutosave({
  accountId,
  id,
  version,
  initial,
  enabled,
  onRestore,
  onSaved,
  onExternalChange,
  save,
}: {
  accountId: string;
  id: string;
  version: number;
  /** The document as loaded (the base the first patch is made on). */
  initial: Snapshot;
  enabled: boolean;
  onRestore?: (patch: Patch) => void;
  onSaved?: (doc: DocumentDetail, patch: Patch) => void;
  /** Same-tab change from elsewhere in the app (e.g. a sidebar rename) — already applied server-side. */
  onExternalChange?: (change: DocumentChangedDetail) => void;
  save?: SaveDocument;
}) {
  const { client, registerNavigationGuard } = useWorkspaceHost();
  const draftPrefix = `oat:document-draft:v1:${encodeURIComponent(accountId)}:${encodeURIComponent(id)}`;
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState<string | null>(null);
  const versionRef = useRef(version);
  const base = useRef<Snapshot>(initial);
  const pending = useRef<Patch | null>(null);
  const inFlight = useRef<Patch | null>(null);
  const draftKey = useRef<string | null>(null);
  const ownPatch = useRef<Patch | null>(null);
  const editedAt = useRef(0);
  const recoveredDrafts = useRef<DraftEntry[]>([]);
  const recoveredFields = useRef<{ title?: DraftEntry; contentJson?: DraftEntry }>({});
  const loadedDraft = useRef(false);
  const rebases = useRef(0);
  const firstDirtyAt = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopped = useRef(false);
  const unmounted = useRef(false);
  const callbacks = useRef({ onSaved, onExternalChange, onRestore });
  useEffect(() => {
    callbacks.current = { onSaved, onExternalChange, onRestore };
  });

  const persist = useCallback(() => {
    try {
      const storage = window.localStorage;
      const patch = ownPatch.current;
      if (patch?.title !== undefined || patch?.contentJson !== undefined) {
        draftKey.current ??= `${draftPrefix}:${crypto.getRandomValues(new Uint32Array(4)).join('-')}`;
        storage.setItem(
          draftKey.current,
          JSON.stringify({
            base: base.current,
            version: versionRef.current,
            patch,
            updatedAt: editedAt.current,
          } satisfies Draft),
        );
      } else if (draftKey.current) {
        storage.removeItem(draftKey.current);
      }
    } catch {
      // Storage can be disabled or full; keep the draft in the editor and still warn on exit.
    }
  }, [draftPrefix]);

  const retireRecoveredDrafts = useCallback(() => {
    try {
      const storage = window.localStorage;
      for (const { key, value } of recoveredDrafts.current) {
        if (storage.getItem(key) === value) storage.removeItem(key);
      }
    } catch {
      // Storage can be disabled.
    }
    recoveredDrafts.current = [];
    recoveredFields.current = {};
  }, []);

  /** `flush` itself, for retries and follow-up saves scheduled from inside it. */
  const again = useRef<() => Promise<void>>(async () => {});
  const flush = useCallback(
    async (options: { keepalive?: boolean } = {}) => {
      clearTimeout(timer.current);
      if (inFlight.current || stopped.current || !pending.current) return;
      const patch = pending.current;
      pending.current = null;
      firstDirtyAt.current = null;
      const retired: Patch = {};
      try {
        const storage = window.localStorage;
        const { title, contentJson } = recoveredFields.current;
        if (
          title &&
          ownPatch.current?.title === undefined &&
          storage.getItem(title.key) !== title.value
        ) {
          delete patch.title;
          retired.title = base.current.title;
        }
        if (
          contentJson &&
          ownPatch.current?.contentJson === undefined &&
          storage.getItem(contentJson.key) !== contentJson.value
        ) {
          delete patch.contentJson;
          retired.contentJson = base.current.contentJson;
        }
      } catch {
        // Storage can be disabled.
      }
      if (retired.title !== undefined || retired.contentJson !== undefined) {
        callbacks.current.onRestore?.(retired);
      }
      if (patch.title === undefined && patch.contentJson === undefined) {
        setState('idle');
        setError(null);
        return;
      }
      inFlight.current = patch;
      setState('saving');
      const body = { baseVersion: versionRef.current, ...patch };
      const keepalive = options.keepalive && JSON.stringify(body).length < KEEPALIVE_LIMIT;
      /** Send what's pending right away (edits typed meanwhile, or a rebased patch). */
      let sendNext = false;
      try {
        const doc = save
          ? await save(id, body, keepalive ? { keepalive: true } : {})
          : await client.documents.update(id, body);
        versionRef.current = doc.version;
        base.current = { title: doc.title, contentJson: doc.contentJson };
        rebases.current = 0;
        retireRecoveredDrafts();
        const queued = pending as { current: Patch | null };
        if (ownPatch.current) {
          if (queued.current?.title === undefined) delete ownPatch.current.title;
          if (queued.current?.contentJson === undefined) delete ownPatch.current.contentJson;
        }
        persist();
        setError(null);
        // Keeps the sidebar's copy of the version current (renames from there send it).
        announceDocumentChange(doc);
        callbacks.current.onSaved?.(doc, patch);
        if (pending.current) sendNext = true;
        else setState('saved');
      } catch (err) {
        keepUnsaved(pending, patch);
        const server = isApiError(err, 'stale_version')
          ? (err.details as ApiErrorBody | undefined)?.document
          : undefined;
        if (server && rebases.current < MAX_REBASES && canRebase(patch, base.current, server)) {
          rebases.current += 1;
          versionRef.current = server.version;
          base.current = { title: server.title, contentJson: server.contentJson };
          persist();
          sendNext = true;
        } else if (isApiError(err, 'stale_version')) {
          stopped.current = true;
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
      if (sendNext) void again.current();
    },
    [id, client, save, persist, retireRecoveredDrafts],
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
      if (!enabled) return;
      pending.current = { ...pending.current, ...patch };
      ownPatch.current = { ...ownPatch.current, ...patch };
      editedAt.current = Date.now();
      persist();
      if (stopped.current) return;
      setState('pending');
      if (!inFlight.current) schedule();
    },
    [enabled, persist, schedule],
  );

  useEffect(() => {
    if (!enabled || loadedDraft.current) return;
    loadedDraft.current = true;
    const entries: DraftEntry[] = [];
    try {
      const storage = window.localStorage;
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (!key || (key !== draftPrefix && !key.startsWith(`${draftPrefix}:`))) continue;
        const value = storage.getItem(key);
        const draft = parseDraft(value);
        if (value && draft) entries.push({ key, value, draft });
      }
    } catch {
      return;
    }
    if (!entries.length) return;
    recoveredDrafts.current = entries;
    entries.sort((a, b) => (a.draft.updatedAt ?? 0) - (b.draft.updatedAt ?? 0));
    let titleEntry: DraftEntry | undefined;
    let contentEntry: DraftEntry | undefined;
    for (const entry of entries) {
      if (entry.draft.patch.title !== undefined) titleEntry = entry;
      if (entry.draft.patch.contentJson !== undefined) contentEntry = entry;
    }
    const title = titleEntry?.draft;
    const content = contentEntry?.draft;
    const draft = {
      base: {
        title: title?.base.title ?? initial.title,
        contentJson: content?.base.contentJson ?? initial.contentJson,
      },
      version: Math.min(title?.version ?? Infinity, content?.version ?? Infinity),
      patch: {
        ...(title?.patch.title !== undefined && { title: title.patch.title }),
        ...(content?.patch.contentJson !== undefined && { contentJson: content.patch.contentJson }),
      },
    };

    const patch = draft.patch;
    if (versionRef.current >= draft.version) {
      // An earlier request may have succeeded after the editor unmounted.
      if (patch.title === base.current.title) delete patch.title;
      if (jsonEqual(patch.contentJson, base.current.contentJson)) delete patch.contentJson;
      if (patch.title === undefined && patch.contentJson === undefined) {
        retireRecoveredDrafts();
        return;
      }
      if (!canRebase(patch, draft.base, base.current)) {
        base.current = draft.base;
        versionRef.current = draft.version;
        stopped.current = true;
        setState('conflict');
      }
    } else {
      // The router may have cached a server snapshot older than the draft's base.
      versionRef.current = draft.version;
      base.current = draft.base;
    }
    recoveredFields.current = {
      title: patch.title === undefined ? undefined : titleEntry,
      contentJson: patch.contentJson === undefined ? undefined : contentEntry,
    };
    pending.current = patch;
    callbacks.current.onRestore?.(patch);
    if (!stopped.current) {
      setState('pending');
      schedule();
    }
  }, [draftPrefix, enabled, initial, retireRecoveredDrafts, schedule]);

  // Same-tab changes made elsewhere (sidebar rename/move, restore): adopt their version.
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<DocumentChangedDetail>).detail;
      if (stopped.current || detail.id !== id || detail.version <= versionRef.current) return;
      versionRef.current = detail.version;
      base.current = { ...base.current, title: detail.title };
      if (pending.current?.title === undefined && inFlight.current?.title === undefined) {
        callbacks.current.onExternalChange?.(detail);
      }
    };
    window.addEventListener(DOCUMENT_CHANGED_EVENT, listener);
    return () => window.removeEventListener(DOCUMENT_CHANGED_EVENT, listener);
  }, [id]);

  // Leaving: warn while something is unsaved; flush when the tab is hidden or the editor unmounts.
  useEffect(() => {
    unmounted.current = false;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      // Includes edits kept after a conflict, unless the user chose Reload (`discard`).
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

  /** Drops unsaved edits and stops saving (the user chose to reload the server copy). */
  const discard = useCallback(() => {
    stopped.current = true;
    pending.current = null;
    clearTimeout(timer.current);
    ownPatch.current = null;
    persist();
    retireRecoveredDrafts();
  }, [persist, retireRecoveredDrafts]);

  /**
   * Saves everything pending and waits until nothing is in flight (before a server-side write such as
   * enhancing). `false` if edits are still unsaved after a few attempts or saving stopped (conflict).
   */
  const settle = useCallback(async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (stopped.current) return false;
      if (!pending.current && !inFlight.current) return true;
      if (!inFlight.current) {
        await flush();
        if (pending.current && !inFlight.current) return false; // the save failed; edits kept
      } else {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    return false;
  }, [flush]);

  useEffect(
    () =>
      registerNavigationGuard?.(async () => {
        if (!pending.current && !inFlight.current) return true;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          const settled = await Promise.race([
            settle(),
            new Promise<false>((resolve) => {
              timeout = setTimeout(() => resolve(false), 3000);
            }),
          ]);
          return settled || window.confirm('Your changes haven’t synced yet. Leave this page?');
        } finally {
          clearTimeout(timeout);
        }
      }),
    [registerNavigationGuard, settle],
  );

  /** Takes over a version the server wrote itself (e.g. the enhanced body), as the base for later saves. */
  const adopt = useCallback((doc: { version: number; contentJson: JSONContent }) => {
    if (doc.version <= versionRef.current) return;
    versionRef.current = doc.version;
    base.current = { ...base.current, contentJson: doc.contentJson };
  }, []);

  /** The version the next save is based on (e.g. a restore's `baseVersion`). */
  const currentVersion = useCallback(() => versionRef.current, []);

  const reset = useCallback(
    (doc: DocumentDetail) => {
      clearTimeout(timer.current);
      pending.current = null;
      stopped.current = false;
      rebases.current = 0;
      firstDirtyAt.current = null;
      versionRef.current = doc.version;
      base.current = { title: doc.title, contentJson: doc.contentJson };
      ownPatch.current = null;
      persist();
      retireRecoveredDrafts();
      setState('idle');
      setError(null);
    },
    [persist, retireRecoveredDrafts],
  );

  return { state, error, queue, retry, flush, discard, settle, adopt, currentVersion, reset };
}
