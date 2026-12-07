// @vitest-environment jsdom
import { createOatClient, OatApiError, type OatRequest, type OatTransport } from '@oat/client';
import type { DocumentDetail, DocumentSharing, FolderSummary } from '@oat/services/dto/api-types';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { announceDocumentChange } from './document-events';
import { FolderView, ShellFolderView } from './folder-view';
import { WorkspaceHost } from './host';
import { PageEditor, PageEditorSurface, usePageEditor } from './page-editor';
import { hrefOf } from './routes';
import { ShareDialog } from './share-dialog';
import { ShellDataProvider } from './shell-data';
import { TreeActionsProvider } from './tree-actions';
import { documentNode, folderNode, type ShellData } from './tree';
import type { SaveDocument } from './use-autosave';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() } }));

const content = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      attrs: { id: 'block-1' },
      content: [{ type: 'text', text: 'Original body' }],
    },
  ],
};
const doc: DocumentDetail = {
  id: 'doc',
  workspaceId: 'w',
  folderId: 'f',
  ownerId: 'u',
  kind: 'page',
  title: 'Page title',
  visibility: 'private',
  version: 1,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  deletedAt: null,
  access: { edit: true, delete: true },
  contentJson: content,
};
const remote: DocumentDetail = {
  ...doc,
  title: 'Remote title',
  version: 2,
  contentJson: {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        attrs: { id: 'remote-block' },
        content: [{ type: 'text', text: 'Remote body' }],
      },
    ],
  },
};
const stale = (document?: DocumentDetail) =>
  new OatApiError(409, 'stale_version', 'Changed elsewhere', { document });
const folder: FolderSummary = {
  id: 'f',
  workspaceId: 'w',
  name: 'Projects',
  parentId: null,
  ownerId: 'u',
  visibility: 'workspace',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  access: { edit: true, delete: true },
};
const sharing: DocumentSharing = {
  documentId: 'doc',
  kind: 'page',
  visibility: 'private',
  sharePath: null,
  shareTranscript: false,
  canShare: true,
  inPrivateFolder: false,
  owner: { id: 'u', name: 'User' },
  workspace: { id: 'w', name: 'Work', memberCount: 2 },
};
const workspace = { id: 'w', name: 'Work', role: 'owner' as const, members: 2 };
const shell: ShellData = {
  user: { id: 'u', name: 'User', email: 'u@test.com', image: null },
  workspace,
  workspaces: [workspace],
  documents: [folderNode(folder), documentNode(doc)],
  trash: [],
  canJoin: false,
};

function fake(
  mode:
    | 'success'
    | 'conflict'
    | 'rebase'
    | 'error'
    | 'unavailable'
    | 'share-error'
    | 'share-update-error' = 'success',
) {
  let current = doc;
  let access = sharing;
  let updates = 0;
  const transport = vi.fn<OatTransport>(async (request: OatRequest) => {
    let body: unknown = current;
    if (request.path.endsWith('/share')) {
      if (mode === 'share-error' || (mode === 'share-update-error' && request.method === 'PATCH'))
        return {
          status: 403,
          json: async () => ({ error: { code: 'forbidden', message: 'Sharing denied' } }),
        };
      if (request.method === 'PATCH') {
        access = { ...access, ...(request.body as object) };
        if (access.visibility === 'link') access.sharePath = '/share/token';
      }
      body = access;
    } else if (request.method === 'PATCH') {
      updates++;
      if (mode === 'unavailable')
        return {
          status: 503,
          json: async () => ({ error: { code: 'unavailable', message: 'Unavailable' } }),
        };
      if (mode === 'error')
        return {
          status: 403,
          json: async () => ({ error: { code: 'forbidden', message: 'Save denied' } }),
        };
      if ((mode === 'conflict' || mode === 'rebase') && updates === 1) {
        current = mode === 'conflict' ? remote : { ...doc, version: 2 };
        return {
          status: 409,
          json: async () => ({
            error: { code: 'stale_version', message: 'Changed elsewhere' },
            document: current,
          }),
        };
      }
      const patch = request.body as { title?: string; contentJson?: DocumentDetail['contentJson'] };
      current = { ...current, ...patch, version: current.version + 1 };
      body = current;
    }
    return { status: 200, json: async () => body };
  });
  const client = createOatClient(transport);
  const host: WorkspaceHost = {
    platform: 'desktop',
    appOrigin: 'https://oat.example',
    client,
    route: { view: 'document', id: doc.id },
    hrefOf,
    online: true,
    navigate: vi.fn(),
    refresh: vi.fn(),
    Link: ({ route, ...props }) => <a href={hrefOf(route)} {...props} />,
  };
  const update = vi.spyOn(client.documents, 'update');
  const updateSharing = vi.spyOn(client.documents, 'updateSharing');
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <WorkspaceHost value={host}>
        <ShellDataProvider value={shell}>
          <TreeActionsProvider>{children}</TreeActionsProvider>
        </ShellDataProvider>
      </WorkspaceHost>
    );
  }
  return { host, update, updateSharing, Wrapper };
}

function Capture({ onChange }: { onChange: (state: ReturnType<typeof usePageEditor>) => void }) {
  const state = usePageEditor();
  useEffect(() => onChange(state), [onChange, state]);
  return null;
}

describe('ShareDialog', () => {
  it('copies a share URL using the configured web origin, not the renderer origin', async () => {
    const { Wrapper, host } = fake();
    host.appOrigin = 'https://web.oat.example/';
    const user = userEvent.setup();
    render(<ShareDialog documentId={doc.id} />, { wrapper: Wrapper });
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(await screen.findByRole('radio', { name: /Anyone with the link/ }));
    await user.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(navigator.clipboard.writeText).toBeDefined();
    expect(await navigator.clipboard.readText()).toBe('https://web.oat.example/share/token');
  });
  it('copies the confirmed reset link while a later sharing update is pending', async () => {
    const { Wrapper, host, updateSharing } = fake();
    const linkSharing = {
      ...sharing,
      kind: 'meeting',
      visibility: 'link',
      sharePath: '/share/old-token',
    } as const;
    vi.spyOn(host.client.documents, 'sharing').mockResolvedValue(linkSharing);
    let finishReset!: (settings: DocumentSharing) => void;
    let finishTranscript!: (settings: DocumentSharing) => void;
    updateSharing
      .mockReturnValueOnce(new Promise((resolve) => (finishReset = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (finishTranscript = resolve)));
    const user = userEvent.setup();
    render(<ShareDialog documentId={doc.id} />, { wrapper: Wrapper });
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(await screen.findByRole('button', { name: 'Reset link' }));
    const toggle = screen.getByRole('switch', { name: /Show transcript to link viewers/ });
    await user.click(toggle);

    const rotated = { ...linkSharing, sharePath: '/share/new-token' };
    await act(async () => finishReset(rotated));
    expect(updateSharing).toHaveBeenLastCalledWith(doc.id, { shareTranscript: true });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await navigator.clipboard.readText()).toBe('https://oat.example/share/new-token');
    await act(async () => finishTranscript({ ...rotated, shareTranscript: true }));
  });
  it('changes visibility through the host client', async () => {
    const { Wrapper, updateSharing, host } = fake();
    render(<ShareDialog documentId={doc.id} />, { wrapper: Wrapper });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(await screen.findByRole('radio', { name: /Workspace Everyone/ }));
    await waitFor(() =>
      expect(updateSharing).toHaveBeenCalledWith('doc', { visibility: 'workspace' }),
    );
    expect(await screen.findByText('Everyone in Work can open this.')).toBeTruthy();
    expect(host.refresh).toHaveBeenCalled();
  });
  it('reports a sharing load error', async () => {
    const { Wrapper } = fake('share-error');
    render(<ShareDialog documentId={doc.id} />, { wrapper: Wrapper });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Sharing denied');
  });
  it('cannot copy a cached link while reopening, and copies the refreshed link afterward', async () => {
    const { Wrapper, host } = fake();
    const oldLink: DocumentSharing = { ...sharing, visibility: 'link', sharePath: '/share/old' };
    let finish!: (settings: DocumentSharing) => void;
    const pending = new Promise<DocumentSharing>((resolve) => (finish = resolve));
    const loadSharing = vi
      .spyOn(host.client.documents, 'sharing')
      .mockResolvedValueOnce(oldLink)
      .mockReturnValueOnce(pending);
    const user = userEvent.setup();
    render(<ShareDialog documentId={doc.id} />, { wrapper: Wrapper });

    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await navigator.clipboard.readText()).toBe('https://oat.example/share/old');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Share' }));

    expect(loadSharing).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
    expect(screen.queryByTestId('share-link')).toBeNull();
    expect(screen.getByRole('status', { name: 'Loading sharing settings' })).toBeTruthy();

    await act(async () => finish({ ...oldLink, sharePath: '/share/new' }));
    const copy = await screen.findByRole('button', { name: 'Copy link' });
    expect(copy.textContent).toBe('Copy');
    await user.click(copy);
    expect(await navigator.clipboard.readText()).toBe('https://oat.example/share/new');
  });
  it('offers retry without exposing the cached link when a reopen fails', async () => {
    const { Wrapper, host } = fake();
    const oldLink: DocumentSharing = { ...sharing, visibility: 'link', sharePath: '/share/old' };
    vi.spyOn(host.client.documents, 'sharing')
      .mockResolvedValueOnce(oldLink)
      .mockRejectedValueOnce(new OatApiError(503, 'unavailable', 'Sharing is down'))
      .mockResolvedValueOnce({ ...oldLink, sharePath: '/share/new' });
    const user = userEvent.setup();
    render(<ShareDialog documentId={doc.id} />, { wrapper: Wrapper });

    await user.click(screen.getByRole('button', { name: 'Share' }));
    await screen.findByRole('button', { name: 'Copy link' });
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Share' }));

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Sharing is down');
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
    expect(screen.queryByTestId('share-link')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await user.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await navigator.clipboard.readText()).toBe('https://oat.example/share/new');
  });
  it('retries a failed sharing load without closing the dialog', async () => {
    const { Wrapper, host, updateSharing } = fake();
    const loadSharing = vi.spyOn(host.client.documents, 'sharing');
    let finish!: (settings: DocumentSharing) => void;
    const pending = new Promise<DocumentSharing>((resolve) => (finish = resolve));
    loadSharing
      .mockRejectedValueOnce(new OatApiError(503, 'unavailable', 'Couldn’t load sharing settings.'))
      .mockReturnValueOnce(pending);
    const user = userEvent.setup();
    render(<ShareDialog documentId={doc.id} />, { wrapper: Wrapper });

    await user.click(screen.getByRole('button', { name: 'Share' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Share' }));
    expect(await dialog.findByRole('alert')).toHaveProperty(
      'textContent',
      'Couldn’t load sharing settings.',
    );
    expect(dialog.getByTestId('share-summary').textContent).toBe('Choose who can open this.');
    await user.click(dialog.getByRole('button', { name: 'Retry' }));
    const retrying = dialog.getByRole('button', { name: 'Retrying…' });
    expect(retrying.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(retrying);
    await user.keyboard('{Enter}');
    expect(loadSharing.mock.calls).toEqual([[doc.id], [doc.id]]);

    await act(async () => finish(sharing));
    expect(dialog.queryByRole('alert')).toBeNull();
    expect(dialog.getByTestId('share-summary').textContent).toBe('Only you can open this.');
    expect(
      dialog.getByRole('radio', { name: /Private Only you/ }).getAttribute('aria-checked'),
    ).toBe('true');
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Done' }));
    expect(updateSharing).not.toHaveBeenCalled();
  });
  it('rolls back a failed visibility change', async () => {
    const { Wrapper, host } = fake('share-update-error');
    render(<ShareDialog documentId={doc.id} />, { wrapper: Wrapper });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(await screen.findByRole('radio', { name: /Workspace Everyone/ }));
    await waitFor(() =>
      expect(
        screen.getByRole('radio', { name: /Private Only you/ }).getAttribute('aria-checked'),
      ).toBe('true'),
    );
    expect(toast.error).toHaveBeenCalledWith('Sharing denied');
    expect(host.refresh).not.toHaveBeenCalled();
  });
  it('shows the last confirmed access after two overlapping changes both fail', async () => {
    const { Wrapper, updateSharing } = fake();
    const rejects: ((error: Error) => void)[] = [];
    const pending = () => new Promise<never>((_, reject) => rejects.push(reject));
    updateSharing.mockImplementationOnce(pending).mockImplementationOnce(pending);
    render(<ShareDialog documentId={doc.id} />, { wrapper: Wrapper });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(await screen.findByRole('radio', { name: /Workspace Everyone/ }));
    await user.click(screen.getByRole('radio', { name: /Anyone with the link/ }));
    expect(updateSharing).toHaveBeenCalledTimes(1);

    const unavailable = new OatApiError(503, 'unavailable', 'Sharing is unavailable');
    await act(async () => rejects[0]!(unavailable));
    await waitFor(() => expect(updateSharing).toHaveBeenCalledTimes(2));
    await act(async () => rejects[1]!(unavailable));

    await waitFor(() =>
      expect(
        screen.getByRole('radio', { name: /Private Only you/ }).getAttribute('aria-checked'),
      ).toBe('true'),
    );
    expect(screen.getByTestId('share-summary').textContent).toBe('Only you can open this.');
  });
});

describe('PageEditor', () => {
  beforeEach(() => window.localStorage.clear());

  it('autosaves title and real editor body changes with the current baseVersion', async () => {
    const { Wrapper, update, host } = fake();
    let state: ReturnType<typeof usePageEditor> | undefined;
    render(
      <PageEditor document={doc} workspace={workspace}>
        <PageEditorSurface />
        <Capture
          onChange={(next) => {
            state = next;
          }}
        />
      </PageEditor>,
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(state?.editorRef.current).toBeTruthy());
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'New title' },
    });
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('doc', { baseVersion: 1, title: 'New title' }),
    );
    await waitFor(() => expect(screen.getByTestId('save-status').dataset.state).toBe('saved'));
    act(() => {
      state!.editorRef.current!.commands.insertContent('Edited body ');
    });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]).toMatchObject([
      'doc',
      { baseVersion: 2, contentJson: { type: 'doc' } },
    ]);
    expect(JSON.stringify(update.mock.calls[1]![1].contentJson)).toContain('Edited body');
    expect(host.refresh).toHaveBeenCalledTimes(1);
  });
  it('shows the saved title without changing the active title or selection while editing', async () => {
    const { Wrapper, update } = fake();
    const typed = 'Pilot kickoff\t    Action items';
    const normalized = 'Pilot kickoff Action items';
    const saved = { ...doc, title: normalized, version: 2 };
    let editor!: ReturnType<typeof usePageEditor>;
    update
      .mockResolvedValueOnce(saved)
      .mockRejectedValueOnce(stale({ ...saved, version: 3 }))
      .mockResolvedValueOnce({ ...saved, version: 4, contentJson: remote.contentJson });
    render(
      <PageEditor document={doc} workspace={workspace}>
        <PageEditorSurface />
        <Capture
          onChange={(next) => {
            editor = next;
          }}
        />
      </PageEditor>,
      { wrapper: Wrapper },
    );
    const title = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Title' });
    act(() => title.focus());
    fireEvent.change(title, { target: { value: typed } });
    title.setSelectionRange(7, 12);
    await waitFor(() => expect(screen.getByTestId('save-status').dataset.state).toBe('saved'));
    expect(update).toHaveBeenCalledExactlyOnceWith('doc', { baseVersion: 1, title: typed });
    expect(title.value).toBe(typed);
    expect([title.selectionStart, title.selectionEnd]).toEqual([7, 12]);

    act(() => editor.autosave.queue({ contentJson: remote.contentJson }));
    await waitFor(() => expect(screen.getByTestId('save-status').dataset.state).toBe('saved'));
    expect(update).toHaveBeenLastCalledWith('doc', {
      baseVersion: 3,
      contentJson: remote.contentJson,
    });
    expect(title.value).toBe(typed);
    expect([title.selectionStart, title.selectionEnd]).toEqual([7, 12]);

    act(() => title.blur());
    expect(title.value).toBe(normalized);
  });

  it('does not apply an acknowledgement over a newer queued title edit', async () => {
    const { Wrapper, update } = fake();
    const typed = 'Pilot kickoff\t    Action items';
    const normalized = 'Pilot kickoff Action items';
    let acknowledge!: (saved: DocumentDetail) => void;
    let acknowledgeNext!: (saved: DocumentDetail) => void;
    update
      .mockImplementationOnce(() => new Promise((resolve) => (acknowledge = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (acknowledgeNext = resolve)));
    render(<PageEditor document={doc} workspace={workspace} />, { wrapper: Wrapper });
    const title = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Title' });
    fireEvent.change(title, { target: { value: typed } });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));

    // Returning to the same text still queues a newer edit.
    fireEvent.change(title, { target: { value: typed + '!' } });
    fireEvent.change(title, { target: { value: typed } });
    await act(async () => acknowledge({ ...doc, title: normalized, version: 2 }));
    expect(update).toHaveBeenLastCalledWith('doc', { baseVersion: 2, title: typed });
    expect(title.value).toBe(typed);

    await act(async () => acknowledgeNext({ ...doc, title: normalized, version: 3 }));
    expect(title.value).toBe(normalized);
  });

  it('checkpoints the latest edits at a bounded interval while typing', async () => {
    const { Wrapper, update } = fake('unavailable');
    const { unmount } = render(<PageEditor document={doc} workspace={workspace} />, {
      wrapper: Wrapper,
    });
    const title = screen.getByRole('textbox', { name: 'Title' });
    const write = vi.spyOn(Storage.prototype, 'setItem');
    vi.useFakeTimers();
    try {
      fireEvent.change(title, { target: { value: 'Fi' } });
      await act(() => vi.advanceTimersByTimeAsync(200));
      fireEvent.change(title, { target: { value: 'First' } });
      expect(write).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(50));
      expect(write).toHaveBeenCalledOnce();
      expect(JSON.parse(write.mock.calls[0]![1]).patch).toEqual({ title: 'First' });
      expect(update).not.toHaveBeenCalled();

      fireEvent.change(title, { target: { value: 'First and second' } });
      await act(() => vi.advanceTimersByTimeAsync(650));
      expect(write).toHaveBeenCalledTimes(2);
      expect(JSON.parse(write.mock.calls[1]![1]).patch).toEqual({ title: 'First and second' });
      expect(update).toHaveBeenCalledExactlyOnceWith('doc', {
        baseVersion: 1,
        title: 'First and second',
      });
    } finally {
      unmount();
      vi.useRealTimers();
      write.mockRestore();
    }
  });
  it.each(['pagehide', 'visibilitychange', 'unmount'])(
    'recovers the latest edits after %s while a save is in flight',
    async (boundary) => {
      const failed = fake('unavailable');
      let rejectSave!: (error: unknown) => void;
      failed.update.mockImplementationOnce(
        () => new Promise((_resolve, reject) => (rejectSave = reject)),
      );
      let state: ReturnType<typeof usePageEditor> | undefined;
      const mounted = render(
        <PageEditor document={doc} workspace={workspace}>
          <PageEditorSurface />
          <Capture
            onChange={(next) => {
              state = next;
            }}
          />
        </PageEditor>,
        { wrapper: failed.Wrapper },
      );
      await waitFor(() => expect(state?.editorRef.current).toBeTruthy());
      const title = screen.getByRole('textbox', { name: 'Title' });
      fireEvent.change(title, { target: { value: 'First edit' } });
      act(() => state!.autosave.retry());
      expect(failed.update).toHaveBeenCalledOnce();

      fireEvent.change(title, { target: { value: 'First edit plus another' } });
      act(() => {
        state!.editorRef.current!.commands.insertContent('First body edit');
        state!.editorRef.current!.commands.insertContent(' plus another');
      });
      const stored = () => JSON.parse(window.localStorage.getItem(window.localStorage.key(0)!)!);
      expect(stored().patch).toEqual({ title: 'First edit' });

      if (boundary === 'unmount') mounted.unmount();
      else if (boundary === 'visibilitychange') {
        const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        try {
          fireEvent(document, new Event(boundary));
        } finally {
          hidden.mockRestore();
        }
      } else fireEvent(window, new Event(boundary));
      const { patch } = stored();
      expect(patch.title).toBe('First edit plus another');
      expect(JSON.stringify(patch.contentJson)).toContain('First body edit plus another');
      await act(async () => rejectSave(new OatApiError(503, 'unavailable', 'Couldn’t save')));
      mounted.unmount();

      const reopened = fake();
      render(<PageEditor document={remote} workspace={workspace} />, { wrapper: reopened.Wrapper });
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', patch.title);
      expect(await screen.findByRole('textbox', { name: 'Note' })).toHaveProperty(
        'textContent',
        expect.stringContaining('First body edit plus another'),
      );
      expect(screen.getByRole('button', { name: 'Compare versions' })).toBeTruthy();
      expect(reopened.update).not.toHaveBeenCalled();
    },
  );
  it('rebases a non-overlapping stale-version save', async () => {
    const { Wrapper, update } = fake('rebase');
    render(<PageEditor document={doc} workspace={workspace} />, { wrapper: Wrapper });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Local title' },
    });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]).toEqual(['doc', { baseVersion: 2, title: 'Local title' }]);
    expect(screen.getByTestId('save-status').dataset.state).toBe('saved');
  });
  it('checks edits queued during a request before rebasing the merged patch', async () => {
    const { Wrapper, update } = fake();
    let rejectRequest!: (reason: unknown) => void;
    const request = new Promise<DocumentDetail>((_resolve, reject) => {
      rejectRequest = reject;
    });
    update.mockReturnValueOnce(request);
    render(<PageEditor document={doc} workspace={workspace} />, { wrapper: Wrapper });
    const title = screen.getByRole('textbox', { name: 'Title' });
    const note = await screen.findByRole('textbox', { name: 'Note' });
    fireEvent.change(title, { target: { value: 'Local title' } });
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('doc', { baseVersion: 1, title: 'Local title' }),
    );
    await userEvent.setup().type(note, 'Queued body ');
    rejectRequest(stale({ ...remote, title: doc.title }));
    expect(await screen.findByText('Not saved · Changed elsewhere')).toBeTruthy();
    expect(update).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Compare versions' }));
    expect(within(screen.getByTestId('compare-local')).getByText(/Queued body/)).toBeTruthy();
    expect(within(screen.getByTestId('compare-remote')).getByText('Remote body')).toBeTruthy();
  });

  it('keeps a queued title in conflict review after a sidebar rename and reopen', async () => {
    const { Wrapper, update } = fake();
    let rejectSave!: (error: unknown) => void;
    update.mockImplementationOnce(() => new Promise((_resolve, reject) => (rejectSave = reject)));
    const page = <PageEditor document={doc} workspace={workspace} />;
    const { unmount } = render(page, { wrapper: Wrapper });
    const title = screen.getByRole('textbox', { name: 'Title' });
    fireEvent.change(title, { target: { value: 'First edit' } });
    await waitFor(() =>
      expect(update).toHaveBeenCalledExactlyOnceWith('doc', {
        baseVersion: 1,
        title: 'First edit',
      }),
    );

    const renamed = { ...doc, version: 2, title: 'Sidebar title' };
    act(() => {
      fireEvent.change(title, { target: { value: 'Queued title' } });
      announceDocumentChange(renamed);
    });
    await act(async () => rejectSave(stale(renamed)));
    expect(screen.getByRole('button', { name: 'Compare versions' })).toBeTruthy();
    unmount();

    const reopened = fake();
    render(<PageEditor document={renamed} workspace={workspace} />, { wrapper: reopened.Wrapper });
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Queued title');
    expect(screen.getByRole('button', { name: 'Compare versions' })).toBeTruthy();
    expect(reopened.update).not.toHaveBeenCalled();
  });

  it('locks a conflicting note, compares and copies its edits, and keeps them against the reviewed version', async () => {
    const { Wrapper, update, host } = fake('conflict');
    const changedAgain = { ...remote, version: 3, title: 'New remote title' };
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    let state: ReturnType<typeof usePageEditor> | undefined;
    render(
      <PageEditor document={doc} workspace={workspace}>
        <PageEditorSurface />
        <Capture
          onChange={(next) => {
            state = next;
          }}
        />
      </PageEditor>,
      { wrapper: Wrapper },
    );
    const title = screen.getByRole('textbox', { name: 'Title' });
    const body = await screen.findByRole('textbox', { name: 'Note' });
    await waitFor(() => expect(state?.editorRef.current).toBeTruthy());
    fireEvent.change(title, { target: { value: 'Local title' } });
    act(() => {
      state!.editorRef.current!.commands.setContent({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'local-block' },
            content: [{ type: 'text', text: 'Local body', marks: [{ type: 'bold' }] }],
          },
        ],
      });
    });
    expect(await screen.findByText('Not saved · Changed elsewhere')).toBeTruthy();
    expect(screen.getByText(/Your edits aren’t saved/)).toBeTruthy();
    expect(title).toHaveProperty('readOnly', true);
    await waitFor(() => expect(body.getAttribute('contenteditable')).toBe('false'));
    expect(update).toHaveBeenCalledTimes(1);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Compare versions' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Compare versions' }));
    expect(dialog.getByText('Your unsaved edits')).toBeTruthy();
    expect(dialog.getByText('Latest saved version')).toBeTruthy();
    expect(dialog.getByText('Local title')).toBeTruthy();
    expect(dialog.getByText('Remote title')).toBeTruthy();
    expect(dialog.getByText('**Local body**')).toBeTruthy();
    expect(dialog.getByText('Remote body')).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Copy my edits' }));
    expect(writeText).toHaveBeenCalledWith('Local title\n\n**Local body**');
    expect(await dialog.findByText('Copied')).toBeTruthy();
    writeText.mockRestore();

    update.mockRejectedValueOnce(stale(changedAgain));
    await user.click(dialog.getByRole('button', { name: 'Keep my edits' }));
    expect(update.mock.calls[1]).toEqual(['doc', { ...update.mock.calls[0]![1], baseVersion: 2 }]);
    expect(await dialog.findByText('New remote title')).toBeTruthy();
    expect(dialog.getByText('Local title')).toBeTruthy();
    update.mockResolvedValueOnce({ ...doc, ...update.mock.calls[0]![1], version: 4 });
    await user.click(dialog.getByRole('button', { name: 'Keep my edits' }));
    expect(update.mock.calls[2]).toEqual(['doc', { ...update.mock.calls[0]![1], baseVersion: 3 }]);
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(title).toHaveProperty('readOnly', false);
    expect(host.refresh).toHaveBeenCalledTimes(1);
  });

  it('discards a conflicting draft only after loading the latest server version', async () => {
    const { Wrapper, update, host } = fake('conflict');
    const latest = { ...remote, title: 'Latest title', version: 3 };
    vi.spyOn(host.client.documents, 'get').mockResolvedValue(latest);
    render(<PageEditor document={doc} workspace={workspace} />, { wrapper: Wrapper });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Local title' },
    });
    expect(await screen.findByText('Not saved · Changed elsewhere')).toBeTruthy();
    expect(update).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Discard & use latest' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty(
        'value',
        'Latest title',
      ),
    );
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('readOnly', false);
    const note = screen.getByRole('textbox', { name: 'Note' });
    await waitFor(() => expect(note.getAttribute('contenteditable')).toBe('true'));
    expect(note.textContent).toContain('Remote body');
    expect(screen.queryByTestId('save-status')).toBeNull();
    expect(host.refresh).toHaveBeenCalledTimes(1);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
  });
  it('starts a new undo history after discarding a conflicting body draft', async () => {
    const { Wrapper, update } = fake('conflict');
    const user = userEvent.setup();
    let state: ReturnType<typeof usePageEditor> | undefined;
    render(
      <PageEditor document={doc} workspace={workspace}>
        <PageEditorSurface />
        <Capture
          onChange={(next) => {
            state = next;
          }}
        />
      </PageEditor>,
      { wrapper: Wrapper },
    );
    const note = await screen.findByRole('textbox', { name: 'Note' });
    await user.type(note, 'Discarded draft ');
    expect(state?.editorRef.current?.can().undo()).toBe(true);
    await user.click(await screen.findByRole('button', { name: 'Discard & use latest' }));
    const recovered = await screen.findByText('Remote body');
    expect(recovered).toBeTruthy();
    await waitFor(() => expect(state?.editorRef.current?.getText().trim()).toBe('Remote body'));
    const editor = state!.editorRef.current!;
    let undone = true;
    act(() => {
      undone = editor.commands.undo();
    });
    expect(undone).toBe(false);
    expect(editor.getText().trim()).toBe('Remote body');
    expect(update).toHaveBeenCalledTimes(1);
  });
  it('preserves the local draft and recovery actions after failing to load the latest version', async () => {
    const { Wrapper, host } = fake('conflict');
    vi.spyOn(host.client.documents, 'get').mockRejectedValue(new Error('Offline'));
    render(<PageEditor document={doc} workspace={workspace} />, { wrapper: Wrapper });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Local title' },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Discard & use latest' }));
    expect(await screen.findByText('Couldn’t load the latest version. Try again.')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Local title');
    expect(screen.getByRole('button', { name: 'Copy my edits' })).toHaveProperty('disabled', false);
    await user.click(screen.getByRole('button', { name: 'Compare versions' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Local title')).toBeTruthy();
    expect(dialog.getByText('Remote title')).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Copy my edits' })).toHaveProperty('disabled', false);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });
  it('retains the local draft when the conflict response omits the remote document', async () => {
    const { Wrapper, update } = fake();
    update.mockRejectedValueOnce(stale());
    const user = userEvent.setup();
    render(<PageEditor document={doc} workspace={workspace} />, { wrapper: Wrapper });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Local title' },
    });
    await user.click(await screen.findByRole('button', { name: 'Compare versions' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Local title')).toBeTruthy();
    expect(dialog.getByText(/latest saved version wasn’t included/)).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Keep my edits' })).toHaveProperty('disabled', true);
    expect(dialog.getByRole('button', { name: 'Copy my edits' })).toHaveProperty('disabled', false);
  });
  it('renders a read-only trash banner and restores through the host client', async () => {
    const { Wrapper, host } = fake();
    const restore = vi.spyOn(host.client.documents, 'restore').mockResolvedValue(doc);
    render(<PageEditor document={{ ...doc, deletedAt: '2026-01-02' }} workspace={workspace} />, {
      wrapper: Wrapper,
    });
    expect(screen.getByTestId('trash-banner')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('readOnly', true);
    expect(screen.queryByTestId('document-actions')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith('doc'));
    expect(host.refresh).toHaveBeenCalled();
  });
  it('keeps failed edits visible and exposes retry', async () => {
    const { Wrapper, update } = fake('error');
    render(<PageEditor document={doc} workspace={workspace} />, { wrapper: Wrapper });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Unsaved title' },
    });
    expect(await screen.findByText('Couldn’t save')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Unsaved title');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  });
  it('restores a failed title and body on remount, then retries the save', async () => {
    const { Wrapper } = fake('unavailable');
    const page = <PageEditor document={doc} workspace={workspace} />;
    const { unmount } = render(page, { wrapper: Wrapper });
    const body = await screen.findByRole('textbox', { name: 'Note' });
    await userEvent.setup().type(body, 'Draft body');
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Draft title' },
    });
    expect(await screen.findByText('Couldn’t save')).toBeTruthy();
    unmount();

    const recovered = fake();
    const reopened = render(page, { wrapper: recovered.Wrapper });
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Draft title');
    expect(await screen.findByRole('textbox', { name: 'Note' })).toHaveProperty(
      'textContent',
      expect.stringContaining('Draft body'),
    );
    await waitFor(() => expect(screen.getByTestId('save-status').dataset.state).toBe('saved'));
    expect(recovered.update).toHaveBeenCalledTimes(1);
    reopened.unmount();

    render(page, { wrapper: recovered.Wrapper });
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', doc.title);
  });
  it('saves the recovered body but preserves the conflicting title for review', async () => {
    const { Wrapper } = fake('unavailable');
    const { unmount } = render(<PageEditor document={doc} workspace={workspace} />, {
      wrapper: Wrapper,
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Local title' },
    });
    await userEvent
      .setup()
      .type(await screen.findByRole('textbox', { name: 'Note' }), 'Draft body');
    expect(await screen.findByText('Couldn’t save')).toBeTruthy();
    unmount();

    const reopened = fake();
    render(
      <PageEditor document={{ ...doc, title: 'Server title', version: 2 }} workspace={workspace} />,
      { wrapper: reopened.Wrapper },
    );
    expect(await screen.findByRole('textbox', { name: 'Note' })).toHaveProperty(
      'textContent',
      expect.stringContaining('Draft body'),
    );
    await screen.findByRole('button', { name: 'Compare versions' });
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Local title');
    expect(Object.values(window.localStorage).join('')).toContain('Local title');
    expect(reopened.update).toHaveBeenCalledOnce();
    expect(reopened.update.mock.calls[0]?.[1]).not.toHaveProperty('title');
  });
  it('locks a recovered body while the independent title is saving', async () => {
    const failed = fake('unavailable');
    const page = <PageEditor document={doc} workspace={workspace} />;
    const { unmount } = render(page, { wrapper: failed.Wrapper });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Draft title' },
    });
    await userEvent
      .setup()
      .type(await screen.findByRole('textbox', { name: 'Note' }), 'Draft body');
    await screen.findByText('Couldn’t save');
    unmount();

    const reopened = fake();
    const saved = { ...remote, title: 'Draft title', version: 3 };
    let finishSave!: (doc: DocumentDetail) => void;
    reopened.update.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    render(<PageEditor document={{ ...remote, title: doc.title }} workspace={workspace} />, {
      wrapper: reopened.Wrapper,
    });
    const note = await screen.findByRole('textbox', { name: 'Note' });
    expect(note.textContent).toContain('Draft body');
    expect(note.getAttribute('contenteditable')).toBe('false');
    await userEvent.setup().type(note, ' must not autosave');
    await waitFor(() =>
      expect(reopened.update).toHaveBeenCalledExactlyOnceWith('doc', {
        baseVersion: 2,
        title: 'Draft title',
      }),
    );
    await act(async () => finishSave(saved));
    await screen.findByRole('button', { name: 'Compare versions' });
    expect(reopened.update).toHaveBeenCalledOnce();
  });
  it('discards the recovered body even if another editor has already cleared the saved title', async () => {
    const failed = fake('unavailable');
    const { unmount } = render(<PageEditor document={doc} workspace={workspace} />, {
      wrapper: failed.Wrapper,
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Draft title' },
    });
    await userEvent
      .setup()
      .type(await screen.findByRole('textbox', { name: 'Note' }), 'Draft body');
    await screen.findByText('Couldn’t save');
    unmount();

    const latest = { ...remote, title: 'Draft title', version: 3 };
    const first = fake();
    const second = fake();
    first.update.mockResolvedValueOnce(latest);
    second.update.mockRejectedValueOnce(stale(latest));
    const reload = vi
      .spyOn(first.host.client.documents, 'get')
      .mockRejectedValueOnce(new Error('Network unavailable'))
      .mockResolvedValue(latest);
    vi.spyOn(second.host.client.documents, 'get').mockResolvedValue(latest);
    const page = <PageEditor document={{ ...remote, title: doc.title }} workspace={workspace} />;
    const a = render(page, { wrapper: first.Wrapper });
    const b = render(page, { wrapper: second.Wrapper });
    await within(a.container).findByRole('button', { name: 'Compare versions' });
    await userEvent
      .setup()
      .click(await within(b.container).findByRole('button', { name: 'Discard & use latest' }));
    await waitFor(() =>
      expect(within(b.container).queryByRole('button', { name: 'Compare versions' })).toBeNull(),
    );
    const user = userEvent.setup();
    await user.click(within(a.container).getByRole('button', { name: 'Compare versions' }));
    await user.click(screen.getByRole('button', { name: 'Keep my edits' }));
    await screen.findByText('Couldn’t load the latest version. Try again.');
    await user.click(screen.getByRole('button', { name: 'Keep my edits' }));
    await waitFor(() =>
      expect(within(a.container).queryByRole('button', { name: 'Compare versions' })).toBeNull(),
    );
    expect(first.update).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledTimes(2);
    a.unmount();
    b.unmount();

    render(<PageEditor document={latest} workspace={workspace} />, { wrapper: second.Wrapper });
    expect(await screen.findByRole('textbox', { name: 'Note' })).toHaveProperty(
      'textContent',
      'Remote body',
    );
    expect(screen.queryByRole('button', { name: 'Compare versions' })).toBeNull();
  });
  it('adopts the newer body when a 409 acknowledges the recovered title', async () => {
    const failed = fake('unavailable');
    const page = <PageEditor document={doc} workspace={workspace} />;
    const { unmount } = render(page, { wrapper: failed.Wrapper });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Local title' },
    });
    await screen.findByText('Couldn’t save');
    unmount();

    const reopened = fake();
    reopened.update.mockRejectedValueOnce(stale({ ...remote, title: 'Local title' }));
    render(page, { wrapper: reopened.Wrapper });
    const note = await screen.findByRole('textbox', { name: 'Note' });
    await waitFor(() => expect(note.textContent).toContain('Remote body'));
    await userEvent.setup().type(note, 'More: ');
    await waitFor(() => expect(reopened.update).toHaveBeenCalledTimes(2));
    expect(reopened.update.mock.calls[1]?.[1].baseVersion).toBe(2);
    expect(JSON.stringify(reopened.update.mock.calls[1]?.[1].contentJson)).toContain('Remote body');
  });
  it('recovers unsaved fields from two editors that were already open', async () => {
    const first = fake('unavailable');
    const second = fake('unavailable');
    const page = <PageEditor document={doc} workspace={workspace} />;
    const a = render(page, { wrapper: first.Wrapper });
    const b = render(page, { wrapper: second.Wrapper });
    fireEvent.change(within(a.container).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Draft from the first tab' },
    });
    await within(a.container).findByText('Couldn’t save');
    a.unmount();

    await userEvent
      .setup()
      .type(await within(b.container).findByRole('textbox', { name: 'Note' }), 'Second tab');
    await within(b.container).findByText('Couldn’t save');
    b.unmount();

    const reopened = fake();
    render(page, { wrapper: reopened.Wrapper });
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty(
      'value',
      'Draft from the first tab',
    );
    expect(await screen.findByRole('textbox', { name: 'Note' })).toHaveProperty(
      'textContent',
      expect.stringContaining('Second tab'),
    );
    await waitFor(() => expect(screen.getByTestId('save-status').dataset.state).toBe('saved'));
  });
  it('does not restore a saved title from a second tab’s failed body draft', async () => {
    const first = fake('unavailable');
    const second = fake('unavailable');
    const page = <PageEditor document={doc} workspace={workspace} />;
    const a = render(page, { wrapper: first.Wrapper });
    const b = render(page, { wrapper: second.Wrapper });
    fireEvent.change(within(a.container).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'First tab title' },
    });
    await within(a.container).findByText('Couldn’t save');
    const user = userEvent.setup();
    await user.type(within(b.container).getByRole('textbox', { name: 'Note' }), 'Second tab body');
    await within(b.container).findByText('Couldn’t save');

    first.update.mockResolvedValueOnce({ ...doc, title: 'First tab title', version: 2 });
    await user.click(within(a.container).getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(within(a.container).getByTestId('save-status').dataset.state).toBe('saved'),
    );
    a.unmount();
    b.unmount();

    const reopened = fake();
    render(
      <PageEditor
        document={{ ...doc, title: 'Renamed later', version: 3 }}
        workspace={workspace}
      />,
      {
        wrapper: reopened.Wrapper,
      },
    );
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Renamed later');
    expect(await screen.findByRole('textbox', { name: 'Note' })).toHaveProperty(
      'textContent',
      expect.stringContaining('Second tab body'),
    );
    await waitFor(() => expect(screen.getByTestId('save-status').dataset.state).toBe('saved'));
    expect(reopened.update).toHaveBeenCalledOnce();
    expect(reopened.update.mock.calls[0]?.[1]).not.toHaveProperty('title');
  });
  it('removes conflict actions when leaving their editor', async () => {
    const { Wrapper } = fake('conflict');
    const { unmount } = render(<PageEditor document={doc} workspace={workspace} />, {
      wrapper: Wrapper,
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Local title' },
    });
    await screen.findByRole('button', { name: 'Compare versions' });
    unmount();
    expect(screen.queryByRole('button', { name: 'Compare versions' })).toBeNull();
  });
  it('exposes the title as the page heading, named by the current title', async () => {
    const { Wrapper } = fake();
    render(<PageEditor document={doc} workspace={workspace} />, { wrapper: Wrapper });
    const heading = screen.getByRole('heading', { level: 1, name: 'Page title' });
    const title = within(heading).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    expect(screen.getByRole('heading', { level: 1, name: 'Untitled' })).toBe(heading);
    await userEvent.type(title, 'Roadmap');
    expect(screen.getByRole('heading', { level: 1, name: 'Roadmap' })).toBe(heading);
  });
  it('renders empty, read-only pages without saving', async () => {
    const { Wrapper, update } = fake();
    render(
      <PageEditor
        document={{
          ...doc,
          title: '',
          contentJson: { type: 'doc', content: [] },
          access: { edit: false, delete: false },
        }}
        workspace={workspace}
      />,
      { wrapper: Wrapper },
    );
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('readOnly', true);
    expect(screen.getByText('View only')).toBeTruthy();
    expect(
      (await screen.findByRole('textbox', { name: 'Note' })).getAttribute('contenteditable'),
    ).toBe('false');
    expect(update).not.toHaveBeenCalled();
  });
  it('passes the keepalive hint to the optional save override on unmount', async () => {
    const { Wrapper } = fake();
    const save = vi.fn<SaveDocument>().mockResolvedValue({ ...doc, version: 2 });
    const { unmount } = render(<PageEditor document={doc} workspace={workspace} save={save} />, {
      wrapper: Wrapper,
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Leaving' },
    });
    unmount();
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        'doc',
        { baseVersion: 1, title: 'Leaving' },
        { keepalive: true },
      ),
    );
  });
});

describe('FolderView', () => {
  it('lists children using the host Link', () => {
    const { Wrapper } = fake();
    render(<FolderView folder={folder} children={[documentNode(doc)]} workspace={workspace} />, {
      wrapper: Wrapper,
    });
    expect(screen.getByTestId('folder-contents')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Page title/ }).getAttribute('href')).toBe('/d/doc');
    expect(screen.getByRole('heading', { name: 'Projects' })).toBeTruthy();
  });
  it('derives children from shell data for desktop', () => {
    const { Wrapper } = fake();
    render(<ShellFolderView folder={folder} />, { wrapper: Wrapper });
    expect(screen.getByRole('link', { name: /Page title/ })).toBeTruthy();
  });
  it('shows an empty folder without a list', () => {
    const { Wrapper } = fake();
    render(<FolderView folder={folder} children={[]} workspace={workspace} />, {
      wrapper: Wrapper,
    });
    expect(screen.getByText('This folder is empty')).toBeTruthy();
    expect(screen.queryByTestId('folder-contents')).toBeNull();
  });
});
