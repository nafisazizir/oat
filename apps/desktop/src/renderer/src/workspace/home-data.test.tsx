// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as WorkspaceUi from '@oat/workspace-ui';
import type { DesktopUser, MeetingNoteSummary } from '@oat/core/bridge';
import { HomeView } from '../meetings/home-view';
import { DesktopHomeData } from './home-data';
import { useDesktopShellData } from './use-desktop-shell-data';
const model = vi.hoisted(() => ({
  load: vi.fn(),
  call: vi.fn(),
  trashByIds: vi.fn(),
  homePage: vi.fn(),
  sidebarPage: vi.fn(),
  joinable: vi.fn(),
  subscribe: vi.fn(() => () => {}),
  online: true,
}));
vi.mock('@oat/workspace-ui', async (original) => ({
  ...(await original<typeof WorkspaceUi>()),
  loadShellData: model.load,
  useWorkspaceHost: () => ({ navigate: vi.fn() }),
}));
vi.mock('../bridge', () => ({
  call: model.call,
  bridge: () => ({ subscribe: model.subscribe }),
}));
vi.mock('../lib/api', () => ({
  api: {
    documents: { trashByIds: model.trashByIds, homePage: model.homePage },
    workspaces: { joinable: model.joinable },
    sidebar: { page: model.sidebarPage },
  },
}));
vi.mock('./api-status', () => ({ useApiOnline: () => model.online }));
const user: DesktopUser = { id: 'u', name: 'Ada', email: 'ada@test.dev' };
const workspace = { id: 'w', name: 'Team', role: 'member' as const, members: 1 };
const snapshot = { activeId: 'w', targetId: 'w', workspaces: [{ ...workspace, canCreate: true }] };
const pending: MeetingNoteSummary = {
  documentId: 'pending',
  title: 'Pending',
  meetingId: 'm',
  workspaceId: 'w',
  ownerId: 'u',
  visibility: 'private',
  startedAt: null,
  endedAt: null,
  createdAt: '2026-11-21T10:00:00Z',
  pending: true,
};
const page = {
  id: 'page',
  title: 'Server page',
  kind: 'page',
  updatedAt: pending.createdAt,
  parentId: null,
  folderId: null,
  visibility: 'private',
  ownerId: 'u',
  access: { edit: true, delete: true },
};
const server = {
  user: { ...user, image: null },
  workspace,
  workspaces: [workspace],
  documents: [page],
  homePage: { documents: [page], nextOffset: null },
  sidebarOffsets: { private: null, shared: null },
  trash: [],
  canJoin: false,
};
beforeEach(() => {
  model.load.mockReset();
  model.joinable.mockReset().mockResolvedValue({ invites: [], workspaces: [] });
  model.trashByIds.mockReset().mockResolvedValue([]);
  mockMeetingNotes([]);
  model.homePage.mockReset();
  model.sidebarPage.mockReset().mockResolvedValue({ nodes: [], nextOffset: null });
  model.online = true;
});
afterEach(cleanup);

function mockMeetingNotes(notes: MeetingNoteSummary[]) {
  model.call
    .mockReset()
    .mockImplementation(async (channel: string, request?: { workspaceId: string }) =>
      channel === 'meetings:list'
        ? {
            notes: notes
              .filter((note) => !request || note.workspaceId === request.workspaceId)
              .slice(0, 500),
          }
        : { appOrigin: '' },
    );
}

it('shows all cached and pending meetings for offline Home despite 501 newer meetings elsewhere', async () => {
  model.online = false;
  model.load.mockRejectedValue(new Error('Offline'));
  const activeNotes = Array.from({ length: 12 }, (_, i) => ({
    ...pending,
    documentId: `a-${i}`,
    title: `Active meeting ${i + 1}`,
    pending: i === 0,
  }));
  const stored = [
    ...Array.from({ length: 501 }, (_, i) => ({
      ...pending,
      documentId: `b-${i}`,
      workspaceId: 'other',
      createdAt: '2026-11-22T10:00:00Z',
    })),
    ...activeNotes,
  ];
  mockMeetingNotes(stored);
  function OfflineHome() {
    const { home } = useDesktopShellData(user, snapshot, null, 0);
    return (
      <DesktopHomeData.Provider value={home}>
        <HomeView
          calendar={null}
          recordingMeetingId={null}
          otherWorkspace={() => null}
          onOpen={vi.fn()}
        />
      </DesktopHomeData.Provider>
    );
  }
  render(<OfflineHome />);
  await waitFor(() => expect(screen.getAllByTestId('home-note-row')).toHaveLength(12));
  expect(model.call).toHaveBeenCalledWith('meetings:list', { workspaceId: 'w' });
  for (const { title } of activeNotes) expect(screen.getByText(title)).toBeTruthy();
  expect(
    within(screen.getByRole('button', { name: /^Active meeting 1\s*Pending sync/ })).getByText(
      'Pending sync',
    ),
  ).toBeTruthy();
});

it('checks join choices on every successful sync, but reloads sidebar data only when the pull advances', async () => {
  model.load.mockResolvedValue(server);
  const { result, rerender } = renderHook(
    ({ lastSyncedAt, pullRevision }) =>
      useDesktopShellData(user, snapshot, lastSyncedAt, pullRevision, 'selected'),
    { initialProps: { lastSyncedAt: 1, pullRevision: 1 } },
  );
  await waitFor(() => expect(result.current.data.documents[0]?.title).toBe('Server page'));
  expect(result.current.data.canJoin).toBe(false);
  expect(model.trashByIds).toHaveBeenCalledTimes(1);
  model.joinable.mockResolvedValueOnce({ invites: [{}], workspaces: [] });
  rerender({ lastSyncedAt: 2, pullRevision: 1 });
  await waitFor(() => expect(result.current.data.canJoin).toBe(true));
  expect(model.load).toHaveBeenCalledTimes(1);
  expect(model.joinable).toHaveBeenCalledTimes(2);
  expect(model.trashByIds).toHaveBeenCalledTimes(1);

  model.load.mockResolvedValueOnce({
    ...server,
    documents: [{ ...server.documents[0], title: 'Remote edit' }],
  });
  rerender({ lastSyncedAt: 3, pullRevision: 2 });
  await waitFor(() => expect(result.current.data.documents[0]?.title).toBe('Remote edit'));
  expect(model.load).toHaveBeenCalledTimes(2);
  expect(model.joinable).toHaveBeenCalledTimes(3);
});

it('retries a failed sidebar load on the next successful idle sync', async () => {
  model.load.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(server);
  const { result, rerender } = renderHook(
    (lastSyncedAt) => useDesktopShellData(user, snapshot, lastSyncedAt, 0),
    { initialProps: 1 },
  );
  await waitFor(() => expect(result.current.home.error).toContain('Couldn’t load notes'));
  rerender(2);
  await waitFor(() => expect(result.current.home.error).toBeNull());
  expect(result.current.data.documents[0]?.title).toBe('Server page');
  expect(model.load).toHaveBeenCalledTimes(2);
  expect(model.joinable).toHaveBeenCalledTimes(2);
});

it('uses the unmerged server list and pending rows for Home, retaining cached notes on failure', async () => {
  let resolve!: (value: unknown) => void;
  model.load.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const notes = [
    pending,
    { ...pending, documentId: 'cached', pending: false },
    { ...pending, documentId: 'foreign', workspaceId: 'other' },
  ];
  mockMeetingNotes(notes);
  const { result } = renderHook(() => useDesktopShellData(user, snapshot, null, 0));
  expect(result.current.home.loading).toBe(true);
  await waitFor(() =>
    expect(result.current.home.documents.map((doc) => doc.id)).toEqual(['pending']),
  );
  await act(async () => {
    resolve(server);
  });
  expect(result.current.home.documents.map((doc) => doc.id).sort()).toEqual(['page', 'pending']);
  expect(result.current.data.documents.some((doc) => doc.id === 'cached')).toBe(true);
  model.load.mockRejectedValueOnce(new Error('Offline'));
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.home.error).toContain('Couldn’t load notes'));
  expect(result.current.home.documents.map((doc) => doc.id).sort()).toEqual([
    'cached',
    'page',
    'pending',
  ]);
});
it('scopes pending meetings to the server active workspace even before SQLite membership catches up', async () => {
  model.load.mockResolvedValue({
    ...server,
    workspace: { ...workspace, id: 'other' },
    workspaces: [{ ...workspace, id: 'other' }],
  });
  const notes = [pending, { ...pending, workspaceId: 'other', documentId: 'other-pending' }];
  mockMeetingNotes(notes);
  const { result } = renderHook(() => useDesktopShellData(user, snapshot, null, 0));
  await waitFor(() => expect(result.current.home.loading).toBe(false));
  await waitFor(() =>
    expect(result.current.home.documents.map((doc) => doc.id).sort()).toEqual([
      'other-pending',
      'page',
    ]),
  );
});
it('reconciles only local documents absent from the live list and keeps matched Trash offline', async () => {
  model.load.mockResolvedValue(server);
  const cached = { ...pending, documentId: 'cached-trash' };
  const notes = [pending, cached, { ...pending, documentId: 'page' }];
  mockMeetingNotes(notes);
  model.trashByIds.mockResolvedValue([
    {
      id: cached.documentId,
      title: cached.title,
      kind: 'meeting',
      deletedAt: pending.createdAt,
    },
  ]);
  const { result, rerender } = renderHook(() =>
    useDesktopShellData(user, snapshot, null, 0, 'selected'),
  );
  await waitFor(() =>
    expect(result.current.data.trash.map(({ id }) => id)).toEqual(['cached-trash']),
  );
  expect(model.trashByIds).toHaveBeenCalledWith('w', ['cached-trash', 'pending', 'selected'], {
    signal: expect.any(AbortSignal),
  });
  expect(result.current.data.documents.map(({ id }) => id)).toEqual(['page', 'pending']);
  model.online = false;
  rerender();
  expect(result.current.home.documents.map(({ id }) => id)).not.toContain('cached-trash');
});

it('recognizes the previously opened trashed meeting when navigating back offline', async () => {
  model.load.mockResolvedValue(server);
  // Trashed meetings are omitted from meetings:list even when their native detail is cached.
  model.trashByIds.mockImplementation(async (_workspace, ids: string[]) =>
    ids.map((id) => ({
      id,
      title: id,
      kind: 'meeting',
      deletedAt: pending.createdAt,
    })),
  );
  const { result, rerender } = renderHook(
    ({ selected }) => useDesktopShellData(user, snapshot, null, 0, selected),
    { initialProps: { selected: 'first-meeting' } },
  );
  await waitFor(() =>
    expect(result.current.data.trash).toContainEqual(
      expect.objectContaining({ id: 'first-meeting', kind: 'meeting' }),
    ),
  );
  rerender({ selected: 'second-meeting' });
  await waitFor(() =>
    expect(result.current.data.trash).toContainEqual(
      expect.objectContaining({ id: 'second-meeting', kind: 'meeting' }),
    ),
  );
  model.online = false;
  rerender({ selected: 'first-meeting' });
  expect(result.current.data.trash).toContainEqual(
    expect.objectContaining({ id: 'first-meeting', kind: 'meeting' }),
  );
});

it('bounds Home, retries a failed continuation, and loads sidebar pages independently', async () => {
  const documents = Array.from({ length: 25 }, (_, i) => ({
    ...page,
    id: `note-${i}`,
    updatedAt: new Date(Date.parse(pending.createdAt) - i * 60_000).toISOString(),
  }));
  model.load.mockResolvedValue({
    ...server,
    homePage: { documents: documents.slice(0, 24), nextOffset: 24 },
    sidebarOffsets: { private: 24, shared: null },
  });
  model.homePage.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({
    documents: [documents[24]],
    nextOffset: null,
  });
  mockMeetingNotes([pending]);
  const { result } = renderHook(() => useDesktopShellData(user, snapshot, null, 0));
  await waitFor(() => expect(result.current.home.documents).toHaveLength(24));
  expect(result.current.home.hasMore).toBe(true);
  expect(model.homePage).not.toHaveBeenCalled();
  await act(async () => result.current.pagination?.loadMore('private', null));
  expect(model.sidebarPage).toHaveBeenCalledWith(
    { area: 'private', parentId: null, offset: 24, workspaceId: 'w' },
    { signal: expect.any(AbortSignal) },
  );
  expect(model.homePage).not.toHaveBeenCalled();
  await act(async () => result.current.home.loadMore());
  expect(result.current.home.moreError).toBe(true);
  expect(result.current.home.documents).toHaveLength(24);
  await act(async () => result.current.home.loadMore());
  expect(model.homePage).toHaveBeenLastCalledWith(
    { workspaceId: 'w', offset: 24 },
    { signal: expect.any(AbortSignal) },
  );
  expect(result.current.home.documents.map(({ id }) => id)).toEqual([
    documents[0]!.id,
    pending.documentId,
    ...documents.slice(1).map(({ id }) => id),
  ]);
  expect(result.current.home.hasMore).toBe(false);
});

it('shows older saved notes on demand without an API call when offline', async () => {
  model.online = false;
  model.load.mockRejectedValue(new Error('offline'));
  const notes = Array.from({ length: 25 }, (_, i) => ({
    ...pending,
    documentId: `cached-${i}`,
    pending: false,
  }));
  mockMeetingNotes(notes);
  const { result } = renderHook(() => useDesktopShellData(user, snapshot, null, 0));
  await waitFor(() => expect(result.current.home.documents).toHaveLength(24));
  await waitFor(() => expect(result.current.home.error).toContain('Couldn’t load notes'));
  expect(result.current.home.documents).toHaveLength(24);
  act(() => {
    void result.current.home.loadMore();
  });
  expect(result.current.home.documents).toHaveLength(25);
  expect(result.current.home.hasMore).toBe(false);
  expect(model.homePage).not.toHaveBeenCalled();
});
