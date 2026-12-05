// @vitest-environment jsdom
import { createOatClient, type OatTransport } from '@oat/client';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CreateWorkspaceDialog } from './create-workspace-dialog';
import { WorkspaceHost } from './host';
import { hrefOf } from './routes';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

afterEach(() => {
  vi.clearAllMocks();
});

function DialogHarness({ transport }: { transport: OatTransport }) {
  const [open, setOpen] = useState(false);
  const host: WorkspaceHost = {
    platform: 'web',
    appOrigin: 'https://oat.example',
    client: createOatClient(transport),
    route: { view: 'home' },
    hrefOf,
    navigate: vi.fn(),
    refresh: vi.fn(),
    Link: ({ route, ...props }) => <a href={hrefOf(route)} {...props} />,
    online: true,
  };
  return (
    <WorkspaceHost value={host}>
      <button type="button" onClick={() => setOpen(true)}>
        Open create dialog
      </button>
      <CreateWorkspaceDialog open={open} onOpenChange={setOpen} />
    </WorkspaceHost>
  );
}

describe('CreateWorkspaceDialog', () => {
  it('validates blank names with plain copy, clears error while typing, and resets after Cancel', async () => {
    const user = userEvent.setup();
    const transport = vi.fn<OatTransport>(async () => ({
      status: 400,
      json: async () => ({
        error: { code: 'bad_request', message: 'name: Give the workspace a name.' },
      }),
    }));

    render(<DialogHarness transport={transport} />);

    // Open and submit whitespace-only name.
    await user.click(screen.getByRole('button', { name: 'Open create dialog' }));
    const input = await screen.findByLabelText('Name');
    await user.type(input, '   ');
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));

    expect(await screen.findByText('Give the workspace a name.')).toBeTruthy();
    expect(transport).not.toHaveBeenCalled();

    // Typing a name clears the error immediately.
    await user.type(input, 'Acme');
    expect(screen.queryByText('Give the workspace a name.')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBeNull();

    // Trigger the error again, close via Cancel, and reopen — error must not persist.
    await user.clear(input);
    await user.type(input, '   ');
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));
    expect(await screen.findByText('Give the workspace a name.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('create-workspace-dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Open create dialog' }));
    const reopenedInput = await screen.findByLabelText('Name');
    expect(screen.queryByText(/Give the workspace a name/)).toBeNull();
    expect(reopenedInput.getAttribute('aria-invalid')).toBeNull();
  });

  it('resets a server error after closing via Cancel', async () => {
    const user = userEvent.setup();
    const transport = vi.fn<OatTransport>(async () => ({
      status: 500,
      json: async () => ({
        error: { code: 'internal', message: 'Couldn’t create the workspace.' },
      }),
    }));

    render(<DialogHarness transport={transport} />);

    await user.click(screen.getByRole('button', { name: 'Open create dialog' }));
    await user.type(await screen.findByLabelText('Name'), 'Acme');
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));
    expect(await screen.findByText('Couldn’t create the workspace.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('create-workspace-dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Open create dialog' }));
    await screen.findByLabelText('Name');
    expect(screen.queryByText('Couldn’t create the workspace.')).toBeNull();
  });
});
