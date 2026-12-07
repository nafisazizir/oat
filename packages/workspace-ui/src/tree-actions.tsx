'use client';

import type { DocumentKind as ApiDocumentKind } from '@oat/core';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@oat/ui/components/alert-dialog';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@oat/ui/components/command';
import { IconFolder, IconLock, IconUsers } from '@tabler/icons-react';
import { useWorkspaceHost } from './host';
import { hrefOf } from './routes';
import { OatApiError } from '@oat/client';
import type { ApiErrorBody, FolderDestination } from '@oat/services/dto/api-types';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';

import {
  announceDocumentChange,
  DOCUMENT_CHANGED_EVENT,
  type DocumentChangedDetail,
} from './document-events';

import { canRebase } from '@oat/services/json-equal';
import {
  type Area,
  areaOf,
  type DocumentNode,
  documentNode,
  folderNode,
  indexTreePaths,
  pathOf,
  subtreeIds,
  titleOf,
} from './tree';

import { PENDING_ID_PREFIX } from './optimistic-tree';
import { useOptimisticTree, useShellData } from './shell-data';
import { TrashDialog } from './trash-dialog';
import { useTreePagination } from './tree-pagination';

const isApiError = (error: unknown, code: string): error is OatApiError =>
  error instanceof OatApiError && error.code === code;

type MoveTarget = Pick<DocumentNode, 'title' | 'kind' | 'visibility' | 'ownerId'> & {
  path?: string;
};

/*
 * Every sidebar mutation (create, rename, move, trash, restore, delete) goes through here: one place
 * that calls the API (`src/lib/api-client.ts`), refreshes the server-rendered shell (`host.refresh()`)
 * and shows the dialogs (Move to…, the D-18 "this becomes private" confirmation, folder delete, trash).
 * Each mutation shows in the sidebar right away (`useOptimisticTree`) and rolls back with a toast if the
 * server refuses it.
 */

type NewPageOptions = { area?: Area; folderId?: string | null; kind?: ApiDocumentKind };

type TreeActions = {
  newPage(options?: NewPageOptions): Promise<void>;
  newFolder(options: { area?: Area; parentId?: string | null }): Promise<void>;
  /** The node whose name is being edited inline in the sidebar. */
  renamingId: string | null;
  startRename(id: string): void;
  cancelRename(): void;
  rename(node: DocumentNode, name: string): Promise<void>;
  openMoveDialog(node: DocumentNode): void;
  /** Move into `folderId` (`null` = root). Asks first when the item would become private. */
  move(node: DocumentNode, folderId: string | null, folder?: MoveTarget): Promise<void>;
  /** Documents go to the trash; folders ask for confirmation, then trash their documents. */
  remove(node: DocumentNode): void;
  restore(node: DocumentNode): Promise<void>;
  deleteForever(node: DocumentNode): Promise<void>;
  openTrash(): void;
  /** Whether the user may create items in the active workspace (not a viewer). */
  canCreate: boolean;
};

const TreeActionsContext = createContext<TreeActions | null>(null);

export function useTreeActions(): TreeActions {
  const context = useContext(TreeActionsContext);
  if (!context) throw new Error('useTreeActions must be used within TreeActionsProvider.');
  return context;
}

function errorToast(error: unknown, fallback: string) {
  const message = error instanceof OatApiError ? error.message : fallback;
  toast.error(fallback, message !== fallback ? { description: message } : undefined);
}

type Confirm = {
  title: string;
  description: string;
  action: string;
  destructive?: boolean;
  run: () => Promise<void>;
};

let pendingIds = 0;

export function TreeActionsProvider({ children }: { children: React.ReactNode }) {
  const host = useWorkspaceHost();
  const { client } = host;
  const pathname = hrefOf(host.route).split('?')[0];
  const { workspace, documents, user } = useShellData();
  const tree = useOptimisticTree();
  const paginated = useTreePagination() !== null;
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [moving, setMoving] = useState<DocumentNode | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const canCreate = workspace.role !== 'viewer';
  const busy = useRef(false);

  const refresh = useCallback(() => host.refresh(), [host]);

  /** A row for an item the server hasn't created yet (it can't be opened until it has an id). */
  const placeholder = useCallback(
    (kind: DocumentNode['kind'], title: string, area: Area, parentId: string | null) => {
      const parent = parentId ? documents.find((d) => d.id === parentId) : undefined;
      return {
        id: `${PENDING_ID_PREFIX}${++pendingIds}`,
        title,
        kind,
        visibility: parent?.visibility ?? (area === 'shared' ? 'workspace' : 'private'),
        parentId,
        ownerId: user.id,
        updatedAt: new Date().toISOString(),
        access: { edit: false, delete: false },
      } satisfies DocumentNode;
    },
    [documents, user.id],
  );

  const newPage = useCallback(
    async ({ area = 'private', folderId = null, kind = 'page' }: NewPageOptions = {}) => {
      if (busy.current) return;
      busy.current = true;
      let shown: ReturnType<typeof tree.apply> | undefined;
      try {
        if (host.confirmNavigation && !(await host.confirmNavigation())) return;
        shown = tree.apply({
          type: 'create',
          node: placeholder(kind === 'meeting' ? 'meeting' : 'page', '', area, folderId),
        });
        const doc = await client.documents.create({
          workspaceId: workspace.id,
          folderId,
          kind,
          ...(folderId ? {} : { visibility: area === 'shared' ? 'workspace' : 'private' }),
        });
        if (paginated) {
          const node = documentNode(doc);
          tree.apply({ type: 'create', node }).confirm(node);
          shown.rollback();
        } else {
          shown.confirm();
        }
        const target = { view: 'document' as const, id: doc.id };
        if (host.confirmNavigation) host.navigate(target, { confirmed: true });
        else host.navigate(target);
        refresh();
      } catch (error) {
        shown?.rollback();
        errorToast(
          error,
          kind === 'meeting' ? 'Couldn’t create the note' : 'Couldn’t create the page',
        );
      } finally {
        busy.current = false;
      }
    },
    [workspace.id, host, refresh, tree, placeholder, client, paginated],
  );

  const newFolder = useCallback(
    async ({ area = 'private', parentId = null }: { area?: Area; parentId?: string | null }) => {
      const shown = tree.apply({
        type: 'create',
        node: placeholder('folder', 'New folder', area, parentId),
      });
      try {
        const folder = await client.folders.create({
          workspaceId: workspace.id,
          parentId,
          name: 'New folder',
          ...(parentId ? {} : { visibility: area === 'shared' ? 'workspace' : 'private' }),
        });
        // Swap the placeholder for the real folder so it can be renamed right away.
        const node = folderNode(folder);
        tree.apply({ type: 'create', node }).confirm(node);
        shown.rollback();
        setRenamingId(folder.id);
        refresh();
      } catch (error) {
        shown.rollback();
        errorToast(error, 'Couldn’t create the folder');
      }
    },
    [workspace.id, refresh, tree, placeholder, client],
  );

  // Newest version seen per document in this tab (autosaves, moves, restores announce theirs), so a
  // sidebar rename doesn't send the stale version the server-rendered tree was loaded with.
  const knownVersions = useRef(new Map<string, number>());
  useEffect(() => {
    const listener = (event: Event) => {
      const { id, version } = (event as CustomEvent<DocumentChangedDetail>).detail;
      if (version > (knownVersions.current.get(id) ?? -1)) knownVersions.current.set(id, version);
    };
    window.addEventListener(DOCUMENT_CHANGED_EVENT, listener);
    return () => window.removeEventListener(DOCUMENT_CHANGED_EVENT, listener);
  }, []);

  const renameDocument = useCallback(
    async (node: DocumentNode, title: string) => {
      const baseVersion = Math.max(node.version ?? 0, knownVersions.current.get(node.id) ?? 0);
      try {
        return await client.documents.update(node.id, { baseVersion, title });
      } catch (error) {
        // A title-only patch can't clobber content: if the title on the server is still the one the
        // user saw, only other fields changed (e.g. the body was edited elsewhere) — re-send once.
        const server = isApiError(error, 'stale_version')
          ? (error.details as ApiErrorBody | undefined)?.document
          : undefined;
        if (server && canRebase({ title }, { title: node.title, contentJson: null }, server)) {
          return client.documents.update(node.id, { baseVersion: server.version, title });
        }
        throw error;
      }
    },
    [client],
  );

  const rename = useCallback(
    async (node: DocumentNode, name: string) => {
      setRenamingId(null);
      const next = name.trim();
      if (next === node.title.trim() || (!next && node.kind === 'folder')) return;
      const shown = tree.apply({ type: 'rename', id: node.id, title: next });
      try {
        if (node.kind === 'folder') {
          shown.confirm(folderNode(await client.folders.update(node.id, { name: next })));
        } else {
          const document = await renameDocument(node, next);
          announceDocumentChange(document);
          shown.confirm(documentNode(document));
        }
        refresh();
      } catch (error) {
        shown.rollback();
        if (isApiError(error, 'stale_version')) {
          toast.error('This page was renamed elsewhere', {
            description: 'Reload to get the latest version, then rename it again.',
            action: { label: 'Reload', onClick: refresh },
          });
          refresh();
          return;
        }
        errorToast(error, 'Couldn’t rename');
      }
    },
    [refresh, renameDocument, tree, client],
  );

  const doMove = useCallback(
    async (node: DocumentNode, folderId: string | null, makePrivate: boolean, path?: string) => {
      const shown = tree.apply({
        type: 'move',
        id: node.id,
        parentId: folderId,
        ...(makePrivate ? { visibility: 'private' } : {}),
      });
      try {
        if (node.kind === 'folder') {
          shown.confirm(
            folderNode(await client.folders.move(node.id, { parentId: folderId, makePrivate })),
          );
        } else {
          const document = await client.documents.move(node.id, { folderId, makePrivate });
          announceDocumentChange(document);
          shown.confirm(documentNode(document));
        }
      } catch (error) {
        shown.rollback();
        throw error;
      }
      refresh();
      const target = path ?? (folderId ? pathOf(documents, folderId) : null);
      toast.success(`Moved ${titleOf(node)}`, target ? { description: `Now in ${target}` } : {});
    },
    [documents, refresh, tree, client],
  );

  const move = useCallback(
    async (node: DocumentNode, folderId: string | null, folder?: MoveTarget) => {
      if (folderId === node.parentId) return;
      if (folderId && subtreeIds(documents, node.id).has(folderId)) {
        toast.error('A folder can’t be moved into itself');
        return;
      }
      const target: MoveTarget | undefined =
        folder ?? (folderId ? documents.find((d) => d.id === folderId) : undefined);
      const denied = (): void => {
        toast.error('You can’t move this there', {
          description:
            'Only the owner can file items into a private folder, and only items they own.',
        });
      };
      const askPrivate = () =>
        setConfirm({
          title: `Make “${titleOf(node)}” private?`,
          description: `“${titleOf(target ?? { title: '', kind: 'folder' })}” is a private folder, so ${
            node.kind === 'folder' ? 'this folder and everything in it' : 'this page'
          } will only be visible to you. Workspace members lose access.`,
          action: 'Move and make private',
          run: () => doMove(node, folderId, true, target?.path),
        });
      // D-18, mirrored from @oat/core so the common cases need no failing round-trip; the server
      // decides (403 / 422 confirm_private) either way.
      if (target?.visibility === 'private') {
        if (target.ownerId !== user.id || node.ownerId !== user.id) return denied();
        if (node.visibility !== 'private') return askPrivate();
      }
      try {
        await doMove(node, folderId, false, target?.path);
      } catch (error) {
        if (isApiError(error, 'confirm_private')) return askPrivate();
        if (isApiError(error, 'forbidden')) return denied();
        errorToast(error, 'Couldn’t move');
      }
    },
    [documents, doMove, user.id],
  );

  const restore = useCallback(
    async (node: DocumentNode, { quiet = false } = {}) => {
      const shown = tree.apply({ type: 'restore', id: node.id });
      try {
        const restored = await client.documents.restore(node.id);
        announceDocumentChange(restored);
        shown.confirm(documentNode(restored));
        refresh();
        if (!quiet) toast.success(`Restored ${titleOf(node)}`);
      } catch (error) {
        shown.rollback();
        errorToast(error, 'Couldn’t restore');
      }
    },
    [refresh, tree, client],
  );

  const trashDocument = useCallback(
    async (node: DocumentNode) => {
      const shown = tree.apply({ type: 'trash', id: node.id, deletedAt: new Date().toISOString() });
      try {
        announceDocumentChange(await client.documents.delete(node.id));
        shown.confirm();
        refresh();
        toast.success(`Moved ${titleOf(node)} to the trash`, {
          action: { label: 'Undo', onClick: () => void restore(node, { quiet: true }) },
        });
      } catch (error) {
        shown.rollback();
        errorToast(error, 'Couldn’t move to the trash');
      }
    },
    [refresh, tree, restore, client],
  );

  const remove = useCallback(
    (node: DocumentNode) => {
      if (node.kind !== 'folder') {
        void trashDocument(node);
        return;
      }
      const inside = subtreeIds(documents, node.id).size - 1;
      setConfirm({
        title: `Delete “${titleOf(node)}”?`,
        description:
          inside > 0 || paginated
            ? 'The folder and its subfolders are deleted. Pages inside go to the trash, where you can restore them.'
            : 'The empty folder is deleted.',
        action: 'Delete folder',
        destructive: true,
        run: async () => {
          const shown = tree.apply({
            type: 'deleteFolder',
            id: node.id,
            deletedAt: new Date().toISOString(),
          });
          try {
            await client.folders.delete(node.id);
          } catch (error) {
            shown.rollback();
            throw error;
          }
          shown.confirm();
          refresh();
          toast.success(`Deleted ${titleOf(node)}`);
          if (pathname === `/d/${node.id}`) host.navigate({ view: 'home' });
        },
      });
    },
    [documents, trashDocument, refresh, pathname, host, tree, client, paginated],
  );

  const deleteForever = useCallback(
    async (node: DocumentNode) => {
      const shown = tree.apply({ type: 'deleteForever', id: node.id });
      try {
        await client.documents.deleteForever(node.id);
        shown.confirm();
        if (pathname === `/d/${node.id}`) host.navigate({ view: 'home' });
        refresh();
        toast.success(`Deleted ${titleOf(node)} forever`);
      } catch (error) {
        shown.rollback();
        errorToast(error, 'Couldn’t delete');
      }
    },
    [pathname, host, refresh, tree, client],
  );

  const value = useMemo<TreeActions>(
    () => ({
      newPage,
      newFolder,
      renamingId,
      startRename: setRenamingId,
      cancelRename: () => setRenamingId(null),
      rename,
      openMoveDialog: setMoving,
      move,
      remove,
      restore: (node) => restore(node),
      deleteForever,
      openTrash: () => {
        tree.requestTrash(true);
        setTrashOpen(true);
      },
      canCreate,
    }),
    [newPage, newFolder, renamingId, rename, move, remove, restore, deleteForever, canCreate, tree],
  );

  return (
    <TreeActionsContext.Provider value={value}>
      {children}
      {moving && (
        <MoveDialog
          node={moving}
          onClose={() => setMoving(null)}
          onPick={(folderId, folder) => {
            setMoving(null);
            void move(moving, folderId, folder);
          }}
        />
      )}
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent data-testid="confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant={confirm?.destructive ? 'destructive' : 'default'}
              onClick={() => {
                if (!confirm) return;
                setConfirm(null);
                confirm.run().catch((error: unknown) => errorToast(error, 'That didn’t work'));
              }}
            >
              {confirm?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <TrashDialog
        open={trashOpen}
        onOpenChange={(open) => {
          tree.requestTrash(open);
          setTrashOpen(open);
        }}
      />
    </TreeActionsContext.Provider>
  );
}

function useMoveDestinations(node: DocumentNode, enabled: boolean, query: string) {
  const { workspace, user } = useShellData();
  const { client } = useWorkspaceHost();
  const workspaceId = workspace.id;
  const excludeFolderId = node.kind === 'folder' ? node.id : undefined;
  const key = JSON.stringify([workspaceId, user.id, workspace.role, excludeFolderId, query]);
  const [read, setRead] = useState<{ key: string; folders: FolderDestination[] | null }>();
  const current = read?.key === key ? read : undefined;
  if (read && !current) setRead(undefined);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const load = () => {
      void client.folders
        .destinations(
          { workspaceId, q: query || undefined, excludeFolderId },
          { signal: controller.signal },
        )
        .then(
          (folders) => {
            if (!controller.signal.aborted) setRead({ key, folders });
          },
          () => {
            if (!controller.signal.aborted) setRead({ key, folders: null });
          },
        );
    };
    const timer = setTimeout(load, query ? 150 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [client, enabled, excludeFolderId, key, query, workspaceId]);
  return current?.folders;
}

function MoveDialog({
  node,
  onClose,
  onPick,
}: {
  node: DocumentNode;
  onClose: () => void;
  onPick: (folderId: string | null, folder?: MoveTarget) => void;
}) {
  const { documents, workspace, user } = useShellData();
  const paginated = useTreePagination() !== null;
  const [input, setInput] = useState('');
  const query = input.trim();
  const remoteFolders = useMoveDestinations(node, paginated, query);
  const localFolders = useMemo(() => {
    if (paginated) return [];
    const excluded = subtreeIds(documents, node.id);
    const pathOfId = indexTreePaths(documents);
    return documents
      .filter(
        (folder) => folder.kind === 'folder' && folder.access.edit && !excluded.has(folder.id),
      )
      .map(({ id, title: name, visibility, ownerId }) => ({
        id,
        name,
        visibility,
        ownerId,
        path: pathOfId(id),
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }, [documents, node.id, paginated]);
  const folders = paginated ? (remoteFolders ?? []) : localFolders;
  const root = areaOf(node, user.id);
  const rootLabel = root === 'private' ? 'Private (top level)' : 'Shared (top level)';
  const rootValue = `root ${workspace.name}`;
  const searching = paginated && !!query;
  const showRoot =
    node.parentId !== null &&
    (!searching ||
      (remoteFolders !== undefined &&
        `${rootValue} ${rootLabel}`.toLowerCase().includes(query.toLowerCase())));
  const rootOption = showRoot && (
    <CommandItem value={rootValue} onSelect={() => onPick(null)}>
      {root === 'private' ? <IconLock /> : <IconUsers />}
      {rootLabel}
    </CommandItem>
  );

  return (
    <CommandDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Move ${titleOf(node)}`}
      description="Pick a folder to move it into."
    >
      <Command size="sm" shouldFilter={!paginated}>
        <CommandInput
          {...(paginated ? { value: input, onValueChange: setInput, maxLength: 1000 } : {})}
          placeholder={paginated ? 'Search folders by name or path…' : 'Move to…'}
        />
        <CommandList data-testid="move-dialog">
          {!paginated && <CommandEmpty>No folders match.</CommandEmpty>}
          {paginated && remoteFolders == null && (
            <p role="status" className="p-2">
              {remoteFolders === null
                ? 'Couldn’t load folders'
                : query
                  ? 'Searching folders…'
                  : 'Loading folders…'}
            </p>
          )}
          {paginated && remoteFolders?.length === 0 && !showRoot && (
            <CommandEmpty>
              {query ? 'No folders match.' : 'Search to find more folders.'}
            </CommandEmpty>
          )}
          <CommandGroup heading={`Move “${titleOf(node)}” to`}>
            {!searching && rootOption}
            {folders.map(({ id, name, path, visibility, ownerId }) => {
              const title = titleOf({ title: name, kind: 'folder' });
              const prefix = path.slice(0, -title.length);
              return (
                <CommandItem
                  key={id}
                  value={`${path} ${id}`}
                  disabled={id === node.parentId}
                  onSelect={() =>
                    onPick(id, { title: name, kind: 'folder', visibility, ownerId, path })
                  }
                >
                  <IconFolder />
                  {paginated ? (
                    <span className="flex min-w-0 flex-1" title={path}>
                      {prefix && <span className="me-1 truncate">{prefix}</span>}
                      <span className="max-w-full shrink-0 truncate">{title}</span>
                    </span>
                  ) : (
                    <span className="min-w-0 flex-1 truncate">{path}</span>
                  )}
                  {visibility === 'private' && (
                    <IconLock className="text-gray-900" aria-label="Private" />
                  )}
                </CommandItem>
              );
            })}
            {searching && rootOption}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
