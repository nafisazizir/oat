import type { SyncPushResponse, SyncMeetingPush } from '@oat/core/sync';
import { updateLiveTranscript } from '@oat/meeting-ui/live-transcript';
import { meetingWhen } from '@oat/meeting-ui/format';
import { GatewaySttStream, type SttSegment, type AudioFrame } from '@oat/stt/browser';

import { meetingApi } from './meeting';
import { pcmWorkletModule } from './recording-pcm';
import {
  RecordingQueue,
  hasSyncBacklog,
  savePendingRecording,
  retryPendingRecordings,
} from './recording-queue';
import { AudioStore, BrowserAudioArchive } from './audio-store';
import {
  clearLocalRecordingTake,
  isLocalRecordingTake,
  markLocalRecordingTake,
  recordingLockName,
} from './local-recording-take';

export interface RecordingState {
  documentId: string | null;
  status: 'idle' | 'starting' | 'recording' | 'paused' | 'stopping' | 'ended';
  elapsed: number;
  segments: SttSegment[];
  error: string | null;
  captureChangeError: string | null;
  micInterrupted: boolean;
  notice: string | null;
  pending: number;
  syncError: string | null;
  recoveryError: string | null;
  pendingSince: number | null;
  meetingId: string | null;
  audioNotice: string | null;
  transcriptNotice: string | null;
  changing: boolean;
  syncDelayed: boolean;
}
const initial: RecordingState = {
  documentId: null,
  status: 'idle',
  elapsed: 0,
  segments: [],
  error: null,
  captureChangeError: null,
  micInterrupted: false,
  notice: null,
  pending: 0,
  syncError: null,
  recoveryError: null,
  pendingSince: null,
  meetingId: null,
  audioNotice: null,
  transcriptNotice: null,
  changing: false,
  syncDelayed: false,
};
const active = (state: RecordingState) => !['idle', 'ended'].includes(state.status);
export function supportsRecording() {
  return (
    typeof window !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    !!navigator.locks?.request &&
    typeof AudioContext !== 'undefined' &&
    typeof AudioWorkletNode !== 'undefined' &&
    typeof WebSocket !== 'undefined'
  );
}

const tabAudioNotShared =
  'Tab audio wasn’t shared. Retry, choose a browser tab, and turn on “Share tab audio”.';

function mediaRequestMessage(source: 'mic' | 'tab', error: unknown): string {
  const name = error instanceof Error ? error.name : undefined;
  if (source === 'tab') {
    return name === 'AbortError' || name === 'NotAllowedError'
      ? tabAudioNotShared
      : 'Couldn’t share tab audio. Retry or choose Mic only from the Record menu.';
  }
  switch (name) {
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone found. Connect a microphone or select an input in your device settings, then retry.';
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access is blocked. Allow it for this site in your browser settings, and for your browser in your system settings, then retry.';
    case 'NotReadableError':
    case 'AbortError':
      return 'Microphone is unavailable. Close other apps or tabs using the microphone, then retry.';
    default:
      return 'Couldn’t open the microphone. Check that it’s connected and allowed, then retry.';
  }
}

async function requestMedia(source: 'mic' | 'tab'): Promise<MediaStream> {
  try {
    return source === 'tab'
      ? await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true })
      : await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
  } catch (error) {
    throw new Error(mediaRequestMessage(source, error), { cause: error });
  }
}

export async function recordingPost<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    signal: AbortSignal.timeout(10000),
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok)
    throw new Error(
      `Recording request failed (${response.status}). Check your connection and permissions, then retry.`,
    );
  return response.json() as Promise<T>;
}

export class BrowserRecording {
  #unlocks: (() => void)[] = [];
  #locks: Promise<void>[] = [];
  async #takeLock(meetingId: string) {
    if (!navigator.locks?.request)
      throw new Error(
        'This browser cannot coordinate recording across tabs. Use a browser with Web Locks support.',
      );
    await new Promise<void>((resolve, reject) => {
      const held = navigator.locks
        .request<void>(recordingLockName(meetingId), { ifAvailable: true }, async (lock) => {
          if (!lock) {
            reject(new Error('This note is already being recorded in another tab'));
            return;
          }
          if (this.#cancelled) {
            reject(new Error('Recording stopped.'));
            return;
          }
          await new Promise<void>((unlock) => {
            this.#unlocks.push(unlock);
            resolve();
          });
        })
        .catch(reject);
      this.#locks.push(held);
    });
  }
  async #dropLock() {
    this.#unlocks.splice(0).forEach((unlock) => unlock());
    await Promise.all(this.#locks.splice(0));
  }
  #userId: string | null = null;
  #sessionUserId: string | null = null;
  #recoveryAttempted = false;
  #recovering: Promise<void> | undefined;
  #cancelled = false;
  #starting: Promise<void> | undefined;
  #ending: Promise<void> | undefined;
  #stopping: Promise<void> | undefined;
  #changing: Promise<void> | undefined;
  #state = initial;
  #listeners = new Set<() => void>();
  #context: AudioContext | undefined;
  #media: MediaStream[] = [];
  #nodes: AudioNode[] = [];
  #streams: GatewaySttStream[] = [];
  #queue = new RecordingQueue(
    (entries) =>
      recordingPost<SyncPushResponse>('/api/sync/push', { entries, device: { name: 'Browser' } }),
    (pending, syncError) =>
      this.#set({
        pending,
        syncError,
        pendingSince: pending ? (this.#state.pendingSince ?? Date.now()) : null,
        syncDelayed: pending ? this.#state.syncDelayed : false,
      }),
  );
  #meeting: SyncMeetingPush | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;
  #tab = false;
  #archive: BrowserAudioArchive | undefined;
  #clockStart = 0;
  #clockOffsetMs = 0;
  #clockMs = () =>
    this.#clockOffsetMs +
    Math.max(0, ((this.#context?.currentTime ?? this.#clockStart) - this.#clockStart) * 1000);
  snapshot = () => this.#state;
  serverSnapshot = () => initial;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  #set(patch: Partial<RecordingState>) {
    this.#state = { ...this.#state, ...patch };
    this.#listeners.forEach((listener) => listener());
  }
  #clearLocalTake() {
    if (this.#locks.length && this.#userId && this.#meeting?.startedAt)
      clearLocalRecordingTake(this.#userId, this.#meeting.id, this.#meeting.startedAt);
  }
  #warn = (event: BeforeUnloadEvent) => {
    if (active(this.#state) || this.#queue.pending) {
      event.preventDefault();
      event.returnValue = '';
    }
  };

  start(documentId: string, tab: boolean, userId: string): Promise<void> {
    if (this.#starting || this.#ending || active(this.#state) || this.#queue.pending)
      return Promise.resolve();
    this.#userId = userId;
    this.#sessionUserId = userId;
    this.#cancelled = false;
    this.#starting = this.#start(documentId, tab, userId).finally(() => {
      this.#starting = undefined;
    });
    return this.#starting;
  }
  #checkSession() {
    if (this.#cancelled) throw new Error('Recording stopped.');
  }
  async #start(documentId: string, tab: boolean, userId: string) {
    if (active(this.#state) || this.#queue.pending) return;
    clearInterval(this.#timer);
    this.#state = {
      ...initial,
      recoveryError: this.#state.recoveryError,
      documentId,
      status: 'starting',
    };
    this.#set({});
    this.#tab = tab;
    window.addEventListener('beforeunload', this.#warn);
    try {
      if (tab) {
        const shared = await requestMedia('tab');
        this.#media.push(shared);
        this.#checkSession();
        shared.getVideoTracks().forEach((track) => track.stop());
        if (!shared.getAudioTracks().length) throw new Error(tabAudioNotShared);
      }
      const mic = await requestMedia('mic');
      this.#media.unshift(mic);
      this.#checkSession();
      const info = await meetingApi.get(documentId, { recording: true, transcript: true });
      this.#checkSession();
      if (info.endedAt && info.transcript?.length)
        throw new Error(
          'This meeting already has a finished transcript. Create a new note to record.',
        );
      await this.#takeLock(info.meetingId ?? documentId);
      this.#checkSession();
      if (
        meetingWhen(info.startedAt, info.endedAt, Date.now()).inProgress &&
        !(
          info.meetingId &&
          info.startedAt &&
          isLocalRecordingTake(userId, info.meetingId, info.startedAt)
        )
      )
        throw new Error('This note is being recorded on another device');
      const context = new AudioContext();
      this.#context = context;
      await context.resume();
      this.#checkSession();
      const url = URL.createObjectURL(new Blob([pcmWorkletModule()], { type: 'text/javascript' }));
      try {
        await context.audioWorklet.addModule(url);
        this.#checkSession();
      } finally {
        URL.revokeObjectURL(url);
      }
      const startedAt = new Date().toISOString();
      this.#meeting = {
        id: info.meetingId ?? crypto.randomUUID(),
        documentId,
        startedAt,
        endedAt: null,
        calendarEventId: info.recording?.calendarEventId ?? null,
        platform: 'browser',
      };
      if (!info.meetingId) {
        await this.#takeLock(this.#meeting.id);
        this.#checkSession();
      }
      this.#set({ meetingId: this.#meeting.id });
      this.#archive = new BrowserAudioArchive(
        new AudioStore(userId),
        this.#meeting.id,
        (audioNotice) => this.#set({ audioNotice }),
      );
      this.#clockOffsetMs = Math.max(
        await this.#archive.restore(),
        info.recording?.lastSegmentEndMs ?? 0,
      );
      this.#set({ elapsed: this.#clockOffsetMs / 1000 });
      const clockStart = context.currentTime;
      this.#clockStart = clockStart;
      this.#checkSession();
      await this.#archive.start(
        this.#clockMs(),
        this.#media.map((stream, index) => ({ stream, source: index === 0 ? 'mic' : 'system' })),
      );
      this.#checkSession();
      for (const [index, media] of this.#media.entries()) {
        const source = index === 0 ? 'mic' : 'system';
        const stream = new GatewaySttStream({
          source,
          sampleRate: 16000,
          getToken: () => recordingPost('/api/stt/token'),
        });
        this.#streams.push(stream);
        stream.on('error', (error) => {
          if (error.code === 'replay_overflow') {
            this.#set({
              transcriptNotice:
                'Some audio could not be replayed. The transcript may be incomplete.',
            });
          } else {
            this.#set({ error: error.message });
          }
        });
        stream.on('status', (status) => {
          if (status === 'open' && this.#streams.every((s) => s.status === 'open'))
            this.#set({ error: null });
        });
        stream.on('segment', (segment) => {
          const segments = updateLiveTranscript(this.#state.segments, segment);
          this.#set({ segments });
          if (segment.isFinal) {
            if (!segment.text)
              this.#queue.enqueue({ op: 'delete', table: 'transcript_segment', id: segment.id });
            else
              this.#queue.enqueue({
                op: 'upsert',
                table: 'transcript_segment',
                row: {
                  id: segment.id,
                  meetingId: this.#meeting!.id,
                  source,
                  speakerLabel: null,
                  startMs: segment.startMs,
                  endMs: segment.endMs,
                  text: segment.text,
                },
              });
          }
        });
        const input = context.createMediaStreamSource(new MediaStream(media.getAudioTracks()));
        const worklet = new AudioWorkletNode(context, 'oat-pcm');
        worklet.port.onmessage = ({ data }: MessageEvent<{ pcm: Int16Array; tUs: number }>) => {
          if (this.#state.status === 'recording')
            stream.write({
              source,
              sampleRate: 16000,
              ...data,
              tUs:
                Math.round(this.#clockOffsetMs * 1000) +
                Math.max(0, data.tUs - Math.round(clockStart * 1000000)),
            } satisfies AudioFrame);
        };
        const mute = context.createGain();
        mute.gain.value = 0;
        input.connect(worklet).connect(mute).connect(context.destination);
        this.#nodes.push(input, worklet, mute);
        for (const track of media.getAudioTracks())
          track.addEventListener(
            'ended',
            () =>
              this.#set(
                source === 'system'
                  ? { notice: 'Tab sharing stopped. Your microphone is still recording.' }
                  : { micInterrupted: true },
              ),
            { once: true },
          );
      }
      markLocalRecordingTake(userId, this.#meeting.id, startedAt);
      this.#queue.enqueue({ op: 'upsert', table: 'meeting', row: this.#meeting });
      this.#set({ status: 'recording' });
      void this.#queue.flush();
      this.#timer = setInterval(() => {
        this.#set({
          elapsed: this.#clockMs() / 1000,
          syncDelayed: hasSyncBacklog(this.#state.pendingSince, Date.now()),
        });
        void this.#queue.flush();
        if (!active(this.#state) && !this.#queue.pending) {
          clearInterval(this.#timer);
          window.removeEventListener('beforeunload', this.#warn);
        }
      }, 1000);
    } catch (error) {
      await this.#archive?.end(this.#clockMs(), true);
      this.#archive = undefined;
      this.#release();
      this.#streams.forEach((stream) => stream.close());
      this.#streams = [];
      await this.#dropLock();
      this.#set({
        status: 'idle',
        micInterrupted: false,
        error: this.#cancelled
          ? null
          : error instanceof Error
            ? error.message
            : 'Recording could not start. Check microphone permission and retry.',
      });
      window.removeEventListener('beforeunload', this.#warn);
    }
  }

  async pause() {
    if (this.#changing) return this.#changing;
    this.#changing = this.#pause().finally(() => {
      this.#changing = undefined;
    });
    return this.#changing;
  }
  async #pause() {
    const { status, changing } = this.#state;
    const context = this.#context;
    if (this.#cancelled || changing || !context || (status !== 'recording' && status !== 'paused'))
      return;
    this.#set({ changing: true });
    let resumeRollbackFailed = false;
    try {
      if (status === 'recording') {
        await context.suspend();
        if (this.#cancelled) return;
        await this.#archive?.end(this.#clockMs(), false);
      } else {
        await context.resume();
        if (this.#cancelled) return;
        try {
          await this.#archive?.start(
            this.#clockMs(),
            this.#media.map((stream, index) => ({
              stream,
              source: index === 0 ? 'mic' : 'system',
            })),
          );
        } catch (error) {
          if (!this.#cancelled)
            await context.suspend().catch(() => {
              resumeRollbackFailed = true;
            });
          throw error;
        }
      }
      if (!this.#cancelled)
        this.#set({
          status: status === 'recording' ? 'paused' : 'recording',
          captureChangeError: null,
        });
    } catch {
      if (!this.#cancelled && resumeRollbackFailed)
        this.#set({
          status: 'recording',
          captureChangeError:
            'Could not restart the audio archive or pause recording. Audio capture may still be active.',
        });
      else if (!this.#cancelled)
        this.#set({
          captureChangeError:
            status === 'recording'
              ? 'Could not pause recording. Audio capture may still be active.'
              : 'Could not resume recording. Try Resume again or stop and save.',
        });
    } finally {
      this.#set({ changing: false });
    }
  }
  #release() {
    this.#media.forEach((media) => media.getTracks().forEach((track) => track.stop()));
    this.#media = [];
    this.#nodes.forEach((node) => node.disconnect());
    this.#nodes = [];
    const context = this.#context;
    this.#context = undefined;
    void context?.close().catch(() => {});
  }
  stop(): Promise<void> {
    if (this.#stopping) return this.#stopping;
    this.#stopping = this.#stop().finally(() => {
      this.#stopping = undefined;
    });
    return this.#stopping;
  }
  async #stop() {
    if (this.#state.changing || !['recording', 'paused'].includes(this.#state.status)) return;
    const endedAt = new Date().toISOString();
    const endMs = this.#clockMs();
    this.#set({ status: 'stopping', captureChangeError: null });
    await this.#context?.suspend().catch(() => {});
    await this.#archive?.end(endMs, true);
    this.#archive = undefined;
    this.#release();
    await Promise.all(this.#streams.map((stream) => stream.finish()));
    this.#streams = [];
    if (this.#cancelled) return;
    if (this.#meeting)
      this.#queue.enqueue({
        op: 'upsert',
        table: 'meeting',
        row: { ...this.#meeting, endedAt },
      });
    await this.#queue.flush();
    this.#clearLocalTake();
    await this.#dropLock();
    this.#set({ status: 'ended', micInterrupted: false });
  }
  async sessionChanged(userId: string | null) {
    if (this.#sessionUserId !== userId) {
      this.#set({ recoveryError: null });
      this.#recoveryAttempted = false;
    }
    this.#sessionUserId = userId;
    if (this.#userId !== null && this.#userId !== userId) await this.endSession(false);
    await this.#recovering;
    if (!userId || this.#sessionUserId !== userId || this.#recoveryAttempted) return;
    this.#recoveryAttempted = true;
    this.#recovering = retryPendingRecordings(userId, (entries) => {
      if (this.#sessionUserId !== userId)
        throw new Error('Account changed before transcript recovery.');
      return recordingPost<SyncPushResponse>('/api/sync/push', {
        entries,
        device: { name: 'Browser' },
      });
    })
      .then(() => {
        if (this.#sessionUserId === userId) this.#set({ recoveryError: null });
      })
      .catch(() => {
        if (this.#sessionUserId !== userId) return;
        this.#set({
          recoveryError:
            'Saved transcript could not be synced. It remains on this browser. Retry to sync it.',
        });
      })
      .finally(() => {
        this.#recovering = undefined;
      });
    await this.#recovering;
  }
  endSession(flush = true): Promise<void> {
    if (this.#ending) return this.#ending;
    this.#cancelled = true;
    const endMs = this.#clockMs();
    this.#release();
    clearInterval(this.#timer);
    window.removeEventListener('beforeunload', this.#warn);
    this.#ending = (async () => {
      if (this.#archive) await this.#starting;
      await this.#changing;
      await this.#stopping;
      await this.#archive?.end(endMs, true);
      this.#archive = undefined;
      const streams = this.#streams.slice();
      await Promise.allSettled(streams.map((stream) => stream.finish()));
      if (this.#meeting && active(this.#state))
        this.#queue.enqueue({
          op: 'upsert',
          table: 'meeting',
          row: { ...this.#meeting, endedAt: new Date().toISOString() },
        });
      try {
        if (flush) await this.#queue.flush();
        if (this.#userId && this.#queue.pending)
          savePendingRecording(this.#userId, this.#queue.entries);
      } finally {
        streams.forEach((stream) => stream.close());
        this.#streams = [];
      }
      this.#queue.clear();
      this.#clearLocalTake();
      await this.#dropLock();
      this.#meeting = undefined;
      this.#userId = null;
      this.#set({ ...initial });
    })().finally(() => {
      this.#ending = undefined;
    });
    return this.#ending;
  }
  retry() {
    if (this.#sessionUserId && this.#state.recoveryError) {
      this.#recoveryAttempted = false;
      void this.sessionChanged(this.#sessionUserId);
    }
    if (this.#state.status === 'idle' && this.#state.documentId && this.#userId)
      void this.start(this.#state.documentId, this.#tab, this.#userId);
    else {
      this.#streams
        .filter((stream) => stream.status !== 'open')
        .forEach((stream) => stream.retry());
      void this.#queue.flush();
    }
  }
}

export const browserRecording = new BrowserRecording();
