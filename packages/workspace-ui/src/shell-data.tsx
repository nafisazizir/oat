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
import { subtreeIds } from './tree';

import { applyTreeOps, type TreeOp } from './optimistic-tree';

type Pending = { key: number; op: TreeOp; confirmedFor: ShellData | null };
type Retained = { node: DocumentNode; confirmedFor: ShellData };

const sameWorkspace = (a: ShellData, b: ShellData) =>
  a.workspace.id === b.workspace.id && a.user.id === b.user.id;

type OptimisticTree = {
  /** Shows `op` right away; returns a handle to confirm or roll it back. */
  apply(op: TreeOp): { confirm(node?: DocumentNode): void; rollback(): void };
  /** Some op is still waiting for the server. */
  saving: boolean;
  requestTrash(open: boolean): void;
  trashStatus: 'loading' | 'error' | 'ready';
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
  retainUnloadedNodes = false,
}: {
  value: ShellData;
  children: React.ReactNode;
  loadTrash?: () => Promise<DocumentNode[]>;
  retainUnloadedNodes?: boolean;
}) {
  const [pending, setPending] = useState<readonly Pending[]>([]);
  const [retained, setRetained] = useState<readonly Retained[]>([]);
  const nextKey = useRef(0);
  const latest = useRef(value);
  const [trashOpen, requestTrash] = useState(false);
  const [trashRead, setTrashRead] = useState<{
    value: ShellData;
    nodes: DocumentNode[] | null;
  } | null>(null);
  useEffect(() => {
    if (!trashOpen || !loadTrash) return;
    let ignore = false;
    void loadTrash().then(
      (nodes) => {
        if (!ignore) setTrashRead({ value, nodes });
      },
      () => {
        if (!ignore) setTrashRead({ value, nodes: null });
      },
    );
    return () => {
      ignore = true;
    };
  }, [trashOpen, loadTrash, value]);
  const closeOrOpen = useCallback((open: boolean) => {
    if (!open) setTrashRead(null);
    requestTrash(open);
  }, []);
  const trashStatus = !loadTrash
    ? 'ready'
    : trashRead?.value !== value
      ? 'loading'
      : trashRead.nodes === null
        ? 'error'
        : 'ready';
  useEffect(() => {
    latest.current = value;
  }, [value]);

  // Server data changed: drop the ops that were confirmed against an older copy.
  const live = pending.filter((p) => p.confirmedFor === null || p.confirmedFor === value);
  if (live.length !== pending.length) setPending(live);

  // A bounded refresh can omit a mutation's result until the user reaches its page.
  const visibleRetained = retained.filter(
    ({ node, confirmedFor }) =>
      retainUnloadedNodes &&
      sameWorkspace(confirmedFor, value) &&
      (value === confirmedFor ||
        !value.documents.some(
          (d) =>
            d.id === node.id && d.parentId === node.parentId && d.visibility === node.visibility,
        )),
  );
  if (visibleRetained.length !== retained.length) setRetained(visibleRetained);

  const apply = useCallback(
    (op: TreeOp) => {
      const key = nextKey.current++;
      const startedFor = latest.current;
      setPending((prev) => [...prev, { key, op, confirmedFor: null }]);
      return {
        confirm: (node?: DocumentNode) => {
          const confirmedFor = latest.current;
          setPending((prev) => prev.map((p) => (p.key === key ? { ...p, confirmedFor } : p)));
          if (!retainUnloadedNodes || !sameWorkspace(startedFor, confirmedFor)) return;
          if (node) {
            setRetained((prev) => [
              ...prev.filter((entry) => entry.node.id !== node.id),
              { node, confirmedFor },
            ]);
          } else if (op.type === 'trash' || op.type === 'deleteFolder') {
            setRetained((prev) => {
              const removed =
                op.type === 'trash'
                  ? new Set([op.id])
                  : subtreeIds(
                      [...prev.map((entry) => entry.node), ...confirmedFor.documents],
                      op.id,
                    );
              return prev.filter((entry) => !removed.has(entry.node.id));
            });
          }
        },
        rollback: () => setPending((prev) => prev.filter((p) => p.key !== key)),
      };
    },
    [retainUnloadedNodes],
  );

  const data = useMemo(() => {
    const base =
      trashRead?.value === value && trashRead.nodes ? { ...value, trash: trashRead.nodes } : value;
    const documents = retained.length
      ? [
          ...new Map([
            ...base.documents.map((node) => [node.id, node] as const),
            ...retained.map(({ node }) => [node.id, node] as const),
          ]).values(),
        ]
      : base.documents;
    return applyTreeOps(
      documents === base.documents ? base : { ...base, documents },
      pending.filter((p) => p.confirmedFor === null || p.confirmedFor === value).map((p) => p.op),
    );
  }, [value, pending, retained, trashRead]);
  const saving = pending.some((p) => p.confirmedFor === null);
  const tree = useMemo(
    () => ({ apply, saving, requestTrash: closeOrOpen, trashStatus }) as const,
    [apply, saving, closeOrOpen, trashStatus],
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
