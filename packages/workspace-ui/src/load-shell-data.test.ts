import { createOatClient, type OatRequest, type OatTransport } from '@oat/client';
import { describe, expect, it, vi } from 'vitest';
import { loadShellData } from './load-shell-data';

const user = { id: 'u', name: 'User', email: 'user@test.com', image: null };
const workspace = {
  id: 'w',
  name: 'Work',
  slug: 'work',
  icon: '🌱',
  role: 'owner',
  memberCount: 2,
  joinedAt: '2026-01-01',
};

function fake(workspaces = [workspace], fail = false) {
  const transport = vi.fn<OatTransport>(async (request: OatRequest) => {
    if (fail) throw new Error('offline');
    const body =
      request.path === '/api/workspaces'
        ? { workspaces, activeWorkspaceId: 'w' }
        : {
            private: {
              nodes: [
                { id: 'f', title: 'Folder', kind: 'folder', parentId: null },
                { id: 'doc', title: 'Page', kind: 'page', parentId: null },
              ],
              nextOffset: null,
            },
            shared: { nodes: [], nextOffset: null },
            home: {
              documents: ['doc', { id: 'new', title: 'New page', kind: 'page' }],
              nextOffset: 24,
            },
          };
    return { status: 200, json: async () => body };
  });
  return { client: createOatClient(transport), transport };
}

describe('loadShellData', () => {
  it('honors a cached desktop choice without overwriting the server default', async () => {
    const { client, transport } = fake([workspace, { ...workspace, id: 'cached' }]);
    expect((await loadShellData(client, user, 'cached')).workspace.id).toBe('cached');
    expect(transport.mock.calls.map(([request]) => request.query)).toContainEqual({
      workspaceId: 'cached',
      shell: true,
    });
    expect((await loadShellData(client, user, 'removed')).workspace.id).toBe('w');
  });
  it('loads the active workspace and live tree without fetching Trash or join choices', async () => {
    const { client, transport } = fake();
    const data = await loadShellData(client, user);
    expect(data.workspace).toMatchObject({ id: 'w', members: 2, icon: '🌱' });
    expect(data.documents).toMatchObject([
      { id: 'f', kind: 'folder' },
      { id: 'doc', parentId: null },
    ]);
    expect(data.homePage).toMatchObject({
      documents: [
        { id: 'doc', title: 'Page' },
        { id: 'new', title: 'New page' },
      ],
      nextOffset: 24,
    });
    expect(data.sidebarOffsets).toEqual({ private: null, shared: null });
    expect(transport.mock.calls.map(([request]) => request.path)).toEqual([
      '/api/workspaces',
      '/api/sidebar',
    ]);
    expect(data.trash).toEqual([]);
    expect(transport.mock.calls.map(([request]) => request.path)).not.toContain(
      '/api/workspaces/joinable',
    );
    expect(transport.mock.calls.map(([request]) => request.query)).not.toContainEqual({
      workspaceId: 'w',
      trash: true,
    });
  });
  it('rejects an empty membership list', async () => {
    await expect(loadShellData(fake([]).client, user)).rejects.toThrow(
      'signed-in user has no workspace',
    );
  });
  it('propagates API failures', async () => {
    await expect(loadShellData(fake([workspace], true).client, user)).rejects.toThrow(
      'Couldn’t reach Oat',
    );
  });
});
