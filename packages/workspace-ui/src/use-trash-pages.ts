'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { DocumentNode } from './tree';

export type LoadTrash = (
  cursor: string | null,
  signal: AbortSignal,
) => Promise<{ nodes: DocumentNode[]; nextCursor: string | null }>;

type Session = {
  key: string;
  loader: LoadTrash;
  controller: AbortController;
  removed: Set<string>;
  loading: boolean;
};

type Read = {
  session: Session;
  nodes: DocumentNode[] | null;
  nextCursor: string | null;
  retrying: boolean;
  moreStatus: 'idle' | 'loading' | 'error';
};

export function useTrashPages(key: string, loader?: LoadTrash) {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<Read | null>(null);
  const current = useRef<Session | null>(null);
  const active =
    open &&
    read?.session.key === key &&
    read.session.loader === loader &&
    !read.session.controller.signal.aborted
      ? read
      : null;

  const load = useCallback((session: Session, cursor: string | null) => {
    const { signal } = session.controller;
    if (session.loading || signal.aborted) return;
    session.loading = true;
    void session.loader(cursor, signal).then(
      (page) => {
        session.loading = false;
        if (signal.aborted) return;
        setRead((prev) => {
          const nodes = cursor !== null && prev?.session === session ? (prev.nodes ?? []) : [];
          const seen = new Set(nodes.map(({ id }) => id));
          return {
            session,
            nodes: [
              ...nodes,
              ...page.nodes.filter(({ id }) => !seen.has(id) && !session.removed.has(id)),
            ],
            nextCursor: page.nextCursor,
            retrying: false,
            moreStatus: 'idle',
          };
        });
      },
      () => {
        session.loading = false;
        if (signal.aborted) return;
        setRead((prev) =>
          cursor !== null && prev?.session === session
            ? { ...prev, moreStatus: 'error' }
            : { session, nodes: null, nextCursor: null, retrying: false, moreStatus: 'idle' },
        );
      },
    );
  }, []);

  useEffect(() => {
    if (!open || !loader) return;
    const session = {
      key,
      loader,
      controller: new AbortController(),
      removed: new Set<string>(),
      loading: false,
    };
    current.current = session;
    load(session, null);
    return () => session.controller.abort();
  }, [open, key, loader, load]);

  const requestTrash = useCallback((next: boolean) => {
    if (!next) {
      current.current?.controller.abort();
      setRead(null);
    }
    setOpen(next);
  }, []);

  const retryTrash = useCallback(() => {
    if (!active || active.nodes !== null || active.session.loading) return;
    setRead((prev) => (prev?.session === active.session ? { ...prev, retrying: true } : prev));
    load(active.session, null);
  }, [active, load]);

  const loadMoreTrash = useCallback(() => {
    if (!active || active.nextCursor === null || active.session.loading) return;
    setRead((prev) =>
      prev?.session === active.session ? { ...prev, moreStatus: 'loading' } : prev,
    );
    load(active.session, active.nextCursor);
  }, [active, load]);

  // Keep confirmed removals across shell refreshes and out of any in-flight page.
  const forget = useCallback((key: string, id: string) => {
    const session = current.current;
    if (!session || session.key !== key || session.controller.signal.aborted) return;
    session.removed.add(id);
    setRead((prev) =>
      prev?.session === session && prev.nodes
        ? { ...prev, nodes: prev.nodes.filter((node) => node.id !== id) }
        : prev,
    );
  }, []);

  return {
    nodes: active?.nodes,
    requestTrash,
    retryTrash,
    loadMoreTrash,
    trashStatus: !loader
      ? 'ready'
      : !active
        ? 'loading'
        : active.retrying
          ? 'retrying'
          : active.nodes
            ? 'ready'
            : 'error',
    hasMoreTrash: active?.nextCursor != null,
    moreTrashStatus: active?.moreStatus ?? 'idle',
    forget,
  } as const;
}
