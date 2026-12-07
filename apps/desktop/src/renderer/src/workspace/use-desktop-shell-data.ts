import type { DesktopUser, MeetingNoteSummary, WorkspacesSnapshot } from '@oat/core/bridge';
import { TRASH_LOOKUP_BATCH_SIZE } from '@oat/client';
import { documentNode, loadShellData, type ShellData, type DocumentNode } from '@oat/workspace-ui';
import { homeDocuments, type HomeDocument } from '@oat/workspace-ui/home-model';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call } from '../bridge';
import { api } from '../lib/api';
import { useMeetingNotes } from '../meetings/meetings-state';
import { useApiOnline } from './api-status';

export function localShellData(
  user: DesktopUser,
  snapshot: WorkspacesSnapshot | null,
  cached?: ShellData | null,
): ShellData {
  const workspaces =
    snapshot?.workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      role: w.role ?? ('viewer' as const),
      members: cached?.workspaces.find((known) => known.id === w.id)?.members ?? 1,
      icon: cached?.workspaces.find((known) => known.id === w.id)?.icon,
    })) ?? [];
  const workspace = workspaces.find((w) => w.id === snapshot?.activeId) ??
    workspaces[0] ?? { id: '', name: user.name || user.email, role: 'viewer' as const, members: 1 };
  return {
    user: { ...user, name: user.name || user.email, image: null },
    workspace,
    workspaces,
    documents: [],
    trash: [],
    canJoin: false,
  };
}

export function mergeLocalNotes(shell: ShellData, notes: readonly MeetingNoteSummary[]): ShellData {
  const known = new Set([...shell.documents, ...shell.trash].map((n) => n.id));
  const local: DocumentNode[] = notes
    .filter((n) => n.workspaceId === shell.workspace.id && !known.has(n.documentId))
    .map((n) => ({
      id: n.documentId,
      title: n.title,
      kind: 'meeting',
      visibility: n.visibility,
      parentId: null,
      ownerId: n.ownerId,
      updatedAt: n.endedAt ?? n.startedAt ?? n.createdAt,
      access: { edit: n.ownerId === shell.user.id, delete: n.ownerId === shell.user.id },
    }));
  const localTitles = new Map(notes.map((n) => [n.documentId, n.title]));
  const documents = shell.documents.map((node) =>
    node.kind === 'meeting' && localTitles.has(node.id)
      ? { ...node, title: localTitles.get(node.id)! }
      : node,
  );
  return { ...shell, documents: [...documents, ...local] };
}

export function useDesktopShellData(
  user: DesktopUser,
  snapshot: WorkspacesSnapshot | null,
  lastSyncedAt: number | null,
  pullRevision: number,
  selectedId?: string,
) {
  const [loaded, setLoaded] = useState<{
    data: Omit<ShellData, 'canJoin'>;
    requestedWorkspaceId: string | null | undefined;
  } | null>(null);
  const [canJoin, setCanJoin] = useState(false);
  const remote = useMemo(() => (loaded ? { ...loaded.data, canJoin } : null), [loaded, canJoin]);
  const { id, name, email } = user;
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [appOrigin, setAppOrigin] = useState('');
  const needsRetry = useRef(false);
  const pendingLoad = useRef<AbortController | null>(null);
  const [knownTrash, setKnownTrash] = useState<{ scope: string; nodes: DocumentNode[] } | null>(
    null,
  );
  const apiOnline = useApiOnline();
  const localWorkspaceId = snapshot?.activeId;
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  useEffect(() => {
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, [refresh]);
  useEffect(() => {
    void call('app:info')
      .then((info) => setAppOrigin(info.appOrigin))
      .catch(() => {});
  }, []);
  const load = useCallback(() => {
    pendingLoad.current?.abort();
    const attempt = new AbortController();
    pendingLoad.current = attempt;
    needsRetry.current = false;
    void loadShellData(
      api,
      { id, name: name || email, email, image: null },
      localWorkspaceId ?? undefined,
    ).then(
      (data) => {
        if (attempt.signal.aborted) return;
        setLoaded({ data, requestedWorkspaceId: localWorkspaceId });
        setFailed(false);
      },
      () => {
        if (attempt.signal.aborted) return;
        needsRetry.current = true;
        setFailed(true);
      },
    );
  }, [id, name, email, localWorkspaceId]);
  useEffect(() => {
    load();
    return () => pendingLoad.current?.abort();
  }, [load, pullRevision, revision]);
  useEffect(() => {
    if (lastSyncedAt !== null && needsRetry.current) load();
  }, [lastSyncedAt, load]);
  useEffect(() => {
    let active = true;
    void api.workspaces.joinable().then(
      (choices) => {
        if (active) setCanJoin(choices.invites.length > 0 || choices.workspaces.length > 0);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [id, lastSyncedAt, revision]);
  const remoteWorkspaceId = remote?.workspace.id;
  const requestedWorkspaceId = loaded?.requestedWorkspaceId;
  const knownWorkspace = snapshot?.workspaces.some((w) => w.id === remoteWorkspaceId);
  useEffect(() => {
    if (
      knownWorkspace &&
      remoteWorkspaceId &&
      localWorkspaceId !== remoteWorkspaceId &&
      requestedWorkspaceId === localWorkspaceId &&
      !failed &&
      apiOnline
    )
      void call('workspaces:set-active', { workspaceId: remoteWorkspaceId }).catch(() => {});
  }, [
    knownWorkspace,
    remoteWorkspaceId,
    localWorkspaceId,
    requestedWorkspaceId,
    failed,
    apiOnline,
  ]);
  const local = useMemo(() => localShellData(user, snapshot, remote), [user, snapshot, remote]);
  const base = useMemo(
    () =>
      failed || !apiOnline
        ? {
            ...local,
            documents: remote?.workspace.id === local.workspace.id ? remote.documents : [],
            trash: remote?.workspace.id === local.workspace.id ? remote.trash : [],
          }
        : (remote ?? local),
    [failed, apiOnline, local, remote],
  );
  const workspaceId = base.workspace.id;
  const notes = useMeetingNotes(workspaceId || null);
  const scope = JSON.stringify([id, workspaceId, base.workspace.role]);
  const liveIds = useMemo(() => new Set(base.documents.map((node) => node.id)), [base.documents]);
  const lookupKey = JSON.stringify(
    [
      ...new Set([
        ...(notes ?? [])
          .filter((note) => note.workspaceId === workspaceId)
          .map((note) => note.documentId),
        ...(selectedId ? [selectedId] : []),
      ]),
    ]
      .filter((docId) => !liveIds.has(docId))
      .sort(),
  );
  useEffect(() => {
    if (loaded?.data.workspace.id !== workspaceId || !apiOnline || failed) return;
    const ids: string[] = JSON.parse(lookupKey);
    if (!ids.length) return;
    const controller = new AbortController();
    const requests = [];
    for (let i = 0; i < ids.length; i += TRASH_LOOKUP_BATCH_SIZE) {
      requests.push(
        api.documents.trashByIds(workspaceId, ids.slice(i, i + TRASH_LOOKUP_BATCH_SIZE), {
          signal: controller.signal,
        }),
      );
    }
    const requested = new Set(ids);
    void Promise.all(requests).then(
      (pages) => {
        if (controller.signal.aborted) return;
        const nodes = pages
          .flat()
          .filter((doc) => requested.has(doc.id))
          .map(documentNode);
        setKnownTrash((previous) => ({
          scope,
          nodes: [
            ...(previous?.scope === scope
              ? previous.nodes.filter(({ id }) => !requested.has(id) && !liveIds.has(id))
              : []),
            ...nodes,
          ],
        }));
      },
      () => {},
    );
    return () => controller.abort();
  }, [loaded, workspaceId, scope, lookupKey, liveIds, failed, apiOnline]);
  const trash = useMemo(() => {
    if (knownTrash?.scope !== scope) return base.trash;
    const ids = new Set<string>(JSON.parse(lookupKey));
    return knownTrash.nodes.filter((node) => ids.has(node.id));
  }, [base.trash, knownTrash, scope, lookupKey]);
  const data = useMemo(
    () => mergeLocalNotes({ ...base, trash }, notes ?? []),
    [base, trash, notes],
  );
  const loadTrash = useCallback(
    async (cursor: string | null, signal: AbortSignal) => {
      const page = await api.documents.trashPage(
        { workspaceId, cursor: cursor ?? undefined },
        {
          signal,
        },
      );
      return { nodes: page.documents.map(documentNode), nextCursor: page.nextCursor };
    },
    [workspaceId],
  );
  const matchingRemote = remote?.workspace.id === base.workspace.id ? remote : null;
  const localHome: HomeDocument[] = (notes ?? [])
    .filter((note) => note.workspaceId === base.workspace.id)
    .map((note) => ({
      id: note.documentId,
      title: note.title,
      kind: 'meeting',
      updatedAt: note.updatedAt ?? note.endedAt ?? note.startedAt ?? note.createdAt,
      meetingId: note.meetingId,
      pending: note.pending,
    }));
  const home = {
    documents: homeDocuments(matchingRemote?.documents ?? [], localHome, {
      trash,
      includeCached: failed || !apiOnline,
    }),
    loading: !matchingRemote && !failed && apiOnline,
    error: failed || !apiOnline ? 'Couldn’t load notes. Showing saved and pending notes.' : null,
    retry: refresh,
  };
  return {
    data,
    home,
    notes,
    refresh,
    revision,
    appOrigin,
    online: apiOnline && !failed,
    loadTrash,
  };
}
