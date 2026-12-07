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
/** Checkpoint during continuous typing without serializing the whole draft on each edit. */
const DRAFT_CHECKPOINT_MS = 250;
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
type DraftEntry = { key: string; draft: Draft };
const draftFields = ['title', 'contentJson'] as const;
type Recovery = {
  entries: DraftEntry[];
  sources: Partial<Record<keyof Patch, DraftEntry>>;
  conflict: Patch;
};

function sameDraftField(field: keyof Patch, observed: Draft, current: Draft | null) {
  return (
    current !== null &&
    observed.patch[field] !== undefined &&
    observed.updatedAt === current.updatedAt &&
    jsonEqual(observed.base[field], current.base[field]) &&
    jsonEqual(observed.patch[field], current.patch[field])
  );
}

function classifyField(field: keyof Patch, draft: Draft, server: Snapshot, version: number) {
  if (version >= draft.version && jsonEqual(draft.patch[field], server[field])) return 'saved';
  return version >= draft.version && !jsonEqual(draft.base[field], server[field])
    ? 'conflict'
    : 'retry';
}

function parseDraft(value: string | null): Draft | null {
  if (!value) return null;
  try {
    const draft = JSON.parse(value) as Draft | null;
    return draft?.base && draft.patch && Number.isInteger(draft.version) ? draft : null;
  } catch {
    return null;
  }
}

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
 * flushes what's pending once. Reopened drafts retry independent fields and keep overlaps for review.
 */
export function useAutosave({
  accountId,
  id,
  version,
  initial,
  enabled,
  onRestore,
  onSaved,
  onTitleSaved,
  onResolved,
  onExternalChange,
  save,
}: {
  accountId: string;
  id: string;
  version: number;
  initial: DocumentDetail;
  enabled: boolean;
  onRestore?: (patch: Patch) => void;
  onSaved?: (doc: DocumentDetail, patch: Patch) => void;
  onTitleSaved?: (saved: string, sent: string) => void;
  onResolved?: (doc: DocumentDetail, savedPatch?: Patch) => void;
  /** Same-tab change from elsewhere in the app (e.g. a sidebar rename) — already applied server-side. */
  onExternalChange?: (change: DocumentChangedDetail) => void;
  save?: SaveDocument;
}) {
  const { client, registerNavigationGuard } = useWorkspaceHost();
  const draftPrefix = `oat:document-draft:v1:${encodeURIComponent(accountId)}:${encodeURIComponent(id)}`;
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<SaveConflict | null>(null);
  const [recoveringConflict, setRecoveringConflict] = useState(false);
  const [resolving, setResolving] = useState(false);
  const recoveryInFlight = useRef(false);
  const versionRef = useRef(version);
  const base = useRef<Snapshot>({ title: initial.title, contentJson: initial.contentJson });
  const serverDocument = useRef(initial);
  const recovery = useRef<Recovery>({ entries: [], sources: {}, conflict: {} });
  const pending = useRef<Patch | null>(null);
  const inFlight = useRef<{ patch: Patch; run: Promise<void> } | null>(null);
  const draftKey = useRef<string | null>(null);
  const ownPatch = useRef<Patch | null>(null);
  const editedAt = useRef(0);
  const loadedDraft = useRef(false);
  const rebases = useRef(0);
  const firstDirtyAt = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopped = useRef(false);
  const unmounted = useRef(false);
  const callbacks = useRef({ onSaved, onTitleSaved, onResolved, onExternalChange, onRestore });
  useEffect(() => {
    callbacks.current = { onSaved, onTitleSaved, onResolved, onExternalChange, onRestore };
  });

  const prepareRecoveredConflict = useCallback((patch: Patch) => {
    recovery.current.conflict = patch;
    setRecoveringConflict(patch.title !== undefined || patch.contentJson !== undefined);
  }, []);

  const isConflictLocked = useCallback(() => {
    const { title, contentJson } = recovery.current.conflict;
    return stopped.current || title !== undefined || contentJson !== undefined;
  }, []);

  const persist = useCallback(() => {
    clearTimeout(draftTimer.current);
    draftTimer.current = undefined;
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

  const flushDraft = useCallback(() => {
    if (draftTimer.current !== undefined) persist();
  }, [persist]);

  const retireRecoveredDrafts = useCallback((keep: Patch = {}) => {
    try {
      const storage = window.localStorage;
      for (const { key, draft } of recovery.current.entries) {
        const current = parseDraft(storage.getItem(key));
        if (!current) continue;
        const patch = { ...current.patch };
        for (const field of draftFields) {
          if (keep[field] === undefined && sameDraftField(field, draft, current))
            delete patch[field];
        }
        if (patch.title === undefined && patch.contentJson === undefined) {
          storage.removeItem(key);
        } else if (!jsonEqual(patch, current.patch)) {
          storage.setItem(key, JSON.stringify({ ...current, patch }));
        }
      }
    } catch {
      // Storage can be disabled.
    }
    for (const field of draftFields) {
      if (keep[field] === undefined) delete recovery.current.sources[field];
    }
    if (keep.title === undefined && keep.contentJson === undefined) recovery.current.entries = [];
  }, []);

  const removeRetiredFields = useCallback((patch: Patch) => {
    const retired: Patch = {};
    try {
      const storage = window.localStorage;
      for (const field of draftFields) {
        const entry = recovery.current.sources[field];
        if (
          patch[field] === undefined ||
          !entry ||
          ownPatch.current?.[field] !== undefined ||
          sameDraftField(field, entry.draft, parseDraft(storage.getItem(entry.key)))
        )
          continue;
        delete patch[field];
        delete recovery.current.sources[field];
        Object.assign(retired, { [field]: base.current[field] });
      }
    } catch {
      // Storage can be disabled.
    }
    return retired;
  }, []);

  const finishRecovery = useCallback(
    (doc: DocumentDetail, outcome: 'saved' | 'idle') => {
      const local = recovery.current.conflict;
      retireRecoveredDrafts(local);
      if (local.title === undefined && local.contentJson === undefined) {
        setState(outcome);
        return;
      }
      pending.current = local;
      stopped.current = true;
      setConflict({ local: { ...doc, ...local }, remote: doc });
      setState('conflict');
    },
    [retireRecoveredDrafts],
  );

  const adoptServer = useCallback((doc: DocumentDetail, unsaved: Patch, restoreTitle = true) => {
    const clean: Patch = {};
    if (restoreTitle && unsaved.title === undefined) clean.title = doc.title;
    if (unsaved.contentJson === undefined) clean.contentJson = doc.contentJson;
    callbacks.current.onRestore?.(clean);
    serverDocument.current = doc;
    base.current = { title: doc.title, contentJson: doc.contentJson };
    versionRef.current = doc.version;
  }, []);

  /** `flush` itself, for retries and follow-up saves scheduled from inside it. */
  const again = useRef<() => Promise<void>>(async () => {});
  const flush = useCallback(
    async (options: { keepalive?: boolean } = {}) => {
      clearTimeout(timer.current);
      flushDraft();
      if (inFlight.current || stopped.current || !pending.current) return;
      const patch = pending.current;
      pending.current = null;
      firstDirtyAt.current = null;
      const retired = removeRetiredFields(patch);
      if (retired.title !== undefined || retired.contentJson !== undefined) {
        callbacks.current.onRestore?.(retired);
      }
      if (patch.title === undefined && patch.contentJson === undefined) {
        finishRecovery(serverDocument.current, 'idle');
        setError(null);
        return;
      }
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
          const queued = (pending as { current: Patch | null }).current;
          const recovered = recovery.current.conflict;
          adoptServer(doc, { ...patch, ...queued, ...recovered }, doc.title !== base.current.title);
          if (
            patch.title !== undefined &&
            patch.title !== doc.title &&
            queued?.title === undefined &&
            recovered.title === undefined
          ) {
            callbacks.current.onTitleSaved?.(doc.title, patch.title);
          }
          rebases.current = 0;
          if (ownPatch.current) {
            if (queued?.title === undefined) delete ownPatch.current.title;
            if (queued?.contentJson === undefined) delete ownPatch.current.contentJson;
          }
          persist();
          setError(null);
          // Keeps the sidebar's copy of the version current (renames from there send it).
          announceDocumentChange(doc);
          callbacks.current.onSaved?.(doc, patch);
          if (pending.current) sendNext = true;
          else finishRecovery(doc, 'saved');
        } catch (err) {
          const server = staleDocument(err);
          const retryBase = { ...sentBase };
          const queued = (pending as { current: Patch | null }).current;
          if (server) {
            for (const field of draftFields) {
              const entry = recovery.current.sources[field];
              if (patch[field] === undefined || !entry || ownPatch.current?.[field] !== undefined)
                continue;
              const result = classifyField(field, entry.draft, server, server.version);
              if (result === 'retry') {
                Object.assign(retryBase, { [field]: entry.draft.base[field] });
              } else {
                if (result === 'conflict')
                  Object.assign(recovery.current.conflict, { [field]: patch[field] });
                delete patch[field];
                if (result === 'saved') delete recovery.current.sources[field];
              }
            }
            prepareRecoveredConflict(recovery.current.conflict);
          }
          if (patch.title === undefined && patch.contentJson === undefined && !queued) {
            if (server) adoptServer(server, recovery.current.conflict);
            finishRecovery(server ?? serverDocument.current, 'idle');
            setError(null);
          } else if (
            server &&
            rebases.current < MAX_REBASES &&
            canRebase({ ...patch, ...queued }, retryBase, server)
          ) {
            keepUnsaved(pending, patch);
            rebases.current += 1;
            adoptServer(server, { ...patch, ...queued, ...recovery.current.conflict });
            persist();
            sendNext = true;
          } else if (isApiError(err, 'stale_version')) {
            const unsaved = keepUnsaved(pending, { ...patch, ...recovery.current.conflict });
            flushDraft();
            stopped.current = true;
            setConflict({ local: { ...sentBase, ...unsaved }, remote: server ?? null });
            setError(null);
            setState('conflict');
          } else {
            keepUnsaved(pending, patch);
            // Keep the edits and retry transient failures while the editor is open.
            setState('error');
            setError(err instanceof Error ? err.message : 'Couldn’t save.');
            const transient = isApiError(err) && (err.status === 0 || err.status >= 500);
            if (transient && !unmounted.current) {
              timer.current = setTimeout(() => void again.current(), RETRY_MS);
            }
          }
        }
      })();
      inFlight.current = { patch, run };
      try {
        await run;
      } finally {
        inFlight.current = null;
      }
      if (sendNext) void again.current();
    },
    [
      id,
      client,
      save,
      flushDraft,
      persist,
      adoptServer,
      finishRecovery,
      prepareRecoveredConflict,
      removeRetiredFields,
    ],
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
      if (!enabled || isConflictLocked()) return;
      pending.current = { ...pending.current, ...patch };
      ownPatch.current = { ...ownPatch.current, ...patch };
      editedAt.current = Date.now();
      draftTimer.current ??= setTimeout(persist, DRAFT_CHECKPOINT_MS);
      setState('pending');
      if (!inFlight.current) schedule();
    },
    [enabled, isConflictLocked, persist, schedule],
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
        if (draft) entries.push({ key, draft });
      }
    } catch {
      return;
    }
    if (!entries.length) return;
    recovery.current.entries = entries;
    entries.sort((a, b) => (a.draft.updatedAt ?? 0) - (b.draft.updatedAt ?? 0));
    const patch: Patch = {};
    const local: Patch = {};
    for (const field of draftFields) {
      const entry = entries.findLast(({ draft }) => draft.patch[field] !== undefined);
      if (!entry) continue;
      const result = classifyField(field, entry.draft, base.current, versionRef.current);
      if (result !== 'saved') {
        recovery.current.sources[field] = entry;
        Object.assign(result === 'retry' ? patch : local, { [field]: entry.draft.patch[field] });
      }
    }
    // Lock the editor in the same render that displays the draft read from localStorage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    prepareRecoveredConflict(local);
    if (patch.title === undefined && patch.contentJson === undefined) {
      finishRecovery(serverDocument.current, 'idle');
      return;
    }
    pending.current = patch;
    callbacks.current.onRestore?.({ ...patch, ...local });
    schedule();
  }, [draftPrefix, enabled, finishRecovery, prepareRecoveredConflict, schedule]);

  // Same-tab changes made elsewhere (sidebar rename/move, restore): adopt their version.
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<DocumentChangedDetail>).detail;
      if (stopped.current || detail.id !== id || detail.version <= versionRef.current) return;
      flushDraft();
      versionRef.current = detail.version;
      base.current = { ...base.current, title: detail.title };
      if (pending.current?.title === undefined && inFlight.current?.patch.title === undefined) {
        callbacks.current.onExternalChange?.(detail);
      }
    };
    window.addEventListener(DOCUMENT_CHANGED_EVENT, listener);
    return () => window.removeEventListener(DOCUMENT_CHANGED_EVENT, listener);
  }, [id, flushDraft]);

  // Leaving: warn while something is unsaved; flush when the tab is hidden or the editor unmounts.
  useEffect(() => {
    unmounted.current = false;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      flushDraft();
      if (pending.current || inFlight.current) event.preventDefault();
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') void flush({ keepalive: true });
    };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('pagehide', flushDraft);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('pagehide', flushDraft);
      document.removeEventListener('visibilitychange', hidden);
      // One last best-effort save; no timed retries once the editor is gone.
      void flush({ keepalive: true });
      unmounted.current = true;
      clearTimeout(timer.current);
    };
  }, [flush, flushDraft]);

  const retry = useCallback(() => void flush(), [flush]);

  /**
   * Saves everything pending and waits until nothing is in flight (before a server-side write such as
   * enhancing). `false` if edits are still unsaved after a few attempts or saving stopped (conflict).
   */
  const settle = useCallback(async (): Promise<boolean> => {
    flushDraft();
    for (let attempt = 0; attempt < 10; attempt++) {
      if (stopped.current) return false;
      if (!pending.current && !inFlight.current) return true;
      if (inFlight.current) {
        await inFlight.current.run;
      } else {
        await flush();
        if (pending.current && !inFlight.current) return false; // the save failed; edits kept
      }
    }
    return false;
  }, [flush, flushDraft]);

  useEffect(() => {
    if (registerNavigationGuard) {
      const confirm = async () => {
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
      };
      const unregisterNavigation = registerNavigationGuard(confirm);
      const unregisterWorkspace = registerBeforeWorkspaceLeave(confirm);
      return () => {
        unregisterNavigation();
        unregisterWorkspace();
      };
    }
    return registerBeforeWorkspaceLeave(async () => {
      if (!pending.current && !inFlight.current) return true;
      const ok = await settle();
      if (!ok) {
        toast.error(
          'Your latest edits aren’t saved yet. Save or reload before switching workspaces.',
        );
      }
      return ok;
    });
  }, [registerNavigationGuard, settle]);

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
      const candidate = choice === 'local' ? pending.current : undefined;
      if (candidate) removeRetiredFields(candidate);
      const savedPatch =
        candidate?.title !== undefined || candidate?.contentJson !== undefined
          ? candidate
          : undefined;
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
        ownPatch.current = null;
        prepareRecoveredConflict({});
        persist();
        retireRecoveredDrafts();
        if (unmounted.current) return;
        callbacks.current.onResolved?.(doc, savedPatch);
        pending.current = null;
        stopped.current = false;
        rebases.current = 0;
        firstDirtyAt.current = null;
        versionRef.current = doc.version;
        base.current = { title: doc.title, contentJson: doc.contentJson };
        serverDocument.current = doc;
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
    [
      client,
      conflict,
      id,
      save,
      persist,
      prepareRecoveredConflict,
      removeRetiredFields,
      retireRecoveredDrafts,
    ],
  );
  const loadLatest = useCallback(() => resolveConflict('latest'), [resolveConflict]);
  const keepLocal = useCallback(() => resolveConflict('local'), [resolveConflict]);

  return {
    state,
    error,
    conflict,
    recoveringConflict,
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
