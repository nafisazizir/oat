// @vitest-environment jsdom
import { createOatClient, type OatTransport } from '@oat/client';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { WorkspaceHost } from './host';
import { hrefOf } from './routes';
import { switchWorkspace } from './switch-workspace';
import { useAutosave, type SaveDocument } from './use-autosave';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

afterEach(() => {
  vi.clearAllMocks();
});

const emptyDoc = { type: 'doc', content: [{ type: 'paragraph' }] };
const initial = {
  id: 'doc-1',
  workspaceId: 'w-1',
  folderId: null,
  title: 'Initial',
  contentJson: emptyDoc,
  kind: 'page',
  visibility: 'private',
  ownerId: 'u-1',
  version: 1,
  deletedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  access: { edit: true, delete: true },
  shares: [],
} satisfies Parameters<typeof useAutosave>[0]['initial'];

function DraftHarness({ save }: { save: SaveDocument }) {
  const autosave = useAutosave({
    accountId: initial.ownerId,
    id: 'doc-1',
    version: 1,
    initial,
    enabled: true,
    save,
  });
  return (
    <button type="button" onClick={() => autosave.queue({ title: 'Edited title' })}>
      Edit draft
    </button>
  );
}

function makeHost(overrides: Partial<WorkspaceHost> = {}): WorkspaceHost {
  const transport = vi.fn<OatTransport>(async () => ({
    status: 200,
    json: async () => ({ ok: true }),
  }));
  return {
    platform: 'web',
    appOrigin: 'https://oat.example',
    client: createOatClient(transport),
    route: { view: 'document', id: 'doc-1' },
    hrefOf,
    navigate: vi.fn(),
    refresh: vi.fn(),
    online: true,
    Link: ({ route, ...props }) => <a href={hrefOf(route)} {...props} />,
    ...overrides,
  };
}

describe('switchWorkspace draft protection', () => {
  it('flushes pending autosave edits before switching workspace and routing Home', async () => {
    const order: string[] = [];
    const save = vi.fn<SaveDocument>(async (_id, input) => {
      order.push('save');
      return {
        id: 'doc-1',
        workspaceId: 'w-1',
        folderId: null,
        title: input.title ?? 'Initial',
        contentJson: emptyDoc,
        kind: 'page',
        visibility: 'private',
        ownerId: 'u-1',
        version: 2,
        deletedAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:01.000Z',
        access: { edit: true, delete: true, share: true, manage: true },
        shares: [],
      };
    });
    const host = makeHost({
      switchWorkspace: vi.fn(async () => {
        order.push('switch');
      }),
    });
    render(
      <WorkspaceHost value={host}>
        <DraftHarness save={save} />
      </WorkspaceHost>,
    );

    act(() => {
      screen.getByRole('button', { name: 'Edit draft' }).click();
    });

    const switched = await act(() => switchWorkspace(host, 'w-2'));
    expect(switched).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    expect(order).toEqual(['save', 'switch']);
    expect(host.navigate).toHaveBeenCalledWith({ view: 'home' });
    expect(host.refresh).toHaveBeenCalledOnce();
  });

  it('aborts workspace switch when pending edits fail to save', async () => {
    const save = vi.fn<SaveDocument>(async () => {
      throw new Error('Network unavailable');
    });
    const host = makeHost();
    const switchActive = vi.spyOn(host.client.workspaces, 'switchActive');
    render(
      <WorkspaceHost value={host}>
        <DraftHarness save={save} />
      </WorkspaceHost>,
    );

    act(() => {
      screen.getByRole('button', { name: 'Edit draft' }).click();
    });

    const switched = await act(() => switchWorkspace(host, 'w-2'));
    expect(switched).toBe(false);
    expect(save).toHaveBeenCalledOnce();
    expect(switchActive).not.toHaveBeenCalled();
    expect(host.navigate).not.toHaveBeenCalled();
    expect(host.refresh).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      'Your latest edits aren’t saved yet. Save or reload before switching workspaces.',
    );
  });

  it('asks before changing workspaces on the web when autosave fails', async () => {
    const save = vi.fn<SaveDocument>().mockRejectedValue(new Error('Network unavailable'));
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    const host = makeHost({
      registerNavigationGuard: () => () => {},
      confirmNavigation: vi.fn(async () => true),
      switchWorkspace: vi.fn(async () => {}),
    });
    const showWorkspace = vi.fn();
    try {
      render(
        <WorkspaceHost value={host}>
          <DraftHarness save={save} />
        </WorkspaceHost>,
      );
      act(() => screen.getByRole('button', { name: 'Edit draft' }).click());
      const attempt = () => switchWorkspace(host, 'w-2', { onBeforeSwitch: showWorkspace });
      expect(await act(attempt)).toBe(false);
      expect(showWorkspace).not.toHaveBeenCalled();
      expect(host.switchWorkspace).not.toHaveBeenCalled();
      expect(host.navigate).not.toHaveBeenCalled();

      expect(await act(attempt)).toBe(true);
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(showWorkspace).toHaveBeenCalledOnce();
      expect(host.switchWorkspace).toHaveBeenCalledWith('w-2');
      expect(host.navigate).toHaveBeenCalledWith({ view: 'home' }, { confirmed: true });
    } finally {
      confirm.mockRestore();
    }
  });
});
