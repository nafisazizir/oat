import type { BackoffOptions } from './backoff.ts';
import type { SttSource, SttWord } from './types.ts';

export const LIVE_TRANSCRIPTION_MODEL = 'elevenlabs/scribe-v2-realtime';
export const GATEWAY_TRANSCRIPTION_PROTOCOL = 'ai-gateway-transcription.v1';
export const GATEWAY_AUTH_PREFIX = 'ai-gateway-auth.';
export const GATEWAY_AUDIO_DONE = 'transcription-stream.audio-done';

export interface SttGrant {
  listenUrl: string;
  accessToken: string;
  expiresIn: number;
  keyterms: string[];
}

export interface GatewayStreamOptions {
  getToken: () => Promise<SttGrant>;
  extraQuery?: (source: SttSource, offsetMs?: number) => Record<string, string>;
  finishTimeoutMs?: number;
  replayBufferMs?: number;
  reconnect?: Partial<BackoffOptions>;
}

export function startFrame(sampleRate: number, keyterms: readonly string[], language?: string) {
  const languageCode = language?.split('-')[0];
  return JSON.stringify({
    type: 'transcription-stream.start',
    inputAudioFormat: { type: 'audio/pcm', rate: sampleRate },
    includeRawChunks: true,
    providerOptions: {
      elevenlabs: {
        ...(languageCode && languageCode !== 'multi' ? { languageCode } : {}),
        streaming: {
          commitStrategy: 'vad',
          includeTimestamps: true,
          enableLogging: false,
          ...(keyterms.length ? { keyterms } : {}),
        },
      },
    },
  });
}

interface TimestampedWord {
  type?: string;
  text?: string;
  start?: number;
  end?: number;
}

export interface GatewayPart {
  type?: string;
  text?: string;
  startSecond?: number;
  endSecond?: number;
  durationInSeconds?: number;
  rawValue?: {
    message_type?: string;
    text?: string;
    words?: TimestampedWord[];
  };
}

export function timestampedCommit(part: GatewayPart, at: (seconds: number) => number) {
  const raw = part.rawValue;
  if (
    part.type !== 'raw' ||
    (raw?.message_type !== 'committed_transcript_with_timestamps' &&
      raw?.message_type !== 'final_transcript_with_timestamps')
  )
    return;
  const words: SttWord[] = (Array.isArray(raw.words) ? raw.words : []).flatMap((word) =>
    word?.type !== 'spacing' &&
    word?.type !== 'audio_event' &&
    typeof word?.text === 'string' &&
    word.text.trim() &&
    typeof word.start === 'number' &&
    Number.isFinite(word.start) &&
    typeof word.end === 'number' &&
    Number.isFinite(word.end)
      ? [
          {
            word: word.text.toLowerCase().replace(/^\p{P}+|\p{P}+$/gu, '') || word.text,
            punctuatedWord: word.text,
            startMs: at(word.start),
            endMs: at(word.end),
          },
        ]
      : [],
  );
  return { text: typeof raw.text === 'string' ? raw.text : '', words };
}
