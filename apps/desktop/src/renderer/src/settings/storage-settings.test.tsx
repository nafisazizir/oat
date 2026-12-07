// @vitest-environment jsdom
import type { RetentionPreview, StorageSummary } from '@oat/core/bridge';
import { TooltipProvider } from '@oat/ui/components/tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { StorageSettings } from './storage-settings.tsx';

const model = vi.hoisted(() => ({ call: vi.fn(), changed: () => {} }));
vi.mock('../bridge.ts', () => ({
  call: model.call,
  bridge: () => ({
    subscribe: (channel: string, listener: () => void) => {
      expect(channel).toBe('storage:changed');
      model.changed = listener;
      return () => {};
    },
  }),
  BridgeCallError: class extends Error {},
}));

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const initial: StorageSummary = {
  totalBytes: 600_000_000,
  meetingCount: 1,
  deletedMeetings: 0,
  meetings: [],
  policy: { kind: 'forever' },
  lastSweep: null,
  otherAccounts: { bytes: 0, meetings: 0 },
};
const empty: RetentionPreview = { meetings: 0, bytes: 0, meetingIds: [], overCapAfter: false };
const deleting: RetentionPreview = {
  meetings: 1,
  bytes: 600_000_000,
  meetingIds: ['old'],
  overCapAfter: false,
};

async function setupPreview(first: RetentionPreview | Error) {
  let summary = initial;
  let resolvePreview!: (preview: RetentionPreview) => void;
  const pending = new Promise<RetentionPreview>((resolve) => {
    resolvePreview = resolve;
  });
  let previews = 0;
  model.call.mockReset().mockImplementation(async (channel) => {
    if (channel === 'storage:list') return summary;
    if (channel === 'storage:preview-policy') {
      if (++previews !== 1) return pending;
      if (first instanceof Error) throw first;
      return first;
    }
    if (channel === 'storage:set-policy') return { ...summary, policy: { kind: 'size', gb: 1 } };
    throw new Error(channel);
  });
  render(
    <TooltipProvider>
      <StorageSettings />
    </TooltipProvider>,
  );
  const combo = await screen.findByRole('combobox', { name: 'Retention policy' });
  combo.focus();
  await userEvent.keyboard('{ArrowDown}');
  await userEvent.click(await screen.findByRole('option', { name: 'Limit total size to…' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Gigabytes' }), { target: { value: '1' } });
  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  return {
    save,
    resolvePreview,
    async changeInventory() {
      summary = { ...initial, totalBytes: 1_200_000_000, meetingCount: 2 };
      act(() => model.changed());
      await screen.findByText('1.2 GB');
    },
  };
}

async function setup(first: RetentionPreview) {
  const fixture = await setupPreview(first);
  await waitFor(() => expect(fixture.save.disabled).toBe(false));
  return fixture;
}

function expectNoWrite() {
  expect(model.call.mock.calls.filter(([channel]) => channel === 'storage:set-policy')).toEqual([]);
}

it('keeps Save blocked after a failed estimate and retries the same policy in place', async () => {
  const { save, resolvePreview } = await setupPreview(new Error('Preview failed'));
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByTestId('retention-preview').textContent).toContain(
    'Couldn’t estimate audio deletions.',
  );
  expect(save.disabled).toBe(true);
  await userEvent.click(save);
  expectNoWrite();

  await userEvent.click(retry);
  expect(screen.getByTestId('retention-preview').textContent).toBe('Checking…');
  expect(save.disabled).toBe(true);
  await waitFor(() =>
    expect(
      model.call.mock.calls.filter(([channel]) => channel === 'storage:preview-policy'),
    ).toEqual(
      Array.from({ length: 2 }, () => [
        'storage:preview-policy',
        { policy: { kind: 'size', gb: 1 } },
      ]),
    ),
  );

  resolvePreview(deleting);
  await screen.findByText('Would free 600 MB now (1 meeting).');
  await userEvent.click(save);
  expect(screen.getByRole('alertdialog').textContent).toContain('Delete the audio of 1 meeting?');
  expectNoWrite();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
});

it('requires a fresh estimate after audio arrives even when the cap is unchanged', async () => {
  const { save, resolvePreview, changeInventory } = await setup(empty);
  await screen.findByText('Nothing to delete right now.');
  await changeInventory();
  await waitFor(() =>
    expect(
      model.call.mock.calls.filter(([channel]) => channel === 'storage:preview-policy'),
    ).toHaveLength(2),
  );

  await userEvent.click(save);
  expectNoWrite();
  expect(save.disabled).toBe(true);
  expect(screen.getByTestId('retention-preview').textContent).toBe('Checking…');

  resolvePreview(deleting);
  await screen.findByText('Would free 600 MB now (1 meeting).');
  await userEvent.click(save);
  expect(screen.getByRole('alertdialog').textContent).toContain('Delete the audio of 1 meeting?');
  expectNoWrite();
  await userEvent.click(screen.getByRole('button', { name: 'Delete audio and save' }));
  expect(model.call).toHaveBeenCalledWith('storage:set-policy', {
    policy: { kind: 'size', gb: 1 },
    confirmedDeletion: { meetings: 1, bytes: 600_000_000 },
  });
});

it('dismisses an open confirmation when its inventory changes', async () => {
  const { save, resolvePreview, changeInventory } = await setup(deleting);
  await userEvent.click(save);
  expect(screen.getByRole('alertdialog').textContent).toContain('Delete the audio of 1 meeting?');
  await changeInventory();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expectNoWrite();

  resolvePreview({ ...deleting, meetings: 2, bytes: 1_200_000_000, meetingIds: ['old', 'older'] });
  await screen.findByText('Would free 1.2 GB now (2 meetings).');
  await userEvent.click(save);
  expect(screen.getByRole('alertdialog').textContent).toContain('Delete the audio of 2 meetings?');
  expectNoWrite();
});
