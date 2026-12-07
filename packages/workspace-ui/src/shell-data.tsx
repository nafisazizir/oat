'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import type { DocumentNode, ShellData } from './tree';

import { applyTreeOps, type TreeOp } from './optimistic-tree';
import { useTrashPages, type LoadTrash } from './use-trash-pages';
import { announceDocumentAccessChange } from './document-events';

type Pending = { key: number; op: TreeOp; confirmedFor: ShellData | null };
type Retained = { node: DocumentNode; checkedFor: ShellData };

const sameWorkspace = (a: ShellData, b: ShellData) =>
  a.workspace.id === b.workspace.id && a.user.id === b.user.id;

const trashKey = (data: ShellData) =>
  JSON.stringify([data.workspace.id, data.user.id, data.workspace.role]);

type OptimisticTree = {
  /** Shows `op` right away; returns a handle to confirm or roll it back. */
  apply(op: TreeOp): { confirm(node?: DocumentNode): void; rollback(): void };
  /** Some op is still waiting for the server. */
  saving: boolean;
  requestTrash(open: boolean): void;
  retryTrash(): void;
  loadMoreTrash(): void;
  trashRows: readonly DocumentNode[];
  trashStatus: 'loading' | 'error' | 'retrying' | 'ready';
  hasMoreTrash: boolean;
  moreTrashStatus: 'idle' | 'loading' | 'error';
};

const ShellDataContext = createContext<ShellData | null>(null);
const OptimisticTreeContext = createContext<OptimisticTree | null>(null);

/**
 * Makes the server-loaded shell data (`getShellData()`) available to the client shell, with pending
 * sidebar mutations (create, rename, move, trash…) applied on top. A confirmed op is kept until the
 * server data it was confirmed against has been replaced (the `router.refresh()` that follows every
 * mutation), so rows never jump back between the response and the refresh.
 */
export function ShellDataProvider({
  value,
  children,
  loadTrash,
  loadSidebarNodes,
}: {
  value: ShellData;
  children: React.ReactNode;
  loadTrash?: LoadTrash;
  loadSidebarNodes?: (ids: readonly string[], signal: AbortSignal) => Promise<DocumentNode[]>;
}) {
  const [pending, setPending] = useState<readonly Pending[]>([]);
  const [retained, setRetained] = useState<readonly Retained[]>([]);
  const nextKey = useRef(0);
  const latest = useRef(value);
  const {
    nodes: trashNodes,
    requestTrash,
    retryTrash,
    loadMoreTrash,
    trashStatus,
    hasMoreTrash,
    moreTrashStatus,
    forget,
  } = useTrashPages(trashKey(value), loadTrash);
  useEffect(() => {
    latest.current = value;
  }, [value]);

  // Server data changed: drop the ops that were confirmed against an older copy.
  const live = pending.filter((p) => p.confirmedFor === null || p.confirmedFor === value);
  if (live.length !== pending.length) setPending(live);

  // A bounded refresh can omit a mutation's result until the user reaches its page.
  const loadedIds = useMemo(() => new Set(value.documents.map(({ id }) => id)), [value.documents]);
  const visibleRetained = retained.filter(
    ({ node, checkedFor }) =>
      loadSidebarNodes &&
      sameWorkspace(checkedFor, value) &&
      (checkedFor === value || !loadedIds.has(node.id)),
  );
  if (visibleRetained.length !== retained.length) setRetained(visibleRetained);

  useEffect(() => {
    if (!loadSidebarNodes) return;
    const checking = new Set(
      retained.filter(
        ({ node, checkedFor }) =>
          checkedFor !== value && sameWorkspace(checkedFor, value) && !loadedIds.has(node.id),
      ),
    );
    if (!checking.size) return;
    const controller = new AbortController();
    const reconcile = (nodes: DocumentNode[]) => {
      if (controller.signal.aborted) return;
      const byId = new Map(nodes.map((node) => [node.id, node]));
      setRetained((previous) =>
        previous.flatMap((entry) => {
          if (!checking.has(entry)) return [entry];
          const node = byId.get(entry.node.id);
          return node ? [{ node, checkedFor: value }] : [];
        }),
      );
    };
    void loadSidebarNodes(
      [...checking].map(({ node }) => node.id),
      controller.signal,
    ).then(reconcile, () => reconcile([]));
    return () => controller.abort();
  }, [loadSidebarNodes, loadedIds, retained, value]);

  const apply = useCallback(
    (op: TreeOp) => {
      const key = nextKey.current++;
      const startedFor = latest.current;
      setPending((prev) => [...prev, { key, op, confirmedFor: null }]);
      return {
        confirm: (node?: DocumentNode) => {
          const confirmedFor = latest.current;
          setPending((prev) => prev.map((p) => (p.key === key ? { ...p, confirmedFor } : p)));
          if (op.type === 'restore' || op.type === 'deleteForever') {
            forget(trashKey(startedFor), op.id);
          }
          if (
            op.type === 'trash' ||
            op.type === 'restore' ||
            op.type === 'deleteForever' ||
            op.type === 'deleteFolder' ||
            (op.type === 'move' && op.visibility !== undefined)
          ) {
            announceDocumentAccessChange(startedFor.workspace.id);
          }
          if (!loadSidebarNodes || !sameWorkspace(startedFor, confirmedFor)) return;
          if (node) {
            setRetained((prev) => [
              ...prev.filter((entry) => entry.node.id !== node.id),
              { node, checkedFor: confirmedFor },
            ]);
          }
        },
        rollback: () => setPending((prev) => prev.filter((p) => p.key !== key)),
      };
    },
    [forget, loadSidebarNodes],
  );

  const { data, trashRows } = useMemo(() => {
    const pagedIds = new Set(trashNodes?.map(({ id }) => id));
    const knownOnly = trashNodes ? value.trash.filter(({ id }) => !pagedIds.has(id)) : [];
    const base = trashNodes ? { ...value, trash: [...trashNodes, ...knownOnly] } : value;
    const documents = retained.length
      ? [
          ...base.documents,
          ...retained.flatMap(({ node }) => (loadedIds.has(node.id) ? [] : [node])),
        ]
      : base.documents;
    const data = applyTreeOps(
      documents === base.documents ? base : { ...base, documents },
      pending.filter((p) => p.confirmedFor === null || p.confirmedFor === value).map((p) => p.op),
    );
    const hiddenIds = new Set(knownOnly.map(({ id }) => id));
    return {
      data,
      trashRows: knownOnly.length ? data.trash.filter(({ id }) => !hiddenIds.has(id)) : data.trash,
    };
  }, [value, loadedIds, pending, retained, trashNodes]);
  const saving = pending.some((p) => p.confirmedFor === null);
  const tree = useMemo(
    () => ({
      apply,
      saving,
      requestTrash,
      retryTrash,
      loadMoreTrash,
      trashRows,
      trashStatus,
      hasMoreTrash,
      moreTrashStatus,
    }),
    [
      apply,
      saving,
      requestTrash,
      retryTrash,
      loadMoreTrash,
      trashRows,
      trashStatus,
      hasMoreTrash,
      moreTrashStatus,
    ],
  );

  return (
    <OptimisticTreeContext.Provider value={tree}>
      <ShellDataContext.Provider value={data}>{children}</ShellDataContext.Provider>
    </OptimisticTreeContext.Provider>
  );
}

export function useShellData(): ShellData {
  const context = useContext(ShellDataContext);
  if (!context) throw new Error('useShellData must be used within a ShellDataProvider.');
  return context;
}

export function useOptimisticTree(): OptimisticTree {
  const context = useContext(OptimisticTreeContext);
  if (!context) throw new Error('useOptimisticTree must be used within a ShellDataProvider.');
  return context;
}
