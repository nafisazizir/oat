import { afterEach, describe, expect, it, vi } from 'vitest';

import { GatewaySttStream, type BrowserSocket } from './browser.ts';
import type { SttSegment } from './types.ts';

class Socket implements BrowserSocket {
  readyState = 0;
  bufferedAmount = 0;
  onopen: BrowserSocket['onopen'] = null;
  onmessage: BrowserSocket['onmessage'] = null;
  onerror: BrowserSocket['onerror'] = null;
  onclose: BrowserSocket['onclose'] = null;
  sent: (string | Uint8Array)[] = [];
  send(data: string | Uint8Array) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
    this.message({ type: 'stream-start' });
  }
  message(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  result(text: string, final: boolean, endSecond = 0.02) {
    this.message({
      type: final ? 'transcript-final' : 'transcript-partial',
      text,
      startSecond: 0,
      ...(final ? { endSecond } : { durationInSeconds: endSecond }),
    });
  }
  finish() {
    this.message({ type: 'finish' });
  }
}
const frame = (tUs = 0) => ({
  source: 'mic' as const,
  tUs,
  sampleRate: 16000,
  pcm: new Int16Array(320).fill(42),
});
afterEach(() => vi.useRealTimers());

describe('browser STT', () => {
  it('gives consecutive untimed finals distinct seek positions without advancing replay', async () => {
    vi.useFakeTimers();
    const socket = new Socket();
    const stream = new GatewaySttStream({
      source: 'mic',
      sampleRate: 16000,
      socket: () => socket,
      getToken: async () => ({
        listenUrl: 'ws://localhost/listen',
        accessToken: 'token',
        expiresIn: 60,
        keyterms: [],
      }),
    });
    const segments: SttSegment[] = [];
    stream.on('segment', (segment) => segments.push(segment));
    await vi.advanceTimersByTimeAsync(0);
    socket.open();
    for (let i = 0; i < 50; i++) stream.write(frame(i * 20_000));
    socket.result('Timed opening', true, 0.1);
    socket.message({
      type: 'transcript-partial',
      text: 'First utterance',
      startSecond: 0.14,
      durationInSeconds: 0.06,
    });
    socket.message({ type: 'transcript-final', text: 'First utterance' });
    socket.result('Second utterance', false, 0.4);
    socket.message({ type: 'transcript-final', text: 'Second utterance' });
    socket.message({
      type: 'raw',
      rawValue: { message_type: 'committed_transcript_with_timestamps', words: [] },
    });
    socket.message({ type: 'transcript-final', text: 'No partial' });
    expect(stream.committedMs).toBe(100);
    socket.message({
      type: 'transcript-final',
      text: 'Timed closing',
      startSecond: 0.5,
      endSecond: 0.6,
    });
    expect(segments.filter((s) => s.isFinal)).toEqual([
      expect.objectContaining({ text: 'Timed opening', startMs: 0, endMs: 100 }),
      expect.objectContaining({ text: 'First utterance', startMs: 140, endMs: 200 }),
      expect.objectContaining({ text: 'Second utterance', startMs: 200, endMs: 400 }),
      expect.objectContaining({ text: 'No partial', startMs: 400, endMs: 400 }),
      expect.objectContaining({ text: 'Timed closing', startMs: 500, endMs: 600 }),
    ]);
    expect(stream.committedMs).toBe(600);
    stream.close();
  });

  it('reconnects and drains unsent speech while finishing instead of silently resolving', async () => {
    vi.useFakeTimers();
    const sockets: Socket[] = [];
    const getToken = vi.fn(async () => ({
      listenUrl: 'ws://localhost/listen',
      accessToken: 'token',
      expiresIn: 60,
      keyterms: [],
    }));
    const stream = new GatewaySttStream({
      source: 'mic',
      sampleRate: 16000,
      getToken,
      socket: () => {
        const socket = new Socket();
        sockets.push(socket);
        return socket;
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.bufferedAmount = 600000;
    sockets[0]!.open();
    stream.write(frame(1001));
    let finished = false;
    const finish = stream.finish().then(() => {
      finished = true;
    });
    sockets[0]!.onclose?.();
    expect(stream.status).toBe('reconnecting');
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(getToken).toHaveBeenCalledTimes(2);
    sockets[1]!.open();
    expect(sockets[1]!.sent.filter((data) => data instanceof Uint8Array)).toHaveLength(1);
    expect(sockets[1]!.sent.at(-1)).toBe('{"type":"transcription-stream.audio-done"}');
    sockets[1]!.result('Recovered last words', true);
    sockets[1]!.finish();
    await finish;
    expect(stream.committedMs).toBe(21.001);
    expect(stream.status).toBe('closed');
  });
  it('trims finalized fractional-ms frames in integer microseconds before reconnecting', async () => {
    vi.useFakeTimers();
    const sockets: Socket[] = [];
    const stream = new GatewaySttStream({
      source: 'mic',
      sampleRate: 16000,
      getToken: async () => ({
        listenUrl: 'ws://localhost/listen',
        accessToken: 'token',
        expiresIn: 60,
        keyterms: [],
      }),
      socket: () => {
        const socket = new Socket();
        sockets.push(socket);
        return socket;
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.open();
    stream.write({ ...frame(1001), pcm: new Int16Array(2) });
    sockets[0]!.result('final', true, 2 / 16000);
    expect(stream.committedMs).toBe(1.126);
    sockets[0]!.onclose?.();
    await vi.advanceTimersByTimeAsync(1000);
    sockets[1]!.open();
    expect(sockets[1]!.sent.filter((data) => data instanceof Uint8Array)).toHaveLength(0);
    stream.write(frame(1126));
    const finish = stream.finish();
    sockets[1]!.finish();
    await finish;
    expect(stream.status).toBe('closed');
    await vi.advanceTimersByTimeAsync(30000);
    expect(sockets).toHaveLength(2);
  });

  it.each(['offline', 'backpressure'])(
    'bounds finish even with buffered frames and %s',
    async (failure) => {
      vi.useFakeTimers();
      const socket = new Socket();
      socket.bufferedAmount = 600000;
      const stream = new GatewaySttStream({
        source: 'mic',
        sampleRate: 16000,
        socket: () => socket,
        getToken: async () => {
          if (failure === 'offline') throw new Error('offline');
          return {
            listenUrl: 'ws://localhost/listen',
            accessToken: 'token',
            expiresIn: 60,
            keyterms: [],
          };
        },
      });
      const errors: string[] = [];
      stream.on('error', (error) => errors.push(error.message));
      stream.write(frame(1001));
      await vi.advanceTimersByTimeAsync(0);
      if (failure === 'backpressure') socket.open();
      const finish = stream.finish();
      expect(stream.finish()).toBe(finish);
      await vi.advanceTimersByTimeAsync(15001);
      await finish;
      expect(stream.status).toBe('closed');
      expect(errors.some((error) => error.includes('finalization timed out'))).toBe(true);
    },
  );
  it('reuses one id across interim updates and their final, allocating a new id only after finalization', async () => {
    vi.useFakeTimers();
    const socket = new Socket();
    const stream = new GatewaySttStream({
      source: 'mic',
      sampleRate: 16000,
      socket: () => socket,
      getToken: async () => ({
        listenUrl: 'ws://localhost/listen',
        accessToken: 'token',
        expiresIn: 60,
        keyterms: [],
      }),
    });
    const segments: SttSegment[] = [];
    stream.on('segment', (segment) => segments.push(segment));
    await vi.advanceTimersByTimeAsync(0);
    socket.open();
    stream.write(frame());
    socket.result('the', false, 0.01);
    socket.result('the project', false, 0.02);
    socket.result('the project', true, 0.02);
    expect(new Set(segments.map((s) => s.id)).size).toBe(1);
    stream.write(frame(20000));
    socket.result('Next utterance', false, 0.04);
    expect(segments.at(-1)!.id).not.toBe(segments[0]!.id);
    stream.close();
  });
  it('detects a stalled socket even when backpressure prevents sending captured frames', async () => {
    vi.useFakeTimers();
    const first = new Socket();
    first.bufferedAmount = 600000;
    const getToken = vi.fn(async () => ({
      listenUrl: 'ws://localhost/listen',
      accessToken: 'token',
      expiresIn: 60,
      keyterms: [],
    }));
    const socket = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockImplementation(() => new Socket());
    const stream = new GatewaySttStream({ source: 'mic', sampleRate: 16000, getToken, socket });
    const errors: string[] = [];
    stream.on('error', (error) => errors.push(error.message));
    await vi.advanceTimersByTimeAsync(0);
    first.open();
    for (let i = 0; i < 35; i++) {
      stream.write(frame(i * 20000));
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(errors).toContain('STT stopped responding; reconnecting with buffered audio.');
    expect(getToken.mock.calls.length).toBeGreaterThan(1);
    stream.close();
  });

  it('paces a long replay under socket backpressure before sending CloseStream', async () => {
    vi.useFakeTimers();
    const socket = new Socket();
    socket.bufferedAmount = 600000;
    const stream = new GatewaySttStream({
      source: 'mic',
      sampleRate: 16000,
      socket: () => socket,
      getToken: async () => ({
        listenUrl: 'ws://localhost/listen',
        accessToken: 'token',
        expiresIn: 60,
        keyterms: [],
      }),
    });
    for (let i = 0; i < 1000; i++) stream.write(frame(i * 20000));
    await vi.advanceTimersByTimeAsync(0);
    socket.open();
    const finish = stream.finish();
    expect(socket.sent).toHaveLength(1);
    socket.bufferedAmount = 0;
    await vi.advanceTimersByTimeAsync(250);
    expect(socket.sent.filter((s) => s instanceof Uint8Array)).toHaveLength(1000);
    expect(socket.sent.at(-1)).toBe('{"type":"transcription-stream.audio-done"}');
    socket.result('All buffered speech', true, 20);
    socket.finish();
    await finish;
    expect(stream.status).toBe('closed');
  });

  it('uses fresh bearer grants, replays uncommitted audio after a drop, and maps the original clock', async () => {
    vi.useFakeTimers();
    const sockets: Socket[] = [];
    const connect = vi.fn<(url: string, protocols: string[]) => Socket>(() => {
      const socket = new Socket();
      sockets.push(socket);
      return socket;
    });
    const getToken = vi.fn(async () => ({
      listenUrl: 'ws://localhost/stt/transcription-model',
      accessToken: `grant-${sockets.length}`,
      expiresIn: 60,
      keyterms: ['Oat'],
    }));
    const stream = new GatewaySttStream({
      source: 'mic',
      sampleRate: 16000,
      getToken,
      socket: connect,
    });
    const segments: SttSegment[] = [];
    stream.on('segment', (s) => segments.push(s));
    stream.write(frame(2000000));
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.open();
    expect(connect.mock.calls[0]).toEqual([
      'ws://localhost/stt/transcription-model',
      ['ai-gateway-transcription.v1', 'ai-gateway-auth.grant-0'],
    ]);
    expect(JSON.parse(String(sockets[0]!.sent[0]))).toMatchObject({
      type: 'transcription-stream.start',
      inputAudioFormat: { type: 'audio/pcm', rate: 16000 },
      includeRawChunks: true,
      providerOptions: {
        elevenlabs: { streaming: { keyterms: ['Oat'], includeTimestamps: true } },
      },
    });
    sockets[0]!.result('draft', false);
    sockets[0]!.onclose?.();
    stream.write(frame(2020000));
    await vi.advanceTimersByTimeAsync(1000);
    expect(getToken).toHaveBeenCalledTimes(2);
    sockets[1]!.open();
    expect(sockets[1]!.sent.filter((s) => s instanceof Uint8Array)).toHaveLength(2);
    sockets[1]!.result('Final words', true, 0.04);
    expect(segments.at(-1)).toMatchObject({
      id: segments[0]!.id,
      startMs: 2000,
      endMs: 2040,
      text: 'Final words',
      isFinal: true,
    });
    const finish = stream.finish();
    expect(sockets[1]!.sent.at(-1)).toBe('{"type":"transcription-stream.audio-done"}');
    sockets[1]!.finish();
    await finish;
    expect(stream.status).toBe('closed');
  });

  it('retracts empty finals and retries a failed token without losing queued frames', async () => {
    vi.useFakeTimers();
    const socket = new Socket();
    const getToken = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      listenUrl: 'ws://localhost/listen',
      accessToken: 'new',
      expiresIn: 60,
      keyterms: [],
    });
    const stream = new GatewaySttStream({
      source: 'mic',
      sampleRate: 16000,
      getToken,
      socket: () => socket,
    });
    const errors: string[] = [];
    const segments: SttSegment[] = [];
    stream.on('error', (e) => errors.push(e.code));
    stream.on('segment', (s) => segments.push(s));
    stream.write(frame());
    await vi.advanceTimersByTimeAsync(1000);
    expect(errors).toContain('connection');
    socket.open();
    expect(socket.sent.filter((s) => s instanceof Uint8Array)).toHaveLength(1);
    socket.result('uncertain', false);
    socket.result('', true);
    expect(segments.at(-1)).toMatchObject({ id: segments[0]!.id, text: '', isFinal: true });
    stream.close();
    await vi.advanceTimersByTimeAsync(20000);
    expect(getToken).toHaveBeenCalledTimes(2);
  });
});
