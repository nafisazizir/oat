// @vitest-environment jsdom
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { AutoStopService } from '../../../main/auto-stop-service.ts';
import { createBridge, type IpcEventLike } from '../../../main/ipc.ts';
import { RecordingSettings } from './recording-settings.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('rolls back the toggle and shows an alert on a failed write, then saves when retried', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oat-recording-settings-'));
  const settingsFile = join(dir, 'auto-stop.json');
  mkdirSync(settingsFile);
  const createService = () =>
    new AutoStopService({
      settingsFile,
      stop: async () => {},
      eventOf: () => null,
      notify: () => null,
      onNotice: () => {},
    });
  const service = createService();
  try {
    const handlers = new Map<string, (event: IpcEventLike, ...args: unknown[]) => unknown>();
    const bridge = createBridge({
      ipcMain: { handle: (channel, handler) => void handlers.set(channel, handler), on: vi.fn() },
      isTrustedSender: () => true,
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    bridge.handle('autostop:get-settings', () => service.settings);
    bridge.handle('autostop:set-settings', (patch) => service.setSettings(patch));
    vi.stubGlobal('oat', {
      invoke: (channel: string, ...args: unknown[]) =>
        handlers.get(channel)!({ senderFrame: null }, ...args),
    });

    render(<RecordingSettings />);
    const toggle = await screen.findByTestId('autostop-enabled');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await userEvent.click(toggle);
    expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t save the setting.');
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    rmSync(settingsFile, { recursive: true });
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('alert')).toBeNull();
    const reopened = createService();
    expect(reopened.settings.enabled).toBe(false);
    reopened.dispose();
  } finally {
    service.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
