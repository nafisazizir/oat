import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Hono } from 'hono';
import { WebSocket, type RawData } from 'ws';
import oneOnOne from '../../../../fixtures/audio/one-on-one.segments.json' with { type: 'json' };
import silenceGap from '../../../../fixtures/audio/silence-gap.segments.json' with { type: 'json' };
import standupShort from '../../../../fixtures/audio/standup-short.segments.json' with { type: 'json' };
import type { MockProvider, MockUpgradeRejection } from '../provider.ts';

/**
 * AI Gateway STT mock: model-scoped single-use websocket grants, streaming PCM transcription, and
 * pre-recorded WAV transcription. Speech comes from an energy VAD and deterministic vocabulary, or
 * a fixture's ground truth if `mock_fixture` and `mock_channel` are set. Test-only query options:
 * `mock_offset_ms`, `drop_after_ms`, `drop_times`, `mock_session`, `latency_ms`, `reject_status`,
 * and `mock_idle_timeout_ms`. The outage switch drops active sockets and rejects requests.
 */

/** RMS above this (≈ −40 dBFS) counts as speech. Fixture noise floor is ≈ 10, speech is in the thousands. */
const SPEECH_RMS = 300;
const WINDOW_MS = 20;
const INTERIM_EVERY_MS = 500;
const MAX_CHUNK_MS = 8_000;
const SILENCE_FINAL_MS = 3_000;
/** Interim results (usually empty) during silence, so a flowing stream never looks stalled. */
const SILENCE_INTERIM_MS = 1_000;
const DEFAULT_ENDPOINTING_MS = 300;
const DEFAULT_IDLE_TIMEOUT_MS = 10_000;
/** Corpus mode: one word every this many ms of speech. */
const CORPUS_WORD_MS = 400;

interface GroundTruthSegment {
  source: string;
  startMs: number;
  endMs: number;
  text: string;
}

/** Fixture ground truth bundled into the mock (also in the container image, see Dockerfile). */
const FIXTURES: Record<string, GroundTruthSegment[]> = {
  'one-on-one': oneOnOne,
  'silence-gap': silenceGap,
  'standup-short': standupShort,
};

/** Our own filler sentences for corpus mode (no fixture). Deterministic: every socket starts at sentence 0. */
const CORPUS = [
  'Let us start with a quick update on the project.',
  'The new build went out yesterday and looks stable so far.',
  'We still need to agree on the timeline for the next release.',
  'I can take the action item to follow up with the design team.',
  'Does anyone have questions before we move on?',
  'The numbers from last week are better than we expected.',
  'Let us pick this up again on Thursday.',
];
const CORPUS_TOKENS = CORPUS.join(' ').split(/\s+/);

interface MockWord {
  /** Recording-clock ms (socket ms + offset). */
  startMs: number;
  endMs: number;
  centerMs: number;
  punctuated: string;
}

/** Spread a segment's words over its time span, weighted by token length. */
export function fixtureWords(segments: readonly GroundTruthSegment[], channel: string): MockWord[] {
  const words: MockWord[] = [];
  for (const seg of segments
    .filter((s) => s.source === channel)
    .sort((a, b) => a.startMs - b.startMs)) {
    const tokens = seg.text.split(/\s+/).filter(Boolean);
    const weights = tokens.map((t) => t.length + 1);
    const total = weights.reduce((a, b) => a + b, 0);
    let t = seg.startMs;
    tokens.forEach((token, i) => {
      const len = ((seg.endMs - seg.startMs) * weights[i]!) / total;
      words.push({ startMs: t, endMs: t + len, centerMs: t + len / 2, punctuated: token });
      t += len;
    });
  }
  return words;
}

const LIVE_MODEL = 'elevenlabs/scribe-v2-realtime';
const BATCH_MODEL = 'elevenlabs/scribe-v2';
const WS_PROTOCOL = 'ai-gateway-transcription.v1';
const AUTH_PREFIX = 'ai-gateway-auth.';

function sessionToken(request: IncomingMessage): string | undefined {
  const protocols = (request.headers['sec-websocket-protocol'] ?? '')
    .split(',')
    .map((p) => p.trim());
  if (protocols[0] !== WS_PROTOCOL) return;
  return protocols.find((p) => p.startsWith(AUTH_PREFIX))?.slice(AUTH_PREFIX.length);
}

function numberParam(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : Number.NaN;
}

interface ListenConfig {
  sampleRate: number;
  /** Silence that ends a speech region. */
  endpointingMs: number;
  fixtureWords?: MockWord[];
  offsetMs: number;
  latencyMs: number;
  dropAfterMs?: number;
  idleTimeoutMs: number;
}

function badRequest(message: string): MockUpgradeRejection {
  return { status: 400, body: { err_code: 'Bad Request', err_msg: message } };
}

/** Validates the listen query; returns the config or a 400. */
function parseListenQuery(url: URL, rate: unknown): ListenConfig | MockUpgradeRejection {
  const q = url.searchParams;
  if (typeof rate !== 'number' || !Number.isInteger(rate) || rate < 8000) {
    return badRequest('PCM sample rate must be an integer ≥ 8000');
  }
  let words: MockWord[] | undefined;
  const fixture = q.get('mock_fixture');
  if (fixture !== null) {
    const segments = FIXTURES[fixture];
    const channel = q.get('mock_channel');
    if (!segments) return badRequest(`unknown mock_fixture "${fixture}"`);
    if (channel !== 'mic' && channel !== 'system') {
      return badRequest('mock_channel must be mic or system');
    }
    words = fixtureWords(segments, channel);
  }

  const nums: Record<string, number | undefined> = {};
  for (const name of ['mock_offset_ms', 'latency_ms', 'drop_after_ms', 'mock_idle_timeout_ms']) {
    const n = numberParam(url, name);
    if (Number.isNaN(n) || (n !== undefined && n < 0)) return badRequest(`${name} must be ≥ 0`);
    nums[name] = n;
  }

  return {
    sampleRate: rate,
    endpointingMs: DEFAULT_ENDPOINTING_MS,
    fixtureWords: words,
    offsetMs: nums.mock_offset_ms ?? 0,
    latencyMs: nums.latency_ms ?? 0,
    dropAfterMs: nums.drop_after_ms,
    idleTimeoutMs: nums.mock_idle_timeout_ms ?? DEFAULT_IDLE_TIMEOUT_MS,
  };
}

/** One streaming session. Audio time starts at its first sample. */
class ListenSession {
  readonly #socket: WebSocket;
  readonly #config: ListenConfig;
  readonly #shouldDrop: () => boolean;
  readonly #windowSamples: number;

  #remainder: Buffer = Buffer.alloc(0);
  #samples = 0; // processed
  #inSpeech = false;
  #silenceMs = 0;
  #finalizedUntilMs = 0;
  #lastInterimMs = 0;
  #closing = false;
  #idleTimer: NodeJS.Timeout | undefined;

  /** Words not yet finalized, in time order (fixture: precomputed; corpus: appended while speech goes on). */
  #words: MockWord[] = [];
  #corpusIndex = 0;
  #corpusNextCenterMs = 0;
  #speechStartMs = 0;
  #wordsInRegion = 0;

  constructor(socket: WebSocket, config: ListenConfig, shouldDrop: () => boolean) {
    this.#socket = socket;
    this.#config = config;
    this.#shouldDrop = shouldDrop;
    this.#windowSamples = Math.round((config.sampleRate * WINDOW_MS) / 1000);
    if (config.fixtureWords) {
      // Words before this socket's first sample were handled by an earlier connection.
      this.#words = config.fixtureWords.filter((w) => w.centerMs >= config.offsetMs);
    }
    socket.on('message', (data, isBinary) => this.#onMessage(data, isBinary));
    socket.on('close', () => clearTimeout(this.#idleTimer));
    socket.on('error', () => undefined);
    this.#touch();
  }

  get #cursorMs(): number {
    return (this.#samples / this.#config.sampleRate) * 1000;
  }

  #touch(): void {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => {
      this.#closing = true;
      this.#later(() => this.#socket.close(1011, 'NET-0001: no audio within the timeout window'));
    }, this.#config.idleTimeoutMs);
  }

  #onMessage(data: RawData, isBinary: boolean): void {
    if (this.#closing) return;
    this.#touch();
    const bytes = Array.isArray(data)
      ? Buffer.concat(data)
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data);
    if (isBinary) {
      this.#onAudio(bytes);
      return;
    }
    let message: { type?: unknown };
    try {
      message = JSON.parse(bytes.toString('utf8')) as { type?: unknown };
    } catch {
      this.#socket.close(1002, 'invalid frame');
      return;
    }
    if (message.type === 'transcription-stream.audio-done') this.#closeStream();
    else this.#socket.close(1002, 'unexpected frame');
  }

  #onAudio(bytes: Buffer): void {
    let buf = this.#remainder.length ? Buffer.concat([this.#remainder, bytes]) : bytes;
    const windowBytes = this.#windowSamples * 2;
    let offset = 0;
    while (buf.length - offset >= windowBytes) {
      let sum = 0;
      for (let i = 0; i < this.#windowSamples; i++) {
        const v = buf.readInt16LE(offset + i * 2);
        sum += v * v;
      }
      offset += windowBytes;
      this.#samples += this.#windowSamples;
      this.#onWindow(Math.sqrt(sum / this.#windowSamples) > SPEECH_RMS);
      if (this.#closing) return;
    }
    buf = buf.subarray(offset);
    this.#remainder = Buffer.from(buf);
  }

  #onWindow(speech: boolean): void {
    const now = this.#cursorMs;
    if (speech) {
      if (!this.#inSpeech) {
        this.#inSpeech = true;
        this.#speechStartMs = now - WINDOW_MS;
        this.#wordsInRegion = 0;
        this.#corpusNextCenterMs = this.#speechStartMs + CORPUS_WORD_MS / 2;
      }
      this.#silenceMs = 0;
    } else if (this.#inSpeech) {
      this.#silenceMs += WINDOW_MS;
    }

    if (!this.#config.fixtureWords && this.#inSpeech) {
      while (this.#corpusNextCenterMs <= now - this.#silenceMs) {
        this.#addCorpusWord(this.#corpusNextCenterMs);
        this.#corpusNextCenterMs += CORPUS_WORD_MS;
      }
    }

    if (this.#inSpeech && this.#silenceMs >= this.#config.endpointingMs) {
      this.#inSpeech = false;
      if (!this.#config.fixtureWords && this.#wordsInRegion === 0) {
        this.#addCorpusWord((this.#speechStartMs + now - this.#silenceMs) / 2);
      }
      this.#finalize();
    } else if (this.#inSpeech && now - this.#finalizedUntilMs >= MAX_CHUNK_MS) {
      this.#finalize();
    } else if (!this.#inSpeech && now - this.#finalizedUntilMs >= SILENCE_FINAL_MS) {
      this.#finalize();
    } else if (this.#inSpeech && now - this.#lastInterimMs >= INTERIM_EVERY_MS) {
      this.#lastInterimMs = now;
      const words = this.#wordsUpTo(now);
      if (words.length > 0) this.#sendPartial(words);
    } else if (!this.#inSpeech && now - this.#lastInterimMs >= SILENCE_INTERIM_MS) {
      // (Usually empty) interim updates during silence.
      this.#lastInterimMs = now;
      this.#sendPartial(this.#wordsUpTo(now));
    }

    if (
      this.#config.dropAfterMs !== undefined &&
      now >= this.#config.dropAfterMs &&
      this.#shouldDrop()
    ) {
      this.#closing = true;
      this.#socket.terminate();
    }
  }

  #addCorpusWord(socketCenterMs: number): void {
    const token = CORPUS_TOKENS[this.#corpusIndex++ % CORPUS_TOKENS.length]!;
    const center = socketCenterMs + this.#config.offsetMs;
    const half = CORPUS_WORD_MS * 0.4;
    this.#words.push({
      startMs: center - half,
      endMs: center + half,
      centerMs: center,
      punctuated: token,
    });
    this.#wordsInRegion++;
  }

  /** Pending words whose centre has been heard. */
  #wordsUpTo(socketMs: number): MockWord[] {
    const limit = socketMs + this.#config.offsetMs;
    let n = 0;
    while (n < this.#words.length && this.#words[n]!.centerMs <= limit) n++;
    return this.#words.slice(0, n);
  }

  #sendPartial(words: MockWord[]): void {
    this.#send({
      type: 'transcript-partial',
      text: words.map((w) => w.punctuated).join(' '),
      durationInSeconds: this.#cursorMs / 1000,
    });
  }

  #finalize(): void {
    const now = this.#cursorMs;
    const words = this.#wordsUpTo(now);
    if (now <= this.#finalizedUntilMs && words.length === 0) return;
    this.#words = this.#words.slice(words.length);
    this.#finalizedUntilMs = now;
    this.#lastInterimMs = now;
    const text = words.map((w) => w.punctuated).join(' ');
    if (!text) {
      this.#send({ type: 'transcript-final', text: '', endSecond: now / 1000 });
      return;
    }
    const toSocketSecond = (recMs: number) =>
      Math.round(Math.max(0, recMs - this.#config.offsetMs)) / 1000;
    this.#send({ type: 'transcript-final', text });
    this.#send({
      type: 'raw',
      rawValue: {
        message_type: 'committed_transcript_with_timestamps',
        text,
        words: words.map((w) => ({
          type: 'word',
          text: w.punctuated,
          start: toSocketSecond(w.startMs),
          end: toSocketSecond(w.endMs),
        })),
      },
    });
  }

  #closeStream(): void {
    // Flush a trailing partial window as if it were complete audio.
    if (this.#remainder.length >= 2) {
      this.#samples += Math.floor(this.#remainder.length / 2);
      this.#remainder = Buffer.alloc(0);
    }
    this.#inSpeech = false;
    this.#finalize();
    this.#closing = true;
    this.#send({
      type: 'finish',
      text: '',
      segments: [],
      durationInSeconds: this.#cursorMs / 1000,
    });
    this.#later(() => this.#socket.close(1000));
  }

  #send(message: unknown): void {
    const json = JSON.stringify(message);
    this.#later(() => {
      if (this.#socket.readyState === WebSocket.OPEN) this.#socket.send(json);
    });
  }

  /** Runs now, or after `latency_ms` (timers with equal delay fire in order, so ordering holds). */
  #later(fn: () => void): void {
    if (this.#config.latencyMs > 0) setTimeout(fn, this.#config.latencyMs);
    else fn();
  }
}

export function sttProvider(): MockProvider {
  /** Granted token → expiry (epoch ms). */
  const tokens = new Map<string, number>();
  /** `POST /_mock/outage`: everything answers 503 while set. */
  let down = false;
  const sockets = new Set<WebSocket>();
  /** Drop scenario key → how many connections were dropped. */
  const drops = new Map<string, number>();
  const app = new Hono();

  app.post('/client-secrets', async (c) => {
    if (down) return c.json(outage.body ?? {}, 503);
    if (!c.req.header('authorization')?.startsWith('Bearer ')) {
      return c.json({ error: 'missing Gateway credentials' }, 401);
    }
    const input = (await c.req.json().catch(() => null)) as {
      model?: string;
      routeKind?: string;
      expiresIn?: number;
    } | null;
    if (input?.model !== LIVE_MODEL || input.routeKind !== 'transcription') {
      return c.json({ error: 'invalid transcription model' }, 400);
    }
    const ttl = input.expiresIn ?? 60;
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > 300)
      return c.json({ error: 'invalid expiry' }, 400);
    const token = `mock-stt-${randomUUID()}`;
    const t = Date.now();
    for (const [old, expires] of tokens) if (expires < t) tokens.delete(old);
    const expiry = t + ttl * 1000;
    tokens.set(token, expiry);
    return c.json({ token, expiresAt: Math.floor(expiry / 1000) });
  });

  const unauthorized = (message: string): MockUpgradeRejection => ({
    status: 401,
    body: { err_code: 'INVALID_AUTH', err_msg: message },
  });
  const outage: MockUpgradeRejection = {
    status: 503,
    body: { err_code: 'MOCK_OUTAGE', err_msg: 'mock: STT is down (/_mock/outage)' },
  };

  function checkRequest(url: URL): MockUpgradeRejection | undefined {
    if (down) return outage;
    const status = Number(url.searchParams.get('reject_status'));
    if (Number.isInteger(status) && status >= 400 && status <= 599) {
      return { status, body: { error: `mock: reject_status=${status}` } };
    }
  }

  app.post('/_mock/outage', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { down?: unknown } | null;
    if (typeof body?.down !== 'boolean') {
      return c.json({ err_code: 'Bad Request', err_msg: 'body must be {"down": boolean}' }, 400);
    }
    down = body.down;
    if (down) for (const socket of sockets) socket.terminate();
    return c.json({ down });
  });

  app.post('/transcription-model', async (c) => {
    const url = new URL(c.req.url);
    const rejected = checkRequest(url);
    if (rejected) return c.json(rejected.body ?? {}, rejected.status as 503);
    if (c.req.header('ai-model-id') !== BATCH_MODEL) return c.json({ error: 'invalid model' }, 400);
    const input = (await c.req.json().catch(() => null)) as {
      audio?: string;
      mediaType?: string;
    } | null;
    if (typeof input?.audio !== 'string' || input.mediaType !== 'audio/wav')
      return c.json({ error: 'expected WAV' }, 400);
    const result = transcribeBatch(url, Buffer.from(input.audio, 'base64'));
    if (!result.ok) return c.json(result.rejection.body ?? {}, result.rejection.status as 400);
    const latency = numberParam(url, 'latency_ms');
    if (latency !== undefined && latency > 0)
      await new Promise((resolve) => setTimeout(resolve, latency));
    return c.json(result.json);
  });

  return {
    name: 'stt',
    description: 'AI Gateway streaming and batch transcription with single-use live tokens.',
    app,
    websockets: [
      {
        path: '/transcription-model',
        verify(request, url) {
          const rejected = checkRequest(url);
          if (rejected) return rejected;
          if (url.searchParams.get('ai-model-id') !== LIVE_MODEL) {
            return badRequest('invalid transcription model');
          }
          const token = sessionToken(request);
          if (!token) return unauthorized('missing transcription token');
          const expiry = tokens.get(token);
          if (expiry === undefined || expiry < Date.now()) {
            return unauthorized('unknown, expired, or previously used token');
          }
          tokens.delete(token);
          return undefined;
        },
        handle(socket, _request, url) {
          sockets.add(socket);
          socket.on('close', () => sockets.delete(socket));
          socket.once('message', (data, isBinary) => {
            let start: { type?: unknown; inputAudioFormat?: { type?: unknown; rate?: unknown } };
            try {
              start = JSON.parse(String(data));
            } catch {
              socket.close(1002, 'invalid start frame');
              return;
            }
            if (
              isBinary ||
              start?.type !== 'transcription-stream.start' ||
              start.inputAudioFormat?.type !== 'audio/pcm'
            ) {
              socket.close(1002, 'expected transcription start frame');
              return;
            }
            const config = parseListenQuery(url, start.inputAudioFormat.rate);
            if ('status' in config) {
              socket.close(1002, 'invalid session config');
              return;
            }
            const key = [...url.searchParams]
              .filter(([k]) => k !== 'mock_offset_ms')
              .sort()
              .join('&');
            new ListenSession(socket, config, () => {
              const done = drops.get(key) ?? 0;
              if (done >= Number(url.searchParams.get('drop_times') ?? 1)) return false;
              drops.set(key, done + 1);
              return true;
            });
            socket.send(JSON.stringify({ type: 'stream-start', warnings: [] }));
          });
        },
      },
    ],
    reset: () => {
      tokens.clear();
      drops.clear();
      down = false;
    },
  };
}

// --- pre-recorded (batch) ------------------------------------------------------------------------------

/** Silence shorter than this inside speech doesn't end a speech region (batch VAD). */
const BATCH_MERGE_GAP_MS = 300;

/** 16-bit PCM WAV → first channel (minimal RIFF reader: `fmt ` + `data`, other chunks skipped). */
function decodeWavPcm(bytes: Uint8Array): { pcm: Int16Array; sampleRate: number } | string {
  if (bytes.length < 12) return 'not a WAV file';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return 'not a WAV file';
  let format: { channels: number; sampleRate: number; bits: number; code: number } | undefined;
  let p = 12;
  while (p + 8 <= bytes.length) {
    const id = tag(p);
    const size = view.getUint32(p + 4, true);
    const body = p + 8;
    if (id === 'fmt ' && size >= 16) {
      format = {
        code: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      if (!format) return 'WAV data before fmt';
      if (format.code !== 1 || format.bits !== 16 || format.channels < 1) {
        return 'mock supports 16-bit PCM WAV only';
      }
      const end = Math.min(bytes.length, body + size);
      const frames = Math.floor((end - body) / (2 * format.channels));
      const pcm = new Int16Array(frames);
      for (let i = 0; i < frames; i++) pcm[i] = view.getInt16(body + i * 2 * format.channels, true);
      return { pcm, sampleRate: format.sampleRate };
    }
    p = body + size + (size % 2);
  }
  return 'WAV has no data chunk';
}

/** Speech regions (ms from the start) by the same energy VAD as the live socket. */
export function speechRegions(
  pcm: Int16Array,
  sampleRate: number,
): { startMs: number; endMs: number }[] {
  const window = Math.round((sampleRate * WINDOW_MS) / 1000);
  const regions: { startMs: number; endMs: number }[] = [];
  for (let i = 0; i + window <= pcm.length; i += window) {
    let sum = 0;
    for (let j = i; j < i + window; j++) sum += pcm[j]! * pcm[j]!;
    if (Math.sqrt(sum / window) <= SPEECH_RMS) continue;
    const startMs = (i / sampleRate) * 1000;
    const endMs = startMs + WINDOW_MS;
    const last = regions.at(-1);
    if (last && startMs - last.endMs < BATCH_MERGE_GAP_MS) last.endMs = endMs;
    else regions.push({ startMs, endMs });
  }
  return regions;
}

type BatchOutcome =
  { ok: true; json: Record<string, unknown> } | { ok: false; rejection: MockUpgradeRejection };

function transcribeBatch(url: URL, body: Uint8Array): BatchOutcome {
  const fail = (message: string): BatchOutcome => ({ ok: false, rejection: badRequest(message) });
  const q = url.searchParams;
  const audio = decodeWavPcm(body);
  if (typeof audio === 'string') return fail(audio);
  const offset = numberParam(url, 'mock_offset_ms') ?? 0;
  if (Number.isNaN(offset) || offset < 0) return fail('mock_offset_ms must be ≥ 0');
  const durationMs = (audio.pcm.length / audio.sampleRate) * 1000;

  // Words on the clock of the body (ms from its first sample).
  let words: MockWord[];
  const fixture = q.get('mock_fixture');
  if (fixture !== null) {
    const segments = FIXTURES[fixture];
    const channel = q.get('mock_channel');
    if (!segments) return fail(`unknown mock_fixture "${fixture}"`);
    if (channel !== 'mic' && channel !== 'system')
      return fail('mock_channel must be mic or system');
    words = fixtureWords(segments, channel)
      .filter((w) => w.centerMs >= offset && w.centerMs < offset + durationMs)
      .map((w) => ({
        startMs: Math.max(0, w.startMs - offset),
        endMs: Math.min(durationMs, w.endMs - offset),
        centerMs: w.centerMs - offset,
        punctuated: w.punctuated,
      }));
  } else {
    words = [];
    let corpus = 0;
    for (const region of speechRegions(audio.pcm, audio.sampleRate)) {
      const count = Math.max(1, Math.floor((region.endMs - region.startMs) / CORPUS_WORD_MS));
      for (let i = 0; i < count; i++) {
        const center = region.startMs + CORPUS_WORD_MS * (i + 0.5);
        const half = CORPUS_WORD_MS * 0.4;
        words.push({
          startMs: Math.max(0, center - half),
          endMs: Math.min(durationMs, center + half),
          centerMs: center,
          punctuated: CORPUS_TOKENS[corpus++ % CORPUS_TOKENS.length]!,
        });
      }
    }
  }

  return {
    ok: true,
    json: {
      text: words.map((w) => w.punctuated).join(' '),
      durationInSeconds: durationMs / 1000,
      segments: words.map((w) => ({
        text: w.punctuated,
        startSecond: Math.round(w.startMs) / 1000,
        endSecond: Math.round(w.endMs) / 1000,
      })),
      warnings: [],
    },
  };
}
