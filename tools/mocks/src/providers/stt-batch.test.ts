import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../app.ts';
import { startMocks, type RunningMocks } from '../server.ts';
import standupShort from '../../../../fixtures/audio/standup-short.segments.json' with { type: 'json' };
import { fixtureWords } from './stt.ts';

interface BatchJson {
  text: string;
  durationInSeconds: number;
  segments: { text: string; startSecond: number; endSecond: number }[];
}

const RATE = 16_000;

/** 16-bit PCM mono WAV of `ms` of audio; `speech` spans get a loud tone (the VAD's "speech"). */
function wav(ms: number, speech: { startMs: number; endMs: number }[] = []): Uint8Array {
  const n = Math.round((ms * RATE) / 1000);
  const out = new Uint8Array(44 + n * 2);
  const view = new DataView(out.buffer);
  const tag = (at: number, s: string) =>
    [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, n * 2, true);
  for (const { startMs, endMs } of speech) {
    for (let i = Math.round((startMs * RATE) / 1000); i < Math.round((endMs * RATE) / 1000); i++) {
      view.setInt16(44 + i * 2, Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / RATE)), true);
    }
  }
  return out;
}

const path = '/stt/transcription-model';
const headers = { 'ai-model-id': 'elevenlabs/scribe-v2', 'content-type': 'application/json' };
const input = (audio: Uint8Array) =>
  JSON.stringify({ audio: Buffer.from(audio).toString('base64'), mediaType: 'audio/wav' });
const batch = (query: string, audio: Uint8Array) =>
  createApp().app.request(`${path}?${query}`, { method: 'POST', headers, body: input(audio) });

describe('STT mock batch transcription', () => {
  it('returns fixture words on the audio chunk clock', async () => {
    const res = await batch(
      'mock_fixture=standup-short&mock_channel=mic&mock_offset_ms=5000',
      wav(10_000),
    );
    expect(res.status).toBe(200);
    const result = (await res.json()) as BatchJson;
    expect(result.durationInSeconds).toBe(10);
    const expected = fixtureWords(standupShort, 'mic').filter(
      (w) => w.centerMs >= 5000 && w.centerMs < 15000,
    );
    expect(expected.length).toBeGreaterThan(0);
    expect(result.segments.map(({ text }) => text)).toEqual(expected.map((w) => w.punctuated));
    expect(result.segments[0]?.startSecond).toBeCloseTo(
      Math.max(0, expected[0]!.startMs - 5000) / 1000,
      2,
    );
  });

  it('puts corpus words within detected speech and returns no segments for silence', async () => {
    const speech = [
      { startMs: 1000, endMs: 3000 },
      { startMs: 6000, endMs: 7000 },
    ];
    const res = await batch('', wav(9000, speech));
    const { segments } = (await res.json()) as BatchJson;
    expect(segments).toHaveLength(7);
    expect(segments.map(({ text }) => text).join(' ')).toMatch(/^Let us start with a/);
    for (const { startSecond, endSecond } of segments) {
      const mid = (startSecond + endSecond) * 500;
      expect(speech.some((s) => mid >= s.startMs && mid <= s.endMs)).toBe(true);
    }
    expect(await (await batch('', wav(500))).json()).toMatchObject({ segments: [] });
  });

  it('rejects invalid audio, unknown fixtures, and scripted quota errors', async () => {
    expect((await batch('', new Uint8Array(100))).status).toBe(400);
    expect((await batch('mock_fixture=missing&mock_channel=mic', wav(500))).status).toBe(400);
    expect((await batch('reject_status=429', wav(500))).status).toBe(429);
  });
});

describe('STT mock outage', () => {
  let running: RunningMocks | undefined;
  afterEach(async () => {
    await running?.close();
    running = undefined;
  });

  it('drops live sockets and refuses grants, upgrades and batches until reset', async () => {
    const m = (running = await startMocks());
    const model = 'elevenlabs/scribe-v2-realtime';
    const grant = () =>
      fetch(`${m.url}/v1/realtime/client-secrets`, {
        method: 'POST',
        headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
        body: JSON.stringify({ model, routeKind: 'transcription' }),
      });
    const { token } = (await (await grant()).json()) as { token: string };
    const wsUrl = `${m.url.replace(/^http/, 'ws')}${path}?ai-model-id=${model}`;
    const protocols = ['ai-gateway-transcription.v1', `ai-gateway-auth.${token}`];
    const ws = new WebSocket(wsUrl, protocols);
    await new Promise<void>((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
    });
    const closed = new Promise<number>((resolve) => ws.on('close', resolve));
    const outage = await fetch(`${m.url}/stt/_mock/outage`, {
      method: 'POST',
      body: '{"down":true}',
    });
    expect(await outage.json()).toEqual({ down: true });
    expect(await closed).toBe(1006);
    expect((await grant()).status).toBe(503);
    const rejected = new WebSocket(wsUrl, protocols);
    expect(
      await new Promise<number | undefined>((resolve, reject) => {
        rejected.on('unexpected-response', (_req, res) => {
          res.resume();
          resolve(res.statusCode);
        });
        rejected.on('error', reject);
      }),
    ).toBe(503);
    const transcribe = () =>
      fetch(m.url + path, { method: 'POST', headers, body: input(wav(500)) });
    expect((await transcribe()).status).toBe(503);
    await fetch(`${m.url}/_reset?provider=stt`, { method: 'POST' });
    expect((await grant()).status).toBe(200);
    expect((await transcribe()).status).toBe(200);
  });
});
