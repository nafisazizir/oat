// @vitest-environment jsdom
import { OatApiError } from '@oat/client';
import type * as WorkspaceUi from '@oat/workspace-ui';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DesktopRoutesView } from './desktop-routes-view';

const model = vi.hoisted(() => ({
  get: vi.fn(),
  folderTree: vi.fn(),
  folderChildren: vi.fn(),
  list: vi.fn(),
  refresh: vi.fn(),
  navigate: vi.fn(),
  call: vi.fn(),
  online: true,
  documents: [] as WorkspaceUi.DocumentNode[],
}));
vi.mock('../bridge', () => ({ call: model.call }));
vi.mock('../lib/api', () => ({
  api: {
    documents: { get: model.get },
    folders: { tree: model.folderTree, children: model.folderChildren },
  },
  apiTransport: vi.fn(),
}));
vi.mock('@oat/workspace-ui', async (original) => ({
  ...(await original<typeof WorkspaceUi>()),
  useWorkspaceHost: () => ({
    online: model.online,
    client: { workspaces: { list: model.list } },
    refresh: model.refresh,
    navigate: model.navigate,
  }),
  useShellData: () => ({
    user: { id: 'u', name: 'Desktop', email: 'desktop@company.test', image: null },
    documents: model.documents,
    trash: [],
    workspace: { id: 'w', name: 'Workspace', members: 1, role: 'owner' },
    workspaces: [{ id: 'w', name: 'Workspace', members: 1, role: 'owner' }],
    canJoin: false,
  }),
  JoinWorkspace: ({
    email,
    onHome,
  }: {
    email: string;
    onHome(joined?: boolean): Promise<void>;
  }) => (
    <>
      <button onClick={() => void onHome(true)}>Join as {email}</button>
      <button onClick={() => void onHome()}>Back</button>
    </>
  ),
  InviteResponse: ({
    token,
    onHome,
    onSwitchAccount,
  }: {
    token: string;
    onHome(joined?: boolean): Promise<void>;
    onSwitchAccount(): Promise<void>;
  }) => (
    <>
      <button onClick={() => void onHome(true)}>Accept {token}</button>
      <button onClick={() => void onHome()}>Decline</button>
      <button onClick={() => void onSwitchAccount()}>Switch account</button>
    </>
  ),
}));
vi.mock('@oat/workspace-ui/paged-folder-view', () => ({
  PagedFolderView: ({
    folder,
    initial,
  }: {
    folder: { id: string; name: string; visibility: string; access: { edit: boolean } };
    initial: { nodes: WorkspaceUi.DocumentNode[] };
  }) => {
    const children = initial.nodes;
    return (
      <section data-testid="shell-folder-view" data-edit={String(folder.access.edit)}>
        <h1>{folder.name}</h1>
        {children.length === 0 ? (
          <p>This folder is empty</p>
        ) : (
          <ul>
            {children.map((child) => (
              <li key={child.id}>{child.title}</li>
            ))}
          </ul>
        )}
      </section>
    );
  },
}));
vi.mock('./page-assistant', () => ({
  AssistantPageEditor: () => (
    <div className="oat-editor">
      <p data-id="first">First block</p>
      <p data-id="second">Second block</p>
    </div>
  ),
}));
beforeEach(() => {
  model.folderChildren.mockReset().mockImplementation(async (id: string) => {
    const node = model.documents.find((doc) => doc.id === id && doc.kind === 'folder');
    if (!node) throw new Error('Folder not found');
    return {
      folder: { ...node, name: node.title, workspaceId: 'w' },
      nodes: model.documents.filter((doc) => doc.parentId === id),
      nextCursor: null,
    };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  model.get.mockReset();
  model.folderTree.mockReset();
  model.online = true;
  model.documents = [];
});

it('consumes document query.block after loading and refocuses on same-page citation changes', async () => {
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const scroll = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = scroll;
  model.get.mockResolvedValue({ id: 'page', kind: 'page', workspaceId: 'w' });
  const { rerender } = render(
    <DesktopRoutesView
      route={{ view: 'document', id: 'page', query: { block: 'first' } }}
      notes={[]}
      meeting={null}
    />,
  );
  const first = await screen.findByText('First block');
  await waitFor(() => expect(first.hasAttribute('data-block-highlight')).toBe(true));
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'center', behavior: 'smooth' });
  rerender(
    <DesktopRoutesView
      route={{ view: 'document', id: 'page', query: { block: 'second' } }}
      notes={[]}
      meeting={null}
    />,
  );
  expect(first.hasAttribute('data-block-highlight')).toBe(false);
  expect(screen.getByText('Second block').hasAttribute('data-block-highlight')).toBe(true);
  expect(scroll).toHaveBeenCalledTimes(2);
  expect(model.get).toHaveBeenCalledExactlyOnceWith('page');
});

it('retries a 503 page load in place', async () => {
  model.get
    .mockReset()
    .mockRejectedValueOnce(
      new OatApiError(503, 'unavailable', 'The server is temporarily unavailable.'),
    );
  let resolveDetail!: (detail: { id: string; kind: string; workspaceId: string }) => void;
  model.get.mockImplementationOnce(() => new Promise((resolve) => (resolveDetail = resolve)));
  render(<DesktopRoutesView route={{ view: 'document', id: 'page' }} notes={[]} meeting={null} />);
  await screen.findByRole('heading', { name: 'Page unavailable' });
  expect(model.get).toHaveBeenCalledExactlyOnceWith('page');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  await act(() => resolveDetail({ id: 'page', kind: 'page', workspaceId: 'w' }));
  await screen.findByText('First block');
  expect(model.get.mock.calls).toEqual([['page'], ['page']]);
});

it('keeps the offline retry on shell recovery before reloading the detail', async () => {
  model.get
    .mockReset()
    .mockRejectedValueOnce(new OatApiError(0, 'unavailable', 'Couldn’t reach Oat.'))
    .mockResolvedValueOnce({ id: 'page', kind: 'page', workspaceId: 'w' });
  model.refresh.mockClear();
  const view = () => (
    <DesktopRoutesView route={{ view: 'document', id: 'page' }} notes={[]} meeting={null} />
  );
  const { rerender } = render(view());
  model.online = false;
  rerender(view());
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(model.refresh).toHaveBeenCalledOnce();
  expect(model.get).toHaveBeenCalledExactlyOnceWith('page');
  model.online = true;
  rerender(view());
  await screen.findByText('First block');
  expect(model.get.mock.calls).toEqual([['page'], ['page']]);
});

it.each([403, 404])('does not offer a retry for page load status %i', async (status) => {
  model.get
    .mockReset()
    .mockRejectedValueOnce(new OatApiError(status, 'not_found', 'Page not found.'));
  render(<DesktopRoutesView route={{ view: 'document', id: 'page' }} notes={[]} meeting={null} />);
  await screen.findByRole('heading', { name: 'Page unavailable' });
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it('syncs joined workspace membership and selects it locally before navigating home', async () => {
  model.list.mockResolvedValue({ activeWorkspaceId: 'joined' });
  model.call.mockResolvedValue({});
  render(<DesktopRoutesView route={{ view: 'join' }} notes={[]} meeting={null} />);
  fireEvent.click(screen.getByRole('button', { name: 'Join as desktop@company.test' }));
  await waitFor(() => expect(model.navigate).toHaveBeenCalledWith({ view: 'home' }));
  expect(model.call.mock.calls).toEqual([
    ['sync:now'],
    ['workspaces:set-active', { workspaceId: 'joined' }],
  ]);
  expect(model.refresh).toHaveBeenCalledOnce();
});

it('returns from join without switching the local workspace when going Back', async () => {
  model.call.mockClear();
  model.list.mockClear();
  render(<DesktopRoutesView route={{ view: 'join' }} notes={[]} meeting={null} />);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(model.navigate).toHaveBeenCalledWith({ view: 'home' }));
  expect(model.call).not.toHaveBeenCalled();
  expect(model.list).not.toHaveBeenCalled();
});

it('completes native invitations by syncing selection then clearing the pending handoff', async () => {
  model.call.mockClear().mockResolvedValue({});
  model.navigate.mockClear();
  model.list.mockResolvedValue({ activeWorkspaceId: 'invited' });
  const token = 'a'.repeat(32);
  render(<DesktopRoutesView route={{ view: 'invite', token }} notes={[]} meeting={null} />);
  fireEvent.click(screen.getByRole('button', { name: 'Accept ' + token }));
  await waitFor(() => expect(model.navigate).toHaveBeenCalledWith({ view: 'home' }));
  expect(model.call.mock.calls).toEqual([
    ['sync:now'],
    ['workspaces:set-active', { workspaceId: 'invited' }],
    ['navigation:clear'],
  ]);
});

it('retains invitations during account switching and clears them on decline without changing selection', async () => {
  model.call.mockClear().mockResolvedValue({});
  model.navigate.mockClear();
  render(
    <DesktopRoutesView
      route={{ view: 'invite', token: 'a'.repeat(32) }}
      notes={[]}
      meeting={null}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Switch account' }));
  expect(model.call.mock.calls).toEqual([['auth:sign-out']]);
  fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
  await waitFor(() => expect(model.navigate).toHaveBeenCalledWith({ view: 'home' }));
  expect(model.call.mock.calls).toEqual([['auth:sign-out'], ['navigation:clear']]);
});

it('loads a bounded page across repeated folder opens without refetching the tree', async () => {
  model.documents = [
    {
      id: 'folder-empty',
      title: 'Clinic resources',
      kind: 'folder',
      visibility: 'workspace',
      parentId: null,
      ownerId: 'u',
      updatedAt: '2026-12-07T00:00:00.000Z',
      access: { edit: true, delete: true },
    },
    {
      id: 'folder-full',
      title: 'Team notes',
      kind: 'folder',
      visibility: 'private',
      parentId: null,
      ownerId: 'u',
      updatedAt: '2026-12-07T00:00:00.000Z',
      access: { edit: true, delete: true },
    },
    {
      id: 'page-1',
      title: 'Sprint plan',
      kind: 'page',
      visibility: 'private',
      parentId: 'folder-full',
      ownerId: 'u',
      updatedAt: '2026-12-07T00:00:00.000Z',
      access: { edit: true, delete: true },
    },
  ];
  const { container, rerender } = render(
    <DesktopRoutesView
      route={{ view: 'document', id: 'folder-empty' }}
      notes={[]}
      meeting={<div data-testid="home-view" />}
    />,
  );
  expect(await screen.findByRole('heading', { name: 'Clinic resources' })).toBeTruthy();
  expect(screen.getByText('This folder is empty')).toBeTruthy();

  rerender(
    <DesktopRoutesView
      route={{ view: 'home' }}
      notes={[]}
      meeting={<div data-testid="home-view" />}
    />,
  );
  rerender(
    <DesktopRoutesView
      route={{ view: 'document', id: 'folder-empty' }}
      notes={[]}
      meeting={<div data-testid="home-view" />}
    />,
  );
  expect(await screen.findByRole('heading', { name: 'Clinic resources' })).toBeTruthy();
  const firstScrollContainer = container.querySelector('[data-selectable]');
  expect(firstScrollContainer).toBeTruthy();

  rerender(
    <DesktopRoutesView
      route={{ view: 'document', id: 'folder-full' }}
      notes={[]}
      meeting={<div data-testid="home-view" />}
    />,
  );
  expect(await screen.findByRole('heading', { name: 'Team notes' })).toBeTruthy();
  expect(screen.getByText('Sprint plan')).toBeTruthy();
  expect(container.querySelector('[data-selectable]')).not.toBe(firstScrollContainer);
  expect(model.folderTree).not.toHaveBeenCalled();
  expect(model.folderChildren.mock.calls).toEqual([
    ['folder-empty'],
    ['folder-empty'],
    ['folder-full'],
  ]);
  expect(model.get).not.toHaveBeenCalled();
});

it('reflects shell folder renames, permission changes, offline state, and deletion', async () => {
  model.documents = [
    {
      id: 'folder-1',
      title: 'Clinic resources',
      kind: 'folder',
      visibility: 'workspace',
      parentId: null,
      ownerId: 'u',
      updatedAt: '2026-12-07T00:00:00.000Z',
      access: { edit: true, delete: true },
    },
  ];
  const { rerender } = render(
    <DesktopRoutesView route={{ view: 'document', id: 'folder-1' }} notes={[]} meeting={null} />,
  );
  expect((await screen.findByTestId('shell-folder-view')).getAttribute('data-edit')).toBe('true');

  model.documents = [
    {
      ...model.documents[0]!,
      title: 'Clinic archive',
      access: { edit: false, delete: false },
    },
  ];
  rerender(
    <DesktopRoutesView route={{ view: 'document', id: 'folder-1' }} notes={[]} meeting={null} />,
  );
  expect(screen.getByRole('heading', { name: 'Clinic archive' })).toBeTruthy();
  expect(screen.getByTestId('shell-folder-view').getAttribute('data-edit')).toBe('false');

  model.online = false;
  rerender(
    <DesktopRoutesView route={{ view: 'document', id: 'folder-1' }} notes={[]} meeting={null} />,
  );
  expect(screen.getByRole('heading', { name: 'You’re offline' })).toBeTruthy();

  model.online = true;
  model.documents = [];
  model.get.mockRejectedValue(new Error('Folder not found'));
  rerender(
    <DesktopRoutesView route={{ view: 'document', id: 'folder-1' }} notes={[]} meeting={null} />,
  );
  expect(await screen.findByRole('heading', { name: 'Page unavailable' })).toBeTruthy();
  expect(model.folderTree).not.toHaveBeenCalled();
});
