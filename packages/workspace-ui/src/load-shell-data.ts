import type { OatClient } from '@oat/client';
import type { HomePage } from '@oat/services/dto/api-types';
import type { Area, ShellData, ShellUser } from './tree';

export type PagedShellData = Omit<ShellData, 'canJoin'> & {
  sidebarOffsets: Record<Area, number | null>;
  homePage: HomePage;
};

export async function loadShellData(
  client: OatClient,
  user: ShellUser,
  workspaceId?: string,
  signal?: AbortSignal,
): Promise<PagedShellData> {
  const list = await client.workspaces.list({ signal });
  const workspaces = list.workspaces.map((w) => ({ ...w, members: w.memberCount }));
  const workspace =
    workspaces.find((w) => w.id === workspaceId) ??
    workspaces.find((w) => w.id === list.activeWorkspaceId) ??
    workspaces[0];
  if (!workspace) throw new Error('signed-in user has no workspace');
  const initial = await client.sidebar.initial(workspace.id, { signal });
  const documents = [...initial.private.nodes, ...initial.shared.nodes];
  const byId = new Map(documents.map((node) => [node.id, node]));
  return {
    user,
    workspace,
    workspaces,
    documents,
    trash: [],
    sidebarOffsets: { private: initial.private.nextOffset, shared: initial.shared.nextOffset },
    homePage: {
      ...initial.home,
      documents: initial.home.documents.flatMap((entry) => {
        const note = typeof entry === 'string' ? byId.get(entry) : entry;
        if (!note || note.kind === 'folder') return [];
        const { id, title, kind, updatedAt } = note;
        return [{ id, title, kind, updatedAt }];
      }),
    },
  };
}
