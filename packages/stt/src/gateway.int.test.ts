import { startMocks, type RunningMocks } from '@oat/mocks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { describeSttContract } from './contract.testsuite.ts';
import { LIVE_TRANSCRIPTION_MODEL, type GatewayStreamOptions } from './gateway-live.ts';
import { GatewaySttProvider } from './gateway-provider.ts';
import {
  finals,
  finalText,
  groundTruth,
  interims,
  pipeFixture,
  record,
  truthText,
} from './test-utils.ts';

let mocks: RunningMocks;
beforeAll(async () => {
  mocks = await startMocks();
});
afterAll(() => mocks.close());

const truth = groundTruth('standup-short');

function gateway(
  fixture: string | undefined,
  sliceStartMs = 0,
  extra: Record<string, string> = {},
  options: Partial<GatewayStreamOptions> = {},
): GatewaySttProvider {
  return new GatewaySttProvider({
    getToken: async () => {
      const response = await fetch(`${mocks.url}/v1/realtime/client-secrets`, {
        method: 'POST',
        headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
        body: JSON.stringify({ model: LIVE_TRANSCRIPTION_MODEL, routeKind: 'transcription' }),
      });
      if (!response.ok) throw new Error('Mock grant failed');
      const { token } = (await response.json()) as { token: string };
      return {
        listenUrl: `${mocks.url.replace(/^http/, 'ws')}/stt/transcription-model?ai-model-id=${LIVE_TRANSCRIPTION_MODEL}`,
        accessToken: token,
        expiresIn: 60,
        keyterms: [],
      };
    },
    reconnect: { initialDelayMs: 20, maxDelayMs: 200 },
    extraQuery: (source, offsetMs) => ({
      ...(fixture
        ? {
            mock_fixture: fixture,
            mock_channel: source,
            mock_offset_ms: String(offsetMs ?? sliceStartMs),
          }
        : {}),
      ...extra,
    }),
    ...options,
  });
}

const upgrades = (since: number, query: Record<string, string>) =>
  mocks.log
    .list({ provider: 'stt', since })
    .filter(
      (r) =>
        r.path === '/stt/transcription-model' &&
        Object.entries(query).every(([k, v]) => r.query[k] === v),
    );

describeSttContract('GatewaySttProvider ↔ mock', {
  provider: ({ fixture, sliceStartMs }) => gateway(fixture, sliceStartMs),
});

describe('GatewaySttProvider ↔ mock', () => {
  it('uses the model-scoped grant as a redacted websocket subprotocol', async () => {
    const since = mocks.log.list().at(-1)?.id ?? 0;
    const rec = record(
      gateway(undefined).openStream({
        source: 'mic',
        sampleRate: 16_000,
        language: 'en',
        keyterms: ['Priya'],
      }),
    );
    await rec.stream.finish();
    const [grant, listen] = mocks.log.list({ provider: 'stt', since });
    expect(grant).toMatchObject({
      method: 'POST',
      path: '/v1/realtime/client-secrets',
      status: 200,
    });
    expect(listen).toMatchObject({
      path: '/stt/transcription-model',
      status: 101,
      query: { 'ai-model-id': LIVE_TRANSCRIPTION_MODEL },
    });
    expect(listen!.headers['sec-websocket-protocol']).toBe(
      'ai-gateway-transcription.v1, [redacted]',
    );
    expect(Object.keys(listen!.query).some((k) => k.startsWith('mock_'))).toBe(false);
  });

  it('realtime: frame write → first transcript under 1.5 s (5 s slice)', async () => {
    const sliceStartMs = 8_000;
    const sliceEndMs = 13_000;
    const records = await pipeFixture(gateway('standup-short', sliceStartMs), {
      fixture: 'standup-short',
      speed: 'realtime',
      startMs: sliceStartMs,
      durationMs: sliceEndMs - sliceStartMs,
    });
    const latencies: number[] = [];
    for (const source of ['mic', 'system'] as const) {
      const rec = records[source];
      // (a) Speech onset → first segment showing it.
      for (const t of truth) {
        if (t.source !== source || t.startMs < sliceStartMs || t.startMs + 1_500 > sliceEndMs) {
          continue;
        }
        const written = rec.writes.find((w) => w.endUs / 1000 > t.startMs)!.at;
        const i = rec.segments.findIndex((s) => s.endMs > t.startMs);
        expect(i, `no transcript for "${t.text}"`).toBeGreaterThanOrEqual(0);
        latencies.push(rec.arrivals[i]! - written);
      }
      // (b) The audio through the partial's timestamp was written < 1.5 s before it arrived.
      rec.segments.forEach((s, i) => {
        if (s.isFinal) return;
        const written = rec.writes.find((w) => w.endUs / 1000 >= s.endMs)?.at;
        if (written !== undefined) latencies.push(rec.arrivals[i]! - written);
      });
      expect(interims(rec).length).toBeGreaterThan(0);
    }
    expect(latencies.length).toBeGreaterThan(3);
    expect(Math.max(...latencies)).toBeLessThan(1_500);
  }, 20_000);

  it('forced disconnect mid-stream: reconnects, replays, no lost or duplicate finals', async () => {
    const since = mocks.log.list().at(-1)?.id ?? 0;
    const records = await pipeFixture(
      gateway('standup-short', 0, { drop_after_ms: '9000', mock_session: 'drop-test' }),
      { fixture: 'standup-short' },
    );
    for (const source of ['mic', 'system'] as const) {
      const rec = records[source];
      expect(rec.statuses).toEqual(['connecting', 'open', 'reconnecting', 'open', 'closed']);
      expect(rec.errors).toMatchObject([{ code: 'connection', fatal: false }]);
      expect(finalText(rec)).toBe(truthText(truth, source));
      const fs = finals(rec);
      for (let i = 1; i < fs.length; i++) {
        expect(fs[i]!.startMs).toBeGreaterThanOrEqual(fs[i - 1]!.endMs - 1);
      }
      const dials = upgrades(since, { mock_channel: source, mock_session: 'drop-test' });
      expect(dials).toHaveLength(2);
      // The second connection resumed from the last finalized audio, not from 0 and not after the drop.
      const resumeMs = Number(dials[1]!.query.mock_offset_ms);
      expect(resumeMs).toBeGreaterThan(0);
      expect(resumeMs).toBeLessThanOrEqual(9_000);
    }
  });

  it('reports audio that fell out of a too-small replay buffer', async () => {
    const records = await pipeFixture(
      gateway(
        'standup-short',
        0,
        { drop_after_ms: '9000', mock_session: 'overflow-test' },
        { replayBufferMs: 1_000, reconnect: { initialDelayMs: 300, maxDelayMs: 300 } },
      ),
      { fixture: 'standup-short' },
    );
    const overflow = records.mic.errors.find((e) => e.code === 'replay_overflow');
    expect(overflow).toMatchObject({ fatal: false });
    expect(overflow!.lostFromMs).toBeLessThanOrEqual(9_000);
    expect(overflow!.lostToMs).toBeGreaterThan(overflow!.lostFromMs!);
  });
});
