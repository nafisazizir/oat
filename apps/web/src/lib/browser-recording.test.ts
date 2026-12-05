import { afterEach, describe, expect, it, vi } from 'vitest';

import { BrowserRecording } from './browser-recording';
import { meetingApi } from './meeting';
import { BrowserAudioArchive } from './audio-store';
import { IN_PROGRESS_MAX_MS } from '@oat/meeting-ui/format';
import { GatewaySttStream, type SttError, type SttSegment } from '@oat/stt/browser';

function recordingLocks(occupied = false) {
  const held = new Set<string>();
  return {
    get held() {
      return occupied || held.size > 0;
    },
    request: vi.fn(
      async (
        _name: string,
        _options: unknown,
        callback: (lock: object | null) => Promise<void>,
      ) => {
        if (occupied || held.has(_name)) return callback(null);
        held.add(_name);
        try {
          await callback({});
        } finally {
          held.delete(_name);
        }
      },
    ),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('browser capture failures', () => {
  it('releases a late microphone grant after shell disposal without starting STT', async () => {
    vi.stubGlobal('window', new EventTarget());
    let grant!: (media: unknown) => void;
    const stop = vi.fn();
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((resolve) => {
            grant = resolve;
          }),
      },
    });
    const recording = new BrowserRecording();
    const starting = recording.start('document', false, 'alice');
    await recording.endSession(false);
    grant({ getTracks: () => [{ stop }] });
    await starting;
    expect(stop).toHaveBeenCalledOnce();
    expect(recording.snapshot()).toMatchObject({ status: 'idle', pending: 0, segments: [] });
  });

  it.each([
    'sign out',
    'account change',
    'shell unmount',
    'stale meeting',
    'new meeting',
    'failed signout',
    'replay overflow',
    'microphone disconnect',
    'failed pause',
    'failed resume',
    'failed archive restart',
    'failed resume rollback',
  ])('stops tracks and sockets and finalizes the archive on %s', async (reason) => {
    vi.stubGlobal('window', new EventTarget());
    const persisted = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() {
        return persisted.size;
      },
      key: (i: number) => [...persisted.keys()][i] ?? null,
      getItem: (key: string) => persisted.get(key) ?? null,
      setItem: (key: string, value: string) => persisted.set(key, value),
      removeItem: (key: string) => persisted.delete(key),
    });
    const stop = vi.fn();
    const track = Object.assign(new EventTarget(), { stop });
    const locks = recordingLocks();
    vi.stubGlobal('navigator', {
      locks,
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }),
      },
    });
    const disconnect = vi.fn();
    class Node {
      port = {};
      gain = { value: 1 };
      connect() {
        return this;
      }
      disconnect = disconnect;
    }
    const closeContext = vi.fn(async () => {});
    const resume = vi.fn(async () => {});
    const suspend = vi.fn(async () => {});
    vi.stubGlobal(
      'AudioContext',
      class {
        currentTime = 1;
        destination = new Node();
        audioWorklet = { addModule: async () => {} };
        resume = resume;
        suspend = suspend;
        close = closeContext;
        createGain = () => new Node();
        createMediaStreamSource = () => new Node();
      },
    );
    vi.stubGlobal('AudioWorkletNode', Node);
    vi.stubGlobal('MediaStream', class {});
    const closeSocket = vi.fn();
    vi.stubGlobal(
      'WebSocket',
      class {
        close = closeSocket;
      },
    );
    vi.spyOn(BrowserAudioArchive.prototype, 'restore').mockResolvedValue(
      reason === 'stale meeting' ? 8000 : 0,
    );
    const archiveStart = vi.spyOn(BrowserAudioArchive.prototype, 'start').mockResolvedValue();
    const finalize = vi.spyOn(BrowserAudioArchive.prototype, 'end').mockResolvedValue();
    vi.spyOn(meetingApi, 'get').mockResolvedValue({
      meetingId: reason === 'new meeting' ? null : 'meeting',
      startedAt:
        reason === 'stale meeting'
          ? new Date(Date.now() - IN_PROGRESS_MAX_MS - 1).toISOString()
          : null,
      endedAt: null,
      participants: [],
      recording: {
        calendarEventId: null,
        lastSegmentEndMs: reason === 'stale meeting' ? 12000 : 0,
      },
    });
    const pushed: unknown[] = [];
    const listeners = vi.spyOn(GatewaySttStream.prototype, 'on');
    const finish = vi.spyOn(GatewaySttStream.prototype, 'finish').mockImplementation(async () => {
      expect(stop).toHaveBeenCalled();
      const listener = listeners.mock.calls.find(([event]) => event === 'segment')?.[1] as (
        segment: SttSegment,
      ) => void;
      listener({
        id: 'last-utterance',
        source: 'mic',
        startMs: 12000,
        endMs: 13000,
        text: 'Last words',
        isFinal: true,
      });
    });
    let offline = reason === 'failed signout';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: RequestInit) => {
        if (path === '/api/stt/token')
          return Response.json({
            accessToken: 'grant',
            listenUrl: 'ws://localhost/listen',
            keyterms: [],
          });
        const body = JSON.parse(init.body as string);
        pushed.push(...body.entries);
        if (offline) throw new Error('offline');
        return Response.json({
          results: body.entries.map((entry: { version: number }) => ({
            version: entry.version,
            status: 'ok',
          })),
        });
      }),
    );
    const recording = new BrowserRecording();
    await recording.start('document', false, 'alice');
    expect(recording.snapshot().status).toBe('recording');
    expect(recording.snapshot().captureChangeError).toBeNull();
    if (reason === 'microphone disconnect') track.dispatchEvent(new Event('ended'));
    if (reason === 'replay overflow' || reason === 'microphone disconnect') {
      const error = listeners.mock.calls.find(([event]) => event === 'error')?.[1] as (
        error: SttError,
      ) => void;
      error({
        code: 'replay_overflow',
        message: 'Some audio is no longer available for live replay.',
        fatal: false,
        lostFromMs: 0,
        lostToMs: 1000,
      });
      const stream = listeners.mock.instances[0] as GatewaySttStream;
      const connected = listeners.mock.calls.find(([event]) => event === 'status')?.[1] as (
        status: 'open',
      ) => void;
      vi.spyOn(stream, 'status', 'get').mockReturnValue('open');
      connected('open');
      expect(recording.snapshot()).toMatchObject({
        error: null,
        transcriptNotice: expect.stringContaining('transcript'),
      });
      if (reason === 'microphone disconnect')
        expect(recording.snapshot()).toMatchObject({ status: 'recording', micInterrupted: true });
    }
    expect(archiveStart).toHaveBeenCalledWith(
      reason === 'stale meeting' ? 12000 : 0,
      expect.any(Array),
    );
    expect(recording.snapshot().elapsed).toBe(reason === 'stale meeting' ? 12 : 0);
    expect(locks.held).toBe(true);
    expect(locks.request).toHaveBeenCalledWith(
      `oat-recording:${recording.snapshot().meetingId}`,
      { ifAvailable: true },
      expect.any(Function),
    );
    if (reason === 'failed pause') {
      suspend.mockRejectedValueOnce(new Error('Pause rejected'));
      await recording.pause();
      expect(recording.snapshot().status).toBe('recording');
      expect(recording.snapshot().captureChangeError).toContain('Could not pause');
      expect(finalize).not.toHaveBeenCalled();
      await recording.pause();
      expect(recording.snapshot()).toMatchObject({ status: 'paused', captureChangeError: null });
      expect(finalize).toHaveBeenCalledOnce();
      expect(finalize).toHaveBeenCalledWith(0, false);
    }
    if (reason === 'failed resume') {
      await recording.pause();
      expect(recording.snapshot().status).toBe('paused');
      expect(finalize).toHaveBeenCalledWith(0, false);
      resume.mockRejectedValueOnce(new Error('Resume rejected'));
      await recording.pause();
      expect(recording.snapshot().status).toBe('paused');
      expect(recording.snapshot().captureChangeError).toContain('Could not resume');
      expect(archiveStart).toHaveBeenCalledOnce();
      await recording.pause();
      expect(recording.snapshot().status).toBe('recording');
      expect(recording.snapshot().captureChangeError).toBeNull();
      expect(archiveStart).toHaveBeenCalledTimes(2);
    }
    if (reason === 'failed archive restart' || reason === 'failed resume rollback') {
      await recording.pause();
      archiveStart.mockRejectedValueOnce(new Error('Archive restart failed'));
      const rollbackFails = reason === 'failed resume rollback';
      if (rollbackFails) suspend.mockRejectedValueOnce(new Error('Rollback rejected'));
      await recording.pause();
      expect(suspend).toHaveBeenCalledTimes(2);
      expect(archiveStart.mock.invocationCallOrder[1]!).toBeLessThan(
        suspend.mock.invocationCallOrder[1]!,
      );
      expect(recording.snapshot()).toMatchObject({
        status: rollbackFails ? 'recording' : 'paused',
        captureChangeError: expect.stringContaining(
          rollbackFails ? 'Audio capture may still be active' : 'Could not resume',
        ),
      });
    }
    await recording.sessionChanged('alice');
    expect(stop).not.toHaveBeenCalled();
    if (reason === 'account change') await recording.sessionChanged('bob');
    else await recording.endSession();
    expect(locks.held).toBe(false);
    expect(stop).toHaveBeenCalledOnce();
    expect(closeSocket).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledOnce();
    expect(finish.mock.invocationCallOrder[0]).toBeLessThan(
      closeSocket.mock.invocationCallOrder[0]!,
    );
    if (reason === 'sign out' || reason === 'shell unmount')
      expect(vi.mocked(fetch).mock.invocationCallOrder.at(-1)).toBeLessThan(
        closeSocket.mock.invocationCallOrder[0]!,
      );
    expect(closeContext).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalled();
    expect(finalize).toHaveBeenCalledWith(reason === 'stale meeting' ? 12000 : 0, true);
    expect(recording.snapshot()).toMatchObject({
      status: 'idle',
      documentId: null,
      segments: [],
      captureChangeError: null,
    });
    if (reason === 'sign out' || reason === 'shell unmount')
      expect(pushed).toContainEqual(
        expect.objectContaining({
          table: 'meeting',
          row: expect.objectContaining({ endedAt: expect.any(String) }),
        }),
      );
    if (reason === 'sign out' || reason === 'shell unmount')
      expect(pushed).toContainEqual(
        expect.objectContaining({
          table: 'transcript_segment',
          row: expect.objectContaining({ text: 'Last words' }),
        }),
      );
    if (reason === 'failed signout') {
      expect([...persisted.values()].some((value) => value.includes('Last words'))).toBe(true);
      expect(
        [...persisted.values()].some((value) =>
          JSON.parse(value).some((entry: { row?: { endedAt?: string } }) => entry.row?.endedAt),
        ),
      ).toBe(true);
      await recording.sessionChanged('bob');
      expect(persisted.size).toBe(1);
      await recording.sessionChanged('alice');
      expect(persisted.size).toBe(1);
      expect(recording.snapshot().recoveryError).toContain('Saved transcript could not be synced');
      offline = false;
      recording.retry();
      await vi.waitFor(() => expect(persisted.size).toBe(0));
      expect(recording.snapshot().recoveryError).toBeNull();
    }
  });
  it.each(['tab', 'device'])(
    'refuses a live recording on another %s and releases the microphone and any acquired lock',
    async (where) => {
      vi.stubGlobal('window', new EventTarget());
      const stop = vi.fn();
      const locks = recordingLocks(where === 'tab');
      vi.stubGlobal('navigator', {
        locks,
        mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) },
      });
      vi.spyOn(meetingApi, 'get').mockResolvedValue({
        meetingId: 'meeting',
        startedAt: new Date().toISOString(),
        endedAt: null,
        participants: [],
      });
      const recording = new BrowserRecording();
      await recording.start('document', false, 'alice');
      expect(recording.snapshot().error).toBe(
        where === 'tab'
          ? 'This note is already being recorded in another tab'
          : 'This note is being recorded on another device',
      );
      expect(stop).toHaveBeenCalledOnce();
      expect(locks.held).toBe(where === 'tab');
    },
  );
  it('rechecks ended transcripts before starting and releases the granted microphone', async () => {
    vi.stubGlobal('window', new EventTarget());
    const stop = vi.fn();
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) },
    });
    const get = vi.spyOn(meetingApi, 'get').mockResolvedValue({
      meetingId: 'meeting',
      startedAt: '2026-11-20T00:00:00Z',
      endedAt: '2026-11-20T00:01:00Z',
      participants: [],
      transcript: [
        { id: 'segment', source: 'mic', speaker: 'Me', startMs: 0, text: 'Already recorded' },
      ],
    });
    const recording = new BrowserRecording();
    await recording.start('document', false, 'alice');
    expect(get).toHaveBeenCalledWith('document', { recording: true, transcript: true });
    expect(recording.snapshot().error).toContain('finished transcript');
    expect(stop).toHaveBeenCalledOnce();
  });

  it('warns during permission requests and exposes a denied permission for retry without leaking a session', async () => {
    const window = new EventTarget();
    vi.stubGlobal('window', window);
    let deny!: (error: Error) => void;
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((_resolve, reject) => {
          deny = reject;
        }),
    );
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const recording = new BrowserRecording();
    const start = recording.start('document', false, 'alice');
    const before = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(true);
    deny(new DOMException('Permission denied by system', 'NotAllowedError'));
    await start;
    expect(recording.snapshot()).toMatchObject({
      status: 'idle',
      error:
        'Microphone access is blocked. Allow it for this site in your browser settings, and for your browser in your system settings, then retry.',
      pending: 0,
    });
    const after = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it.each([
    ['NotFoundError', 'No microphone found.', 'Connect a microphone'],
    ['OverconstrainedError', 'No microphone found.', 'select an input in your device settings'],
    ['NotAllowedError', 'Microphone access is blocked.', 'in your browser settings'],
    ['SecurityError', 'Microphone access is blocked.', 'for your browser in your system settings'],
    ['NotReadableError', 'Microphone is unavailable.', 'Close other apps or tabs'],
    ['AbortError', 'Microphone is unavailable.', 'Close other apps or tabs'],
    ['UnknownError', 'Couldn’t open the microphone.', 'Check that it’s connected and allowed'],
  ])(
    'explains a %s from the microphone without exposing browser text',
    async (name, cause, action) => {
      vi.stubGlobal('window', new EventTarget());
      const getUserMedia = vi.fn().mockRejectedValue(new DOMException('Raw browser error', name));
      vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
      const recording = new BrowserRecording();
      await recording.start('document', false, 'alice');
      const { error, status } = recording.snapshot();
      expect(status).toBe('idle');
      expect(error).toContain(cause);
      expect(error).toContain(action);
      expect(error).not.toContain('Raw browser error');
    },
  );

  it.each(['AbortError', 'NotAllowedError'])(
    'explains a %s from the tab picker as unshared tab audio',
    async (name) => {
      vi.stubGlobal('window', new EventTarget());
      const getDisplayMedia = vi
        .fn()
        .mockRejectedValue(new DOMException('Raw browser error', name));
      const getUserMedia = vi.fn();
      vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, getDisplayMedia } });
      const recording = new BrowserRecording();
      await recording.start('document', true, 'alice');
      expect(recording.snapshot()).toMatchObject({
        status: 'idle',
        error:
          'Tab audio wasn’t shared. Retry, choose a browser tab, and turn on “Share tab audio”.',
      });
      expect(getUserMedia).not.toHaveBeenCalled();
    },
  );

  it('requests the microphone again on Retry and continues with the new stream', async () => {
    vi.stubGlobal('window', new EventTarget());
    const stop = vi.fn();
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Requested device not found', 'NotFoundError'))
      .mockResolvedValueOnce({ getTracks: () => [{ stop }] });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const get = vi.spyOn(meetingApi, 'get').mockRejectedValue(new Error('Meeting unavailable'));
    const recording = new BrowserRecording();
    await recording.start('document', false, 'alice');
    expect(recording.snapshot().error).toContain('No microphone found.');
    expect(get).not.toHaveBeenCalled();

    recording.retry();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(recording.snapshot()).toMatchObject({ status: 'starting', error: null });
    await vi.waitFor(() =>
      expect(recording.snapshot()).toMatchObject({ status: 'idle', error: 'Meeting unavailable' }),
    );
    expect(get).toHaveBeenCalledWith('document', { recording: true, transcript: true });
    expect(stop).toHaveBeenCalledOnce();
  });

  it('requests tab sharing while activation is fresh and explains missing audio with resource cleanup', async () => {
    vi.stubGlobal('window', new EventTarget());
    const video = { stop: vi.fn() };
    const getUserMedia = vi.fn();
    const getDisplayMedia = vi.fn(async () => ({
      getVideoTracks: () => [video],
      getAudioTracks: () => [],
      getTracks: () => [video],
    }));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, getDisplayMedia } });
    const recording = new BrowserRecording();
    await recording.start('document', true, 'alice');
    expect(getDisplayMedia).toHaveBeenCalledWith({ audio: true, video: true });
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(recording.snapshot().error).toContain('Share tab audio');
    expect(recording.snapshot().status).toBe('idle');
    expect(video.stop).toHaveBeenCalled();
  });
});
