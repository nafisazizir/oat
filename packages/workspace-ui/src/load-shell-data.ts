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
  const root = { workspaceId: workspace.id, parentId: null, offset: 0 };
  const [privatePage, sharedPage, homePage] = await Promise.all([
    client.sidebar.page({ ...root, area: 'private' }, { signal }),
    client.sidebar.page({ ...root, area: 'shared' }, { signal }),
    client.documents.homePage({ workspaceId: workspace.id, offset: 0 }, { signal }),
  ]);
  return {
    user,
    workspace,
    workspaces,
    documents: [...privatePage.nodes, ...sharedPage.nodes],
    trash: [],
    sidebarOffsets: { private: privatePage.nextOffset, shared: sharedPage.nextOffset },
    homePage,
  };
}
