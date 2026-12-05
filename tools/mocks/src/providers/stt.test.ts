import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startMocks, type RunningMocks } from '../server.ts';
import standupShort from '../../../../fixtures/audio/standup-short.segments.json' with { type: 'json' };
import { fixtureWords } from './stt.ts';

import { setTimeout as delay } from 'node:timers/promises';

const MODEL = 'elevenlabs/scribe-v2-realtime';
const GRANT = '/v1/realtime/client-secrets';
const PROTOCOL = 'ai-gateway-transcription.v1';
const START = JSON.stringify({
  type: 'transcription-stream.start',
  inputAudioFormat: { type: 'audio/pcm', rate: 16_000 },
});
const DONE = JSON.stringify({ type: 'transcription-stream.audio-done' });

interface Word {
  text: string;
  start: number;
  end: number;
}
interface ServerMessage {
  type: string;
  text?: string;
  durationInSeconds?: number;
  rawValue?: { words?: Word[] };
}

let running: RunningMocks | undefined;
afterEach(async () => {
  await running?.close();
  running = undefined;
});

function mint(m: RunningMocks, expiresIn = 60) {
  return fetch(m.url + GRANT, {
    method: 'POST',
    headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, routeKind: 'transcription', expiresIn }),
  });
}

async function token(m: RunningMocks) {
  const body = (await (await mint(m)).json()) as { token: string };
  return body.token;
}

function connect(m: RunningMocks, q: string, key?: string, start = START) {
  const url = `${m.url.replace(/^http/, 'ws')}/stt/transcription-model?${q}`;
  return new Promise<{ ws: WebSocket; messages: ServerMessage[]; closed: Promise<number> }>(
    (resolve, reject) => {
      const ws = new WebSocket(url, key ? [PROTOCOL, `ai-gateway-auth.${key}`] : [PROTOCOL]);
      const messages: ServerMessage[] = [];
      const closed = new Promise<number>((done) => ws.on('close', done));
      ws.on('message', (data) => messages.push(JSON.parse(data.toString()) as ServerMessage));
      ws.on('open', () => {
        ws.send(start);
        resolve({ ws, messages, closed });
      });
      ws.on('unexpected-response', (_req, res) => {
        res.resume();
        reject(Object.assign(new Error(`status ${res.statusCode}`), { status: res.statusCode }));
      });
      ws.on('error', reject);
    },
  );
}
const query = `ai-model-id=${MODEL}`;

/** 16 kHz mono PCM: silence (tiny noise) and tone sections, in ms. */
function synth(parts: { ms: number; tone: boolean }[]): Buffer {
  const total = parts.reduce((n, p) => n + p.ms * 16, 0);
  const buf = Buffer.alloc(total * 2);
  let i = 0;
  for (const p of parts) {
    for (let k = 0; k < p.ms * 16; k++, i++) {
      const v = p.tone ? Math.round(6000 * Math.sin((2 * Math.PI * 220 * i) / 16000)) : (i % 7) - 3;
      buf.writeInt16LE(v, i * 2);
    }
  }
  return buf;
}

function sendChunked(ws: WebSocket, pcm: Buffer, chunkMs = 100): void {
  const bytes = chunkMs * 32;
  for (let o = 0; o < pcm.length; o += bytes) ws.send(pcm.subarray(o, o + bytes));
}

async function wavChannel(name: string, channel: 0 | 1): Promise<Buffer> {
  const buf = await readFile(new URL(`../../../../fixtures/audio/${name}.wav`, import.meta.url));
  let off = 12;
  while (off < buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'data') {
      const data = buf.subarray(off + 8, off + 8 + size);
      const out = Buffer.alloc(data.length / 2);
      for (let i = 0; i < out.length / 2; i++) {
        out.writeInt16LE(data.readInt16LE((i * 2 + channel) * 2), i * 2);
      }
      return out;
    }
    off += 8 + size + (size & 1);
  }
  throw new Error('no data chunk');
}

describe('AI Gateway STT mock', () => {
  it('mints a model-scoped grant, validates TTL, and rejects expired grants', async () => {
    const m = (running = await startMocks());
    const now = Math.floor(Date.now() / 1000);
    const res = await mint(m, 1);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string; expiresAt: number };
    expect(body.token).toMatch(/^mock-stt-/);
    expect(body.expiresAt).toBeGreaterThanOrEqual(now + 1);
    expect((await mint(m, 301)).status).toBe(400);
    await delay(1050);
    await expect(connect(m, query, body.token)).rejects.toMatchObject({ status: 401 });
  });

  it('requires a fresh grant and redacts it in the upgrade log', async () => {
    const m = (running = await startMocks());
    await expect(connect(m, query)).rejects.toMatchObject({ status: 401 });
    await expect(connect(m, query, 'forged')).rejects.toMatchObject({ status: 401 });
    const key = await token(m);
    const stream = await connect(m, query, key);
    expect(stream.ws.protocol).toBe(PROTOCOL);
    stream.ws.send(DONE);
    expect(await stream.closed).toBe(1000);
    await expect(connect(m, query, key)).rejects.toMatchObject({ status: 401 });
    const logged = m.log.list({ provider: 'stt' }).find((r) => r.status === 101);
    expect(logged?.headers['sec-websocket-protocol']).toBe(`${PROTOCOL}, [redacted]`);
  });

  it('validates the model and audio format, and supports simulated handshake refusals', async () => {
    const m = (running = await startMocks());
    await expect(connect(m, 'ai-model-id=unknown')).rejects.toMatchObject({ status: 400 });
    for (const status of [402, 429]) {
      await expect(connect(m, `${query}&reject_status=${status}`)).rejects.toMatchObject({
        status,
      });
    }
    const stream = await connect(m, query, await token(m), START.replace('16000', '100'));
    expect(await stream.closed).toBe(1002);
  });

  it('streams partials and timestamped finals, then flushes on audio-done', async () => {
    const m = (running = await startMocks());
    const stream = await connect(m, query, await token(m));
    sendChunked(
      stream.ws,
      synth([
        { ms: 1000, tone: false },
        { ms: 2000, tone: true },
      ]),
    );
    stream.ws.send(DONE);
    expect(await stream.closed).toBe(1000);
    expect(stream.messages.some(({ type }) => type === 'transcript-partial')).toBe(true);
    const words = stream.messages.find(({ type }) => type === 'raw')?.rawValue?.words;
    expect(words?.map(({ text }) => text).join(' ')).toMatch(/^Let us start with/);
    expect(words?.[0]?.start).toBeGreaterThanOrEqual(1);
    expect(words?.at(-1)?.end).toBeLessThanOrEqual(3);
    expect(stream.messages.at(-1)).toMatchObject({ type: 'finish', durationInSeconds: 3 });
  });

  it('delays responses, drops only the requested connections, and closes when idle', async () => {
    const m = (running = await startMocks());
    const scenario = `${query}&drop_after_ms=200&mock_session=replay`;
    const first = await connect(m, scenario, await token(m));
    sendChunked(first.ws, synth([{ ms: 500, tone: true }]));
    expect(await first.closed).toBe(1006);
    const key = await token(m);
    const t0 = performance.now();
    const second = await connect(m, scenario + '&mock_offset_ms=200', key);
    sendChunked(second.ws, synth([{ ms: 500, tone: true }]));
    second.ws.send(DONE);
    expect(await second.closed).toBe(1000);
    const delayed = await connect(m, `${query}&latency_ms=200`, await token(m));
    delayed.ws.send(DONE);
    expect(await delayed.closed).toBe(1000);
    expect(performance.now() - t0).toBeGreaterThanOrEqual(190);
    const idle = await connect(m, `${query}&mock_idle_timeout_ms=80`, await token(m));
    expect(await idle.closed).toBe(1011);
  });

  it('transcribes fixture words on the socket clock after reconnect', async () => {
    const m = (running = await startMocks());
    const offsetMs = 16_000;
    const pcm = await wavChannel('standup-short', 0);
    const stream = await connect(
      m,
      `${query}&mock_fixture=standup-short&mock_channel=mic&mock_offset_ms=${offsetMs}`,
      await token(m),
    );
    sendChunked(stream.ws, pcm.subarray(offsetMs * 32));
    stream.ws.send(DONE);
    expect(await stream.closed).toBe(1000);
    const expected = fixtureWords(standupShort, 'mic').filter((w) => w.centerMs >= offsetMs);
    const words = stream.messages.flatMap((part) => part.rawValue?.words ?? []);
    expect(words.map((w) => w.text)).toEqual(expected.map((w) => w.punctuated));
    expect(words[0]?.start).toBeCloseTo((expected[0]!.startMs - offsetMs) / 1000, 2);
  });
});
