import type { AudioFrame } from '@oat/audio';

import { backoffDelay, DEFAULT_BACKOFF } from './backoff.ts';
import {
  GATEWAY_AUDIO_DONE,
  GATEWAY_AUTH_PREFIX,
  GATEWAY_TRANSCRIPTION_PROTOCOL,
  startFrame,
  timestampedCommit,
  type GatewayPart,
  type GatewayStreamOptions,
} from './gateway-live.ts';
import { frameEndUs, ReplayBuffer, SocketTimeline } from './replay.ts';
import { BaseSttStream } from './stream-base.ts';
import type { SttStreamOptions, SttWord } from './types.ts';

export type { SttSegment, SttStream, SttError, SttStatus } from './types.ts';
export type { AudioFrame } from '@oat/audio';
export interface BrowserSocket {
  readyState: number;
  bufferedAmount: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  send(data: string | Uint8Array): void;
  close(): void;
}

/** One browser socket per source. Unacknowledged PCM stays in memory until a final commits it. */
export class GatewaySttStream extends BaseSttStream {
  readonly #frames: ReplayBuffer;
  #unsent: AudioFrame[] = [];
  #drainTimer: ReturnType<typeof setTimeout> | undefined;
  #endSent = false;
  #socket: BrowserSocket | undefined;
  #timeline: SocketTimeline;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #watch: ReturnType<typeof setTimeout> | undefined;
  #finishWatch: ReturnType<typeof setTimeout> | undefined;
  #lastMessage = Date.now();
  #lastAudio = 0;
  #keepAlive: ReturnType<typeof setInterval>;
  #attempt = 0;
  #generation = 0;
  #committedUs: number | undefined;
  #sentThroughUs: number | undefined;
  #firstUs: number | undefined;
  #reportedLostToUs = -Infinity;
  #pendingFinal: string | undefined;
  #partialTiming: { startMs?: number; endMs: number } | undefined;
  #fallbackEndMs: number | undefined;
  #finishing = false;
  #finish: Promise<void> | undefined;
  #resolve: (() => void) | undefined;
  readonly #options: SttStreamOptions & GatewayStreamOptions;
  readonly #connect: (url: string, protocols: string[]) => BrowserSocket;

  constructor(
    options: SttStreamOptions &
      GatewayStreamOptions & {
        socket?: (url: string, protocols: string[]) => BrowserSocket;
      },
  ) {
    super(options);
    this.#options = options;
    this.#frames = new ReplayBuffer(options.replayBufferMs ?? 120_000);
    this.#connect =
      options.socket ??
      ((url, protocols) => new globalThis.WebSocket(url, protocols) as unknown as BrowserSocket);
    this.#timeline = new SocketTimeline(this.sampleRate);
    this.#keepAlive = setInterval(() => {
      if (
        (this.#unsent.length || this.hasOpenInterim) &&
        Date.now() - this.#lastAudio < 5000 &&
        Date.now() - this.#lastMessage > 30000
      ) {
        this.#lost('STT stopped responding; reconnecting with buffered audio.');
        return;
      }
    }, 3000);
    void this.#open();
  }

  get committedMs() {
    return this.#committedUs === undefined ? undefined : this.#committedUs / 1000;
  }

  async #open() {
    const generation = ++this.#generation;
    this.#watch = setTimeout(
      () => this.#lost('STT connection timed out; audio is buffered.'),
      10000,
    );
    try {
      const token = await this.#options.getToken();
      if (this.terminated || generation !== this.#generation) return;
      const url = new URL(token.listenUrl);
      const replay = this.#frames.from(this.#committedUs ?? -Infinity);
      const first = replay[0]?.tUs;
      if (
        url.hostname === 'localhost' ||
        url.hostname === '127.0.0.1' ||
        url.hostname === '[::1]'
      ) {
        for (const [key, value] of Object.entries(
          this.#options.extraQuery?.(this.source, first === undefined ? undefined : first / 1000) ??
            {},
        ))
          url.searchParams.set(key, value);
      }
      const socket = this.#connect(url.toString(), [
        GATEWAY_TRANSCRIPTION_PROTOCOL,
        `${GATEWAY_AUTH_PREFIX}${token.accessToken}`,
      ]);
      this.#socket = socket;
      this.#endSent = false;
      this.#timeline = new SocketTimeline(this.sampleRate);
      this.#sentThroughUs = undefined;
      socket.onopen = () => {
        this.#lastMessage = Date.now();
        socket.send(
          startFrame(
            this.sampleRate,
            this.#options.keyterms ?? token.keyterms,
            this.#options.language,
          ),
        );
        this.#reportReplayLoss();
        this.#unsent = this.#frames.from(this.#committedUs ?? -Infinity);
        this.#drain();
      };
      socket.onmessage = ({ data }) => {
        this.#lastMessage = Date.now();
        try {
          const message = JSON.parse(String(data)) as GatewayPart;
          if (message.type === 'error') {
            this.#lost('STT reported an error; reconnecting with buffered audio.');
            return;
          }
          if (message.type === 'stream-start') {
            clearTimeout(this.#watch);
            this.#attempt = 0;
            this.setStatus('open');
          } else if (message.type === 'finish' && this.#endSent) {
            this.#flushPending();
            this.#committedUs = this.#sentThroughUs ?? this.#committedUs;
            this.close();
          } else if (message.type === 'transcript-partial') {
            this.#flushPending();
            this.#emitTranscript(
              message.text ?? '',
              false,
              message.startSecond,
              message.durationInSeconds === undefined
                ? undefined
                : (message.startSecond ?? 0) + message.durationInSeconds,
            );
          } else if (message.type === 'transcript-final') {
            this.#flushPending();
            if (Number.isFinite(message.endSecond)) {
              this.#emitTranscript(
                message.text ?? '',
                true,
                message.startSecond,
                message.endSecond,
              );
            } else {
              this.#pendingFinal = message.text;
            }
          } else {
            const commit = timestampedCommit(message, (s) => this.#timeline.toRecordingMs(s));
            if (commit && this.#pendingFinal !== undefined) {
              this.#pendingFinal = commit.text || this.#pendingFinal;
              if (commit.words.length) {
                const text = this.#pendingFinal;
                this.#pendingFinal = undefined;
                this.#emitTranscript(text, true, undefined, undefined, commit.words);
              } else this.#flushPending();
            }
          }
        } catch {
          this.emitError({
            code: 'protocol',
            message: 'Could not read an STT response.',
            fatal: false,
          });
        }
      };
      socket.onerror = () => this.#lost('STT is disconnected; audio is buffered and will replay.');
      socket.onclose = () => this.#lost('STT disconnected; retrying with buffered audio.');
    } catch {
      if (!this.terminated && generation === this.#generation)
        this.#lost('Could not connect to STT; retrying with buffered audio.');
    }
  }

  #flushPending() {
    if (this.#pendingFinal === undefined) return;
    const text = this.#pendingFinal.trim();
    this.#pendingFinal = undefined;
    const floor = Math.max(
      this.committedMs ?? (this.#timeline.originUs ?? 0) / 1000,
      this.#fallbackEndMs ?? -Infinity,
    );
    const endMs = Math.max(floor, this.#partialTiming?.endMs ?? floor);
    const startMs = Math.max(floor, this.#partialTiming?.startMs ?? floor);
    this.#partialTiming = undefined;
    if (text && this.#sentThroughUs !== undefined) {
      this.#fallbackEndMs = endMs;
      this.emitSegment({
        source: this.source,
        text,
        startMs: Math.round(startMs),
        endMs: Math.round(endMs),
        isFinal: true,
        speechFinal: true,
      });
    } else this.retractInterim();
  }

  #emitTranscript(text: string, isFinal: boolean, start?: number, end?: number, words?: SttWord[]) {
    if (this.#sentThroughUs === undefined) return;
    const floor = this.committedMs ?? (this.#timeline.originUs ?? 0) / 1000;
    const sentThrough = this.#sentThroughUs / 1000;
    const endMs = Math.min(
      sentThrough,
      words?.at(-1)?.endMs ?? (end === undefined ? sentThrough : this.#timeline.toRecordingMs(end)),
    );
    const startMs = Math.max(
      floor,
      Math.min(
        endMs,
        words?.[0]?.startMs ?? (start === undefined ? floor : this.#timeline.toRecordingMs(start)),
      ),
    );
    const newWords = words
      ?.filter((word) => word.endMs > floor && word.startMs < endMs)
      .map((word) => ({
        ...word,
        startMs: Math.round(Math.max(startMs, word.startMs)),
        endMs: Math.round(Math.min(endMs, word.endMs)),
      }));
    if (newWords && newWords.length !== words?.length) {
      text = newWords.map((word) => word.punctuatedWord ?? word.word).join(' ');
    }
    if (isFinal) this.#partialTiming = undefined;
    else if (end !== undefined && Number.isFinite(end) && endMs > floor) {
      this.#partialTiming = { startMs: start === undefined ? undefined : startMs, endMs };
    }
    if (text.trim() && endMs > floor) {
      this.emitSegment({
        source: this.source,
        text: text.trim(),
        startMs: Math.round(startMs),
        endMs: Math.round(endMs),
        isFinal,
        ...(isFinal ? { speechFinal: true } : {}),
        ...(newWords?.length ? { words: newWords } : {}),
      });
    } else if (isFinal) this.retractInterim();
    if (isFinal && (end !== undefined || words?.length) && endMs > floor)
      this.#committedUs = Math.round(endMs * 1000);
  }

  #detach() {
    clearTimeout(this.#drainTimer);
    this.#unsent = [];
    this.#pendingFinal = undefined;
    this.#partialTiming = undefined;
    this.#fallbackEndMs = undefined;
    if (this.#socket) {
      this.#socket.onopen =
        this.#socket.onmessage =
        this.#socket.onerror =
        this.#socket.onclose =
          null;
      this.#socket.close();
      this.#socket = undefined;
    }
  }

  #lost(message: string) {
    if (this.terminated) return;
    ++this.#generation;
    clearTimeout(this.#watch);
    this.#detach();
    this.setStatus('reconnecting');
    this.emitError({ code: 'connection', message, fatal: false });
    clearTimeout(this.#retry);
    this.#retry = setTimeout(
      () => void this.#open(),
      backoffDelay(++this.#attempt, { ...DEFAULT_BACKOFF, ...this.#options.reconnect }),
    );
  }

  retry() {
    if (this.terminated) return;
    this.#lost('Reconnecting to STT; buffered audio is retained.');
    clearTimeout(this.#retry);
    void this.#open();
  }

  #send(frame: AudioFrame) {
    if (!this.#socket || this.#socket.readyState !== 1) return;
    this.#timeline.append(frame);
    this.#sentThroughUs = frameEndUs(frame);
    const bytes = new Uint8Array(frame.pcm.length * 2);
    const view = new DataView(bytes.buffer);
    frame.pcm.forEach((value, i) => view.setInt16(i * 2, value, true));
    this.#socket.send(bytes);
  }

  #drain() {
    clearTimeout(this.#drainTimer);
    if (this.#socket?.readyState !== 1) return;
    let sent = 0;
    while (this.#unsent.length && this.#socket.bufferedAmount < 512000 && sent++ < 100) {
      this.#send(this.#unsent.shift()!);
    }
    if (this.#unsent.length) this.#drainTimer = setTimeout(() => this.#drain(), 20);
    else if (this.#finishing) this.#endSocket();
  }

  #reportReplayLoss() {
    const lostTo = this.#frames.evictedEndUs;
    const lostFrom = Math.max(this.#committedUs ?? this.#firstUs ?? 0, this.#reportedLostToUs);
    if (lostTo !== undefined && lostFrom < lostTo) {
      this.#reportedLostToUs = lostTo;
      this.emitError({
        code: 'replay_overflow',
        message: 'Some audio is no longer available for live replay.',
        fatal: false,
        lostFromMs: lostFrom / 1000,
        lostToMs: lostTo / 1000,
      });
    }
  }

  write(frame: AudioFrame) {
    if (this.terminated || this.#finishing) return;
    this.checkFrame(frame);
    this.#lastAudio = Date.now();
    this.#firstUs ??= frame.tUs;
    this.#frames.push(frame);
    if (this.#socket?.readyState === 1) {
      this.#unsent.push(frame);
      if (this.#unsent[0]!.tUs < (this.#frames.firstUs ?? -Infinity)) {
        this.#lost('STT could not keep up with the recording; reconnecting.');
        return;
      }
      this.#drain();
    }
  }

  finish(): Promise<void> {
    if (this.terminated) return Promise.resolve();
    if (this.#finish) return this.#finish;
    this.#finishing = true;
    this.#finish = new Promise((resolve) => {
      this.#resolve = resolve;
    });
    this.#finishWatch = setTimeout(() => {
      this.emitError({
        code: 'finish_timeout',
        message:
          'STT finalization timed out. Some final transcript may be missing; local audio is retained when available.',
        fatal: false,
      });
      this.close();
    }, this.#options.finishTimeoutMs ?? 15000);
    this.#endSocket();
    return this.#finish;
  }

  #endSocket() {
    if (this.#socket?.readyState !== 1 || this.#unsent.length || this.#endSent) return;
    this.#endSent = true;
    this.#socket.send(JSON.stringify({ type: GATEWAY_AUDIO_DONE }));
  }

  close() {
    if (this.terminated) return;
    ++this.#generation;
    clearTimeout(this.#watch);
    clearTimeout(this.#finishWatch);
    clearTimeout(this.#retry);
    clearInterval(this.#keepAlive);
    this.#detach();
    this.retractInterim();
    this.setStatus('closed');
    this.#frames.clear();
    this.#resolve?.();
  }
}
