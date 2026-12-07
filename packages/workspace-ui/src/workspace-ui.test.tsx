// @vitest-environment jsdom
import { createOatClient, type OatRequest, type OatTransport } from '@oat/client';
import { SidebarProvider } from '@oat/ui/components/sidebar';
import { ThemeProvider } from '@oat/settings-ui';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { LeaveWorkspaceDialog } from './leave-workspace-dialog';
import { useState } from 'react';
import { AppSidebar } from './app-sidebar';
import { WorkspaceHost } from './host';
import { hrefOf } from './routes';
import { ShellDataProvider, useShellData } from './shell-data';
import type { LoadTrash } from './use-trash-pages';
import { registerBeforeWorkspaceLeave } from './switch-workspace';
import { TreeActionsProvider, useTreeActions } from './tree-actions';
import type { DocumentNode, ShellData } from './tree';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

beforeAll(() => {
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});

const node = {
  id: 'p',
  title: 'Private page',
  kind: 'page' as const,
  visibility: 'private' as const,
  parentId: null,
  ownerId: 'u',
  updatedAt: '2026-01-01',
  access: { edit: true, delete: true },
};
const workspace = { id: 'w', name: 'Workspace', members: 1, role: 'owner' as const };
const movedPage = {
  ...node,
  workspaceId: workspace.id,
  folderId: 'unloaded',
  version: 2,
  createdAt: node.updatedAt,
  deletedAt: null,
  contentJson: {},
};
const data: ShellData = {
  user: { id: 'u', name: 'User', email: 'user@test.com', image: null },
  workspace,
  workspaces: [workspace],
  canJoin: false,
  documents: [node, { ...node, id: 's', title: 'Shared page', visibility: 'workspace' }],
  trash: [{ ...node, id: 't', title: 'Deleted page', deletedAt: '2026-01-01' }],
};

function Actions() {
  const actions = useTreeActions();
  const { documents } = useShellData();
  const [leaveOpen, setLeaveOpen] = useState(false);
  return (
    <>
      <button onClick={() => setLeaveOpen(true)}>Test leave dialog</button>
      <LeaveWorkspaceDialog workspace={workspace} open={leaveOpen} onOpenChange={setLeaveOpen} />
      <button onClick={actions.openTrash}>Open trash</button>
      <button onClick={() => void actions.newPage()}>Create page</button>
      <button onClick={() => void actions.newFolder({})}>Create folder</button>
      <button onClick={() => void actions.move(documents[0]!, 'unloaded')}>Move first page</button>
    </>
  );
}

function setup(
  value = data,
  fail = false,
  platform: WorkspaceHost['platform'] = 'web',
  overrides: Partial<WorkspaceHost> = {},
  loadTrash?: LoadTrash,
  loadSidebarNodes?: (ids: readonly string[], signal: AbortSignal) => Promise<DocumentNode[]>,
) {
  const transport = vi.fn<OatTransport>(async (request: OatRequest) => {
    if (fail)
      return {
        status: 403,
        json: async () => ({ error: { code: 'forbidden', message: 'Not allowed' } }),
      };
    return {
      status: 200,
      json: async () =>
        request.path === '/api/chat/threads'
          ? { threads: [] }
          : request.path === '/api/folders'
            ? { ...node, id: 'new-folder', name: 'New folder' }
            : { ...node, id: 'new-page', folderId: null, version: 1 },
    };
  });
  const client = createOatClient(transport);
  const host: WorkspaceHost = {
    platform,
    appOrigin: 'https://oat.example',
    client,
    route: { view: 'home' },
    hrefOf,
    navigate: vi.fn(),
    refresh: vi.fn(),
    online: true,
    Link: ({ route, ...props }) => <a href={hrefOf(route)} {...props} />,
    ...overrides,
  };
  const create = vi.spyOn(client.documents, 'create');
  const folder = vi.spyOn(client.folders, 'create');
  const restore = vi.spyOn(client.documents, 'restore');
  const shell = (current: ShellData) => (
    <WorkspaceHost value={host}>
      <ShellDataProvider value={current} loadTrash={loadTrash} loadSidebarNodes={loadSidebarNodes}>
        <SidebarProvider>
          <TreeActionsProvider>
            <ThemeProvider>
              <AppSidebar />
            </ThemeProvider>
            <Actions />
          </TreeActionsProvider>
        </SidebarProvider>
      </ShellDataProvider>
    </WorkspaceHost>
  );
  const { rerender } = render(shell(value));
  return {
    host,
    create,
    folder,
    restore,
    user: userEvent.setup(),
    refresh: (current: ShellData) => rerender(shell(current)),
  };
}

describe('shared workspace shell', () => {
  it.each(['web', 'desktop'] as const)(
    'keeps Settings shortcuts mounted with the mobile sheet closed on %s',
    async (platform) => {
      const width = window.innerWidth;
      window.innerWidth = 600;
      try {
        const { host } = setup(data, false, platform);
        expect(screen.queryByTestId('workspace-switcher')).toBeNull();
        fireEvent.keyDown(window, { key: ',', metaKey: true });
        expect(host.navigate).toHaveBeenCalledExactlyOnceWith({ view: 'settings' });
        fireEvent.keyDown(window, { key: ',', ctrlKey: true });
        expect(host.navigate).toHaveBeenCalledTimes(2);
      } finally {
        window.innerWidth = width;
      }
    },
  );
  it('removes invisible group toggles from keyboard navigation in icon mode', async () => {
    const { user } = setup();
    const labels = ['Private', 'Shared', 'Chats'].map((name) =>
      screen.getByRole('button', { name }),
    );
    const toggle = screen.getByTestId('sidebar-header-trigger');
    await user.click(toggle);
    for (const label of labels) {
      expect(label.tabIndex).toBe(-1);
      expect(label.getAttribute('aria-hidden')).toBe('true');
      expect(label.classList.contains('group-data-[collapsible=icon]:hidden')).toBe(true);
    }
    await user.click(toggle);
    for (const label of labels) {
      expect(label.tabIndex).toBe(0);
      expect(label.getAttribute('aria-hidden')).toBeNull();
    }
  });
  it.each(['web', 'desktop'] as const)('opens Settings once per Cmd/Ctrl+, on %s', (platform) => {
    const { host } = setup(data, false, platform);
    fireEvent.keyDown(window, { key: ',', metaKey: true });
    fireEvent.keyDown(window, { key: ',', ctrlKey: true });
    expect(host.navigate).toHaveBeenCalledTimes(2);
    expect(host.navigate).toHaveBeenLastCalledWith({ view: 'settings' });
    fireEvent.keyDown(window, { key: ',' });
    fireEvent.keyDown(window, { key: ',', metaKey: true, repeat: true });
    expect(host.navigate).toHaveBeenCalledTimes(2);
  });
  it.each([
    ['Linux x86_64', 'Ctrl+K', 'Ctrl+,'],
    ['Win32', 'Ctrl+K', 'Ctrl+,'],
    ['MacIntel', '⌘K', '⌘,'],
  ])('shows the browser shortcut labels on %s', async (platform, search, settings) => {
    const platformSpy = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    try {
      const { user } = setup();
      const searchHint = screen
        .getByRole('button', { name: 'Search' })
        .parentElement?.querySelector('kbd');
      await user.click(screen.getByTestId('workspace-switcher'));
      const settingsHint = (
        await screen.findByRole('menuitem', { name: /^Settings/ })
      ).querySelector('kbd');
      expect([searchHint?.textContent, settingsHint?.textContent]).toEqual([search, settings]);
    } finally {
      platformSpy.mockRestore();
    }
  });
  it('shares aligned navigation and an account menu with reachable settings', async ({
    onTestFinished,
  }) => {
    const platformSpy = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    onTestFinished(() => {
      platformSpy.mockRestore();
    });
    setup();
    const navigation = screen.getByRole('navigation', { name: 'Workspace' });
    expect(navigation.contains(screen.getByRole('link', { name: 'Oat' }))).toBe(true);
    expect(screen.getByTestId('sidebar-header-trigger')).toBeTruthy();
    expect(screen.getByTestId('workspace-switcher').textContent).toContain('Workspace');
    expect(screen.getByRole('button', { name: 'Workspace' })).toBeTruthy();
    expect(screen.queryByTestId('theme-menu')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Templates' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
    await userEvent.click(screen.getByTestId('workspace-switcher'));
    expect(await screen.findByRole('menuitem', { name: /^Settings/ })).toBeTruthy();
    const menu = screen.getByRole('menu');
    // The name alone — the email is not repeated under it.
    expect(menu.querySelector('strong')?.textContent).toBe('User');
    expect(menu.textContent).not.toContain('user@test.com');
    expect(
      Array.from(menu.querySelectorAll('[role="menuitem"]'))
        .slice(0, 1)
        .map((item) => item.textContent),
    ).toEqual(['Settings⌘,']);
    // Tasks, Templates and Trash are reached from the ⌘K palette, not this menu.
    for (const name of ['Tasks', 'Templates', 'Trash'])
      expect(screen.queryByRole('menuitem', { name })).toBeNull();
  });

  it('shows the email when the profile has no distinct name', async () => {
    setup({ ...data, user: { ...data.user, name: data.user.email } });
    await userEvent.click(screen.getByTestId('workspace-switcher'));
    const menu = await screen.findByRole('menu');
    expect(menu.querySelector('strong')?.textContent).toBe('user@test.com');
    expect(menu.textContent?.match(/user@test.com/g)).toHaveLength(1);
  });

  it.each([1, 8, 9])(
    'only shows the workspace filter above eight memberships (%s)',
    async (count) => {
      const workspaces = [
        workspace,
        ...Array.from({ length: count - 1 }, (_, i) => ({
          ...workspace,
          id: `team-${i}`,
          name: `Team ${i}`,
        })),
      ];
      const { user } = setup({ ...data, workspaces });
      await user.click(screen.getByTestId('workspace-switcher'));
      expect(await screen.findAllByTestId('workspace-option')).toHaveLength(count);
      expect(Boolean(screen.queryByRole('searchbox', { name: 'Filter workspaces' }))).toBe(
        count > 8,
      );
      const current = screen.getByRole('menuitem', { name: 'Workspace' });
      expect(current.querySelector('.tabler-icon-check')).not.toBeNull();
    },
  );

  it('filters workspace names without filtering actions and resets the query on reopen', async () => {
    const workspaces = [
      workspace,
      ...Array.from({ length: 8 }, (_, i) => ({
        ...workspace,
        id: `team-${i}`,
        name: `Team ${i}`,
      })),
    ];
    const switchWorkspace = vi.fn().mockResolvedValue(undefined);
    const { user } = setup({ ...data, workspaces, canJoin: true }, false, 'desktop', {
      online: false,
      switchWorkspace,
    });
    const trigger = screen.getByTestId('workspace-switcher');
    await user.click(trigger);
    const input = await screen.findByRole('searchbox', { name: 'Filter workspaces' });
    await user.type(input, '  eAm  ');
    expect(document.activeElement).toBe(input);
    expect(screen.getAllByTestId('workspace-option')).toEqual(
      workspaces.slice(1).map(({ name }) => screen.getByRole('menuitem', { name })),
    );
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Team 0' }).hasAttribute('data-highlighted')).toBe(
      true,
    );
    await user.keyboard('{ArrowDown}{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: 'Team 0' }).hasAttribute('data-highlighted')).toBe(
      true,
    );
    await user.clear(input);
    await user.type(input, 'not a workspace');
    expect(screen.getByText('No matching workspaces')).toBeTruthy();
    expect(screen.queryAllByTestId('workspace-option')).toHaveLength(0);
    for (const name of [/^Settings/, 'Create workspace', 'Join a workspace']) {
      expect(screen.getByRole('menuitem', { name })).toBeTruthy();
    }
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(input);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    expect(screen.queryByTestId('create-workspace-dialog')).toBeNull();
    expect(switchWorkspace).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    await user.keyboard('{Enter}');
    const reopened = await screen.findByRole('searchbox', { name: 'Filter workspaces' });
    expect((reopened as HTMLInputElement).value).toBe('');
    await user.type(reopened, 'Team 7');
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(switchWorkspace).toHaveBeenCalledWith('team-7'));

    await user.click(trigger);
    const createFilter = await screen.findByRole('searchbox', { name: 'Filter workspaces' });
    await user.type(createFilter, 'not a workspace');
    await user.keyboard('{ArrowDown}');
    expect(
      screen.getByRole('menuitem', { name: 'Create workspace' }).hasAttribute('data-highlighted'),
    ).toBe(true);
    await user.keyboard('{Enter}');
    expect(await screen.findByTestId('create-workspace-dialog')).toBeTruthy();
  });

  it('delegates cached offline switching to the host instead of REST', async () => {
    const switchWorkspace = vi.fn().mockResolvedValue(undefined);
    const { user, host } = setup(
      { ...data, workspaces: [workspace, { ...workspace, id: 'cached', name: 'Cached' }] },
      false,
      'desktop',
      { online: false, switchWorkspace },
    );
    const remote = vi.spyOn(host.client.workspaces, 'switchActive');
    await user.click(screen.getByTestId('workspace-switcher'));
    await user.click(await screen.findByRole('menuitem', { name: /Cached/ }));
    expect(switchWorkspace).toHaveBeenCalledWith('cached');
    expect(remote).not.toHaveBeenCalled();
    expect(host.navigate).toHaveBeenCalledWith({ view: 'home' });
    expect(host.refresh).toHaveBeenCalled();
  });

  it('routes Home when switching workspaces from an open document', async () => {
    const { user, host } = setup(
      { ...data, workspaces: [workspace, { ...workspace, id: 'other', name: 'Second Workspace' }] },
      false,
      'web',
      { route: { view: 'document', id: 'p' } },
    );
    const switchActive = vi.spyOn(host.client.workspaces, 'switchActive');
    await user.click(screen.getByTestId('workspace-switcher'));
    await user.click(await screen.findByRole('menuitem', { name: /Second Workspace/ }));
    await waitFor(() => expect(switchActive).toHaveBeenCalledWith('other'));
    expect(host.navigate).toHaveBeenCalledWith({ view: 'home' });
    expect(host.refresh).toHaveBeenCalled();
  });

  it('runs draft protection before switching workspaces and aborts if blocked', async () => {
    const guard = vi.fn().mockResolvedValue(false);
    const unregister = registerBeforeWorkspaceLeave(guard);
    try {
      const { user, host } = setup(
        {
          ...data,
          workspaces: [workspace, { ...workspace, id: 'other', name: 'Second Workspace' }],
        },
        false,
        'web',
        { route: { view: 'document', id: 'p' } },
      );
      const switchActive = vi.spyOn(host.client.workspaces, 'switchActive');
      await user.click(screen.getByTestId('workspace-switcher'));
      await user.click(await screen.findByRole('menuitem', { name: /Second Workspace/ }));
      await waitFor(() => expect(guard).toHaveBeenCalledOnce());
      expect(switchActive).not.toHaveBeenCalled();
      expect(host.navigate).not.toHaveBeenCalled();
      expect(host.refresh).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it('waits for draft flush before switching workspaces and routing Home', async () => {
    const events: string[] = [];
    const unregister = registerBeforeWorkspaceLeave(async () => {
      events.push('flush');
      return true;
    });
    try {
      const switchWorkspace = vi.fn(async () => {
        events.push('switch');
      });
      const { user, host } = setup(
        {
          ...data,
          workspaces: [workspace, { ...workspace, id: 'other', name: 'Second Workspace' }],
        },
        false,
        'web',
        { route: { view: 'document', id: 'p' }, switchWorkspace },
      );
      await user.click(screen.getByTestId('workspace-switcher'));
      await user.click(await screen.findByRole('menuitem', { name: /Second Workspace/ }));
      await waitFor(() => expect(host.navigate).toHaveBeenCalledWith({ view: 'home' }));
      expect(events).toEqual(['flush', 'switch']);
      expect(host.refresh).toHaveBeenCalled();
    } finally {
      unregister();
    }
  });
  it.each([4, 0, null])('exports desktop notes through the host (count %s)', async (count) => {
    const exportNotes = vi
      .fn()
      .mockResolvedValue(count === null ? null : { count, truncated: false });
    const { user, host } = setup(
      { ...data, workspaces: [workspace, { ...workspace, id: 'other' }] },
      false,
      'desktop',
      { exportNotes },
    );
    const textExport = vi.spyOn(host.client.workspaces, 'export');
    await user.click(screen.getByRole('button', { name: 'Test leave dialog' }));
    await user.click(screen.getByTestId('export-notes'));
    expect(exportNotes).toHaveBeenCalledWith('w');
    expect(textExport).not.toHaveBeenCalled();
    if (count === null) expect(screen.queryByText(/Saved|file is empty/)).toBeNull();
    else
      expect(screen.getByRole('status').textContent).toContain(
        count === 0 ? 'file is empty' : 'Saved 4 notes to a ZIP file',
      );
  });
  it('shows native export failures without leaving the workspace', async () => {
    const { user, host } = setup(
      { ...data, workspaces: [workspace, { ...workspace, id: 'other' }] },
      false,
      'desktop',
      {
        exportNotes: vi.fn().mockRejectedValue(new Error('Couldn’t save the ZIP.')),
      },
    );
    const leave = vi.spyOn(host.client.workspaces, 'leave');
    await user.click(screen.getByRole('button', { name: 'Test leave dialog' }));
    await user.click(screen.getByTestId('export-notes'));
    expect(screen.getByTestId('export-error').textContent).toContain('Couldn’t save the ZIP.');
    expect(leave).not.toHaveBeenCalled();
  });
  it('keeps the web download confirmation while desktop uses a ZIP file', async () => {
    const { user } = setup(
      { ...data, workspaces: [workspace, { ...workspace, id: 'other' }] },
      false,
      'web',
      { exportNotes: vi.fn().mockResolvedValue({ count: 3, truncated: false }) },
    );
    await user.click(screen.getByRole('button', { name: 'Test leave dialog' }));
    await user.click(screen.getByTestId('export-notes'));
    expect(screen.getByRole('status').textContent).toBe(
      'Saved 3 notes to your downloads. Check the file before you leave.',
    );
  });
  it('blocks leaving while recording without blocking export', async () => {
    const { user } = setup(
      { ...data, workspaces: [workspace, { ...workspace, id: 'other' }] },
      false,
      'desktop',
      {
        workspaceExitBlockedReason: 'Stop recording before leaving or deleting a workspace.',
      },
    );
    await user.click(screen.getByRole('button', { name: 'Test leave dialog' }));
    expect(
      (screen.getByRole('button', { name: 'Leave workspace' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByTestId('export-notes') as HTMLButtonElement).disabled).toBe(false);
  });
  it('renders the Private and Shared trees', () => {
    setup();
    expect(screen.getByText('Private')).toBeTruthy();
    expect(screen.getByText('Shared')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Private page' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Shared page' })).toBeTruthy();
  });
  it('collapses Private and Shared independently by click and keyboard', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Private' }));
    expect(screen.queryByRole('link', { name: 'Private page' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Shared page' })).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('link', { name: 'Private page' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Shared' }));
    expect(screen.queryByRole('link', { name: 'Shared page' })).toBeNull();
  });
  it.each(['New page', 'New folder'])(
    'expands a collapsed section when creating %s',
    async (name) => {
      const { user, host } = setup();
      const label = screen.getByRole('button', { name: 'Private' });
      await user.click(label);
      expect(label.getAttribute('aria-expanded')).toBe('false');
      await user.click(screen.getByRole('button', { name: 'Add to Private' }));
      await user.click(await screen.findByRole('menuitem', { name }));
      expect(label.getAttribute('aria-expanded')).toBe('true');
      if (name === 'New folder')
        expect(await screen.findByRole('textbox', { name: 'Rename New folder' })).toBeTruthy();
      else
        await waitFor(() =>
          expect(host.navigate).toHaveBeenCalledWith({ view: 'document', id: 'new-page' }),
        );
    },
  );

  it('creates pages and folders with the host client and navigates to the page', async () => {
    const { user, create, folder, host } = setup();
    await user.click(screen.getByRole('button', { name: 'Create page' }));
    expect(create).toHaveBeenCalledWith({
      workspaceId: 'w',
      folderId: null,
      kind: 'page',
      visibility: 'private',
    });
    await waitFor(() =>
      expect(host.navigate).toHaveBeenCalledWith({ view: 'document', id: 'new-page' }),
    );
    await user.click(screen.getByRole('button', { name: 'Create folder' }));
    expect(folder).toHaveBeenCalledWith({
      workspaceId: 'w',
      parentId: null,
      name: 'New folder',
      visibility: 'private',
    });
    expect(await screen.findByRole('textbox', { name: 'Rename New folder' })).toBeTruthy();
  });

  it('keeps an unloaded new folder available for inline rename after refresh', async () => {
    const folder: DocumentNode = { ...node, id: 'new-folder', kind: 'folder', title: 'New folder' };
    const loadSidebarNodes = vi.fn(async () => [folder]);
    const { user, host, refresh } = setup(data, false, 'web', {}, undefined, loadSidebarNodes);
    vi.spyOn(host.client.folders, 'update').mockResolvedValue({
      id: 'new-folder',
      name: 'Named folder',
      workspaceId: workspace.id,
      parentId: null,
      ownerId: node.ownerId,
      visibility: 'private',
      createdAt: node.updatedAt,
      updatedAt: node.updatedAt,
      access: node.access,
    });
    await user.click(screen.getByRole('button', { name: 'Create folder' }));
    await screen.findByRole('textbox', { name: 'Rename New folder' });
    refresh({ ...data });
    const rename = screen.getByRole('textbox', { name: 'Rename New folder' });
    await user.clear(rename);
    await user.type(rename, 'Named folder{Enter}');
    loadSidebarNodes.mockResolvedValue([{ ...folder, title: 'Named folder' }]);
    refresh({ ...data });
    expect(screen.getByRole('link', { name: 'Named folder' })).toBeTruthy();
    const loaded: DocumentNode = { ...node, id: 'new-folder', kind: 'folder', title: 'From page' };
    refresh({ ...data, documents: [...data.documents, loaded] });
    expect(screen.getByRole('link', { name: 'From page' })).toBeTruthy();
    refresh({ ...data });
    expect(screen.queryByRole('link', { name: 'Named folder' })).toBeNull();
  });

  it('keeps a moved page visible until its destination page has been loaded', async () => {
    const loadSidebarNodes = vi.fn(async () => [{ ...node, parentId: 'unloaded' }]);
    const { user, host, refresh } = setup(data, false, 'web', {}, undefined, loadSidebarNodes);
    vi.spyOn(host.client.documents, 'move').mockResolvedValue(movedPage);
    await user.click(screen.getByRole('button', { name: 'Move first page' }));
    await waitFor(() => expect(host.refresh).toHaveBeenCalledOnce());
    refresh({ ...data, documents: data.documents.slice(1) });
    expect(screen.getByRole('link', { name: node.title })).toBeTruthy();
    refresh({
      ...data,
      documents: [{ ...node, parentId: 'unloaded' }, ...data.documents.slice(1)],
    });
    refresh({ ...data, documents: data.documents.slice(1) });
    expect(screen.queryByRole('link', { name: node.title })).toBeNull();
  });

  it('uses refreshed sidebar visibility instead of a retained private row', async () => {
    const loadSidebarNodes = vi.fn(async () => [{ ...node, parentId: 'unloaded' }]);
    const { user, host, refresh } = setup(data, false, 'web', {}, undefined, loadSidebarNodes);
    vi.spyOn(host.client.documents, 'move').mockResolvedValue(movedPage);
    await user.click(screen.getByRole('button', { name: 'Move first page' }));
    await waitFor(() => expect(host.refresh).toHaveBeenCalledOnce());
    refresh({ ...data, documents: data.documents.slice(1) });
    const privateTree = within(screen.getByTestId('tree-section-private'));
    const sharedTree = within(screen.getByTestId('tree-section-shared'));
    expect(privateTree.getByRole('link', { name: node.title })).toBeTruthy();
    refresh({
      ...data,
      documents: [{ ...node, visibility: 'workspace' }, ...data.documents.slice(1)],
    });
    expect(privateTree.queryByRole('link', { name: node.title })).toBeNull();
    expect(sharedTree.getByRole('link', { name: node.title })).toBeTruthy();
  });

  it('drops a retained page trashed by deletion of an ancestor outside its loaded branch', async () => {
    const ancestor: DocumentNode = { ...node, id: 'ancestor', kind: 'folder', title: 'Ancestor' };
    const loadSidebarNodes = vi.fn(async () => [{ ...node, parentId: 'unloaded' }]);
    const { user, host, refresh } = setup(
      { ...data, documents: [...data.documents, ancestor] },
      false,
      'web',
      {},
      undefined,
      loadSidebarNodes,
    );
    vi.spyOn(host.client.documents, 'move').mockResolvedValue(movedPage);
    await user.click(screen.getByRole('button', { name: 'Move first page' }));
    await waitFor(() => expect(host.refresh).toHaveBeenCalledOnce());
    refresh({ ...data, documents: [...data.documents.slice(1), ancestor] });
    expect(screen.getByRole('link', { name: node.title })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Unloaded' })).toBeNull();
    loadSidebarNodes.mockResolvedValue([]);
    refresh({ ...data, documents: data.documents.slice(1) });
    await waitFor(() => expect(screen.queryByRole('link', { name: node.title })).toBeNull());
    expect(loadSidebarNodes).toHaveBeenLastCalledWith([node.id], expect.any(AbortSignal));
  });

  it('does not create a page if the user cancels leaving the current draft', async () => {
    const confirmNavigation = vi.fn().mockResolvedValue(false);
    const { user, create, host } = setup(data, false, 'web', { confirmNavigation });
    await user.click(screen.getByRole('button', { name: 'Create page' }));
    expect(create).not.toHaveBeenCalled();
    expect(host.navigate).not.toHaveBeenCalled();
    expect(confirmNavigation).toHaveBeenCalledOnce();
  });
  it('restores trash with client.documents.restore', async () => {
    const { user, restore, host } = setup();
    await user.click(screen.getByRole('button', { name: 'Open trash' }));
    await user.click(await screen.findByRole('button', { name: 'Restore Deleted page' }));
    expect(restore).toHaveBeenCalledWith('t');
    await waitFor(() => expect(host.refresh).toHaveBeenCalled());
    expect(screen.queryByTestId('trash-item')).toBeNull();
  });
  it('refreshes recent chats after trashing and restoring their note', async () => {
    let deletedAt: string | null = null;
    const client = createOatClient(async ({ method, path }) => {
      if (method === 'DELETE' && path === '/api/documents/p') deletedAt = '2026-01-02';
      if (path === '/api/documents/p/restore') deletedAt = null;
      return {
        status: 200,
        json: async () =>
          path === '/api/chat/threads'
            ? {
                threads: deletedAt ? [] : [{ id: 'chat', title: 'About this note' }],
                nextCursor: null,
              }
            : { ...movedPage, folderId: null, deletedAt },
      };
    });
    const threads = vi.spyOn(client.chat, 'threads');
    const { user } = setup({ ...data, trash: [] }, false, 'web', { client });
    const chat = () => screen.queryByRole('link', { name: 'About this note' });
    await screen.findByRole('link', { name: 'About this note' });
    expect(threads).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'More actions for Private page' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to trash' }));
    await waitFor(() => expect(chat()).toBeNull());
    expect(threads).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole('button', { name: 'Open trash' }));
    await user.click(await screen.findByRole('button', { name: 'Restore Private page' }));
    await user.keyboard('{Escape}');
    await screen.findByRole('link', { name: 'About this note' });
    expect(threads).toHaveBeenCalledTimes(3);
  });
  it('shows an empty trash', async () => {
    const { user } = setup({ ...data, documents: [], trash: [] });
    await user.click(screen.getByRole('button', { name: 'Open trash' }));
    expect(await screen.findByText('The trash is empty')).toBeTruthy();
  });
  it('reads lazy trash only after the dialog opens and still removes a restored row', async () => {
    const loadTrash = vi.fn(async () => ({ nodes: [...data.trash], nextCursor: null }));
    const { user, restore } = setup({ ...data, trash: [] }, false, 'web', {}, loadTrash);
    expect(loadTrash).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Open trash' }));
    expect(await screen.findByText('Deleted page')).toBeTruthy();
    expect(loadTrash).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Restore Deleted page' }));
    expect(restore).toHaveBeenCalledWith('t');
    await waitFor(() => expect(screen.queryByTestId('trash-item')).toBeNull());
  });
  it('retries a failed first Trash page without reopening the dialog', async () => {
    type TrashPage = Awaited<ReturnType<LoadTrash>>;
    let recover!: (page: TrashPage) => void;
    const recovered = new Promise<TrashPage>((resolve) => {
      recover = resolve;
    });
    const loadTrash = vi
      .fn<LoadTrash>()
      .mockRejectedValueOnce(new Error('try again'))
      .mockReturnValueOnce(recovered);
    const { user } = setup({ ...data, trash: [] }, false, 'web', {}, loadTrash);
    await user.click(screen.getByRole('button', { name: 'Open trash' }));
    const dialog = within(screen.getByRole('dialog'));
    expect((await dialog.findByRole('alert')).textContent).toContain('Couldn’t load trash');
    await user.click(dialog.getByRole('button', { name: 'Retry' }));
    const pending = dialog.getByRole('button', { name: 'Retrying…' });
    expect(document.activeElement).toBe(pending);
    await user.keyboard('{Enter}');
    expect(loadTrash).toHaveBeenCalledTimes(2);
    recover({ nodes: [...data.trash], nextCursor: null });
    expect(await dialog.findByRole('link', { name: 'Deleted page' })).toBeTruthy();
    expect(loadTrash.mock.calls.map(([cursor]) => cursor)).toEqual([null, null]);
    expect(loadTrash.mock.calls[0]?.[1]).toBe(loadTrash.mock.calls[1]?.[1]);
  });
  it('keeps loaded rows on failure, retries the cursor and preserves pages across a restore refresh', async () => {
    const older = { ...data.trash[0]!, id: 'older', title: 'Older deleted page' };
    const loadTrash = vi
      .fn<LoadTrash>()
      .mockResolvedValueOnce({ nodes: [...data.trash], nextCursor: 'cursor-2' })
      .mockRejectedValueOnce(new Error('try again'))
      .mockResolvedValueOnce({ nodes: [older], nextCursor: null });
    const value = { ...data, trash: [] };
    const { user, restore, host, refresh } = setup(value, false, 'web', {}, loadTrash);
    await user.click(screen.getByRole('button', { name: 'Open trash' }));
    await user.click(await screen.findByRole('button', { name: 'Load more' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Couldn’t load more');
    expect(screen.getByText('Deleted page')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Older deleted page')).toBeTruthy();
    expect(loadTrash.mock.calls.map(([cursor]) => cursor)).toEqual([null, 'cursor-2', 'cursor-2']);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Restore Deleted page' }));
    expect(restore).toHaveBeenCalledWith('t');
    await waitFor(() => expect(host.refresh).toHaveBeenCalledOnce());
    refresh({ ...value });
    expect(screen.queryByText('Deleted page')).toBeNull();
    expect(screen.getByText('Older deleted page')).toBeTruthy();
    expect(loadTrash).toHaveBeenCalledTimes(3);
  });
  it('only displays paged rows, not out-of-page Trash metadata used by the desktop shell', async () => {
    const known = { ...data.trash[0]!, id: 'known', title: 'Known older note' };
    const loadTrash = vi
      .fn<LoadTrash>()
      .mockResolvedValueOnce({ nodes: [...data.trash], nextCursor: 'next' })
      .mockResolvedValueOnce({ nodes: [known], nextCursor: null });
    const { user } = setup({ ...data, trash: [known] }, false, 'desktop', {}, loadTrash);
    await user.click(screen.getByRole('button', { name: 'Open trash' }));
    const more = await screen.findByRole('button', { name: 'Load more' });
    expect(screen.queryByText(known.title)).toBeNull();
    await user.click(more);
    expect(await screen.findByText(known.title)).toBeTruthy();
    expect(screen.getAllByTestId('trash-item')).toHaveLength(2);
  });
  it('rolls back a failed creation and reports the error', async () => {
    const { user, host } = setup(data, true);
    await user.click(screen.getByRole('button', { name: 'Create folder' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Couldn’t create the folder', {
        description: 'Not allowed',
      }),
    );
    expect(screen.queryByText('New folder')).toBeNull();
    expect(host.refresh).not.toHaveBeenCalled();
  });
});
