import { fileURLToPath } from 'node:url';

import { FileSource } from '@oat/audio';
import { GatewaySttProvider } from '@oat/stt/gateway-provider';
import { describe, expect, it, vi } from 'vitest';

import type { AudioInputConfig } from './config.ts';
import type { Logger } from './ipc.ts';
import { createRecordingSetup, InputError } from './recording-setup.ts';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function setup({
  isPackaged = false,
  audio = { input: 'file', fixture: 'standup-short', synthetic: false, allowFixtures: true },
  sttUrl,
  listenUrl = async () => 'ws://localhost:14010/stt/transcription-model',
}: {
  isPackaged?: boolean;
  audio?: AudioInputConfig;
  sttUrl?: string;
  listenUrl?: () => Promise<string>;
} = {}) {
  return createRecordingSetup({
    isPackaged,
    audio,
    sttUrl,
    repoRoot: isPackaged ? undefined : REPO,
    resourcesPath: undefined,
    env: {},
    fetchSttGrant: async () => ({
      accessToken: 't',
      expiresIn: 60,
      keyterms: [],
      listenUrl: await listenUrl(),
    }),
    transcribe: vi.fn(),
    log,
  });
}

describe('createRecordingSetup', () => {
  it('dev: lists the repo fixtures and resolves the default input', () => {
    const s = setup();
    expect(s.fixtures()).toEqual(expect.arrayContaining(['one-on-one', 'standup-short']));
    expect(s.resolveInput({})).toEqual({ input: 'file', fixture: 'standup-short' });
    expect(s.resolveInput({ input: 'sidecar' })).toEqual({ input: 'sidecar' });
    expect(s.resolveInput({ input: 'file', fixture: 'one-on-one' })).toEqual({
      input: 'file',
      fixture: 'one-on-one',
    });
    expect(() => s.resolveInput({ input: 'file', fixture: 'nope' })).toThrow(InputError);
    expect(s.createSource({ input: 'file', fixture: 'one-on-one' })).toBeInstanceOf(FileSource);
  });

  it('packaged: no fixtures, file input refused', () => {
    const s = setup({
      isPackaged: true,
      audio: { input: 'sidecar', fixture: null, synthetic: false, allowFixtures: false },
    });
    expect(s.fixtures()).toEqual([]);
    expect(() => s.resolveInput({ input: 'file', fixture: 'standup-short' })).toThrow(
      expect.objectContaining({ code: 'forbidden' }),
    );
    expect(() => s.createSource({ input: 'file', fixture: 'standup-short' })).toThrow();
  });

  it('STT: the endpoint the API names; mock fixture params only for a local mock', async () => {
    const s = setup();
    const provider = await s.createStt({
      meetingId: 'm',
      spec: { input: 'file', fixture: 'standup-short' },
    });
    expect(provider).toBeInstanceOf(GatewaySttProvider);
  });

  it('STT: keeps capture available when the Gateway grant cannot be minted', async () => {
    const s = setup({
      isPackaged: true,
      audio: { input: 'sidecar', fixture: null, synthetic: false, allowFixtures: false },
      listenUrl: () => Promise.reject(new Error('offline')),
    });
    const provider = await s.createStt({ meetingId: 'm', spec: { input: 'sidecar' } });
    const stream = provider.openStream({ source: 'mic', sampleRate: 16_000 });
    const report = vi.fn();
    stream.on('error', report);
    await vi.waitFor(() => expect(report).toHaveBeenCalled());
    stream.close();
  });
});
