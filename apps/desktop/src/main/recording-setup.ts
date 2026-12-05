/**
 * Builds the app's `RecordingService` from config (2.5): which audio source, which STT endpoint and
 * credentials. Kept apart from `index.ts` so the choices are unit-tested without Electron.
 *
 * - Audio: the Swift sidecar (`SidecarSource`, restarted on crash) or, in dev builds only, a WAV fixture
 *   replayed in real time (`FileSource`, `OAT_AUDIO_SOURCE=file:<name>`; the e2e default). `synthetic`
 *   runs the sidecar's tone generator (no devices, no prompts).
 * - STT: AI Gateway per source with single-use tokens from our API (D-17). `OAT_STT_URL` overrides it in
 *   dev builds against a local mock. The provider asks for a fresh token on every reconnect and replays
 *   buffered audio when the API is back.
 * - Fixture replays against a local mock add the mock's `mock_fixture` parameters so the transcript is
 *   the fixture's ground truth (dev/e2e only: never packaged, never a remote endpoint).
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { type AudioSource, FileSource, locateSidecarBinary, SidecarSource } from '@oat/audio/node';
import {
  SttBatchError,
  type SttBatchRequest,
  type SttBatchResult,
  type SttProvider,
} from '@oat/stt';
import { LIVE_TRANSCRIPTION_MODEL, type SttGrant } from '@oat/stt/gateway-live';
import { GatewaySttProvider } from '@oat/stt/gateway-provider';

import type { AudioInputConfig } from './config.ts';
import type { Logger } from './ipc.ts';
import { type InputSpec, type SttContext } from './recording-service.ts';
import { sidecarLocateOptions } from './sidecar.ts';
import { checkListenUrl } from './stt-credentials.ts';

const FIXTURE_FILE = /^([a-z0-9][a-z0-9-]{0,63})\.wav$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface RecordingSetupOptions {
  isPackaged: boolean;
  audio: AudioInputConfig;
  /** `OAT_STT_URL` (dev only). */
  sttUrl: string | undefined;
  /** Repo checkout (dev): fixtures and the dev sidecar build live here. */
  repoRoot: string | undefined;
  resourcesPath: string | undefined;
  env: NodeJS.ProcessEnv;
  fetchSttGrant(): Promise<SttGrant>;
  transcribe(request: SttBatchRequest, fixture?: string): Promise<SttBatchResult>;
  log: Logger;
}

export function createRecordingSetup(o: RecordingSetupOptions) {
  const fixturesDir =
    o.audio.allowFixtures && o.repoRoot ? join(o.repoRoot, 'fixtures', 'audio') : undefined;

  function fixtures(): string[] {
    if (!fixturesDir) return [];
    try {
      return readdirSync(fixturesDir)
        .map((f) => FIXTURE_FILE.exec(f)?.[1])
        .filter((f): f is string => !!f)
        .sort();
    } catch {
      return [];
    }
  }

  function sidecarBinary(): string {
    const located = locateSidecarBinary(
      sidecarLocateOptions({
        isPackaged: o.isPackaged,
        env: o.env,
        ...(o.resourcesPath ? { resourcesPath: o.resourcesPath } : {}),
      }),
    );
    // `@oat/audio`'s own dev path is relative to its source file, which bundling moves: look in the repo.
    const dev =
      o.repoRoot && join(o.repoRoot, 'native', 'oat-audio', '.build', 'release', 'oat-audio');
    const binary = located ?? (dev && existsSync(dev) ? dev : undefined);
    if (!binary) throw new Error('oat-audio binary not found');
    return binary;
  }

  /** Resolves the user's request (or the configured default) to a source spec. */
  function resolveInput(request: { input?: 'sidecar' | 'file'; fixture?: string }): InputSpec {
    const input = request.input ?? o.audio.input;
    if (input === 'sidecar') return { input: 'sidecar' };
    if (!fixturesDir)
      throw new InputError('forbidden', 'Fixture replay is only available in development builds.');
    const fixture = request.fixture ?? o.audio.fixture ?? fixtures()[0];
    if (!fixture || !fixtures().includes(fixture)) {
      throw new InputError('invalid_payload', `Unknown fixture ${fixture ?? '(none)'}.`);
    }
    return { input: 'file', fixture };
  }

  function createSource(spec: InputSpec): AudioSource {
    if (spec.input === 'file') {
      if (!fixturesDir) throw new Error('fixtures are disabled');
      return new FileSource({
        input: { stereo: join(fixturesDir, `${spec.fixture}.wav`) },
        speed: 'realtime',
      });
    }
    return new SidecarSource({
      binary: sidecarBinary(),
      restart: true,
      synthetic: o.audio.synthetic,
      onStderr: (line) => o.log.info(`oat-audio: ${line}`),
    });
  }

  async function createStt({ spec }: SttContext): Promise<SttProvider> {
    const fixture = spec.input === 'file' ? spec.fixture : undefined;
    return new GatewaySttProvider({
      getToken: async () => {
        const grant = await o.fetchSttGrant();
        const listenUrl = checkListenUrl(grant.listenUrl);
        const override =
          !o.isPackaged && o.sttUrl && LOOPBACK.has(new URL(listenUrl).hostname)
            ? new URL(checkListenUrl(o.sttUrl))
            : undefined;
        const selected =
          override && LOOPBACK.has(override.hostname) ? override : new URL(listenUrl);
        if (!o.isPackaged && LOOPBACK.has(selected.hostname)) {
          selected.searchParams.set('ai-model-id', LIVE_TRANSCRIPTION_MODEL);
          if (fixture) selected.searchParams.set('mock_fixture', fixture);
        }
        return { ...grant, listenUrl: selected.toString() };
      },
      finishTimeoutMs: 8_000,
      ...(fixture && !o.isPackaged
        ? {
            extraQuery: (source, offsetMs) => ({
              mock_channel: source,
              mock_offset_ms: String(Math.round(offsetMs ?? 0)),
            }),
          }
        : {}),
    });
  }

  /** Back-fills archived audio through the authenticated API, never with a live Gateway grant. */
  async function createBatchStt(stillOwner: () => boolean = () => true): Promise<SttProvider> {
    const fixture = !o.isPackaged && o.audio.input === 'file' ? o.audio.fixture : undefined;
    return new GatewaySttProvider({ getToken: o.fetchSttGrant }, async (request) => {
      if (!stillOwner()) throw new SttBatchError('auth', 'The signed-in account changed.', false);
      return o.transcribe(request, fixture ?? undefined);
    });
  }

  return { fixtures, resolveInput, createSource, createStt, createBatchStt, sidecarBinary };
}

/** A start request that can't be served; `code` is a bridge error code. */
export class InputError extends Error {
  override name = 'InputError';
  constructor(
    readonly code: 'forbidden' | 'invalid_payload',
    message: string,
  ) {
    super(message);
  }
}
