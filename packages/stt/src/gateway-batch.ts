import type { SttBatchResult, SttSource, SttWord } from './types.ts';

export const BATCH_TRANSCRIPTION_MODEL = 'elevenlabs/scribe-v2';
export const STT_BATCH_CHUNK_MS = 60_000;
export const STT_BATCH_MAX_BYTES = 2_000_000;
const UTTERANCE_GAP_MS = 800;

type TimedText = { text: string; startSecond: number; endSecond: number };

export function mapGatewayBatch(
  transcript: {
    text: string;
    segments: TimedText[];
    words?: TimedText[];
    durationInSeconds?: number;
  },
  source: SttSource,
  offsetMs: number,
  audioDurationMs: number,
): SttBatchResult {
  const durationMs = Math.round(audioDurationMs);
  const at = (seconds: number) =>
    Math.round(offsetMs + Math.max(0, Math.min(durationMs, seconds * 1000)));
  const groups: SttWord[][] = [];
  for (const item of transcript.words ?? transcript.segments) {
    const text = item.text.trim();
    if (!text || !Number.isFinite(item.startSecond) || !Number.isFinite(item.endSecond)) continue;
    const startMs = at(item.startSecond);
    const endMs = at(item.endSecond);
    if (endMs <= startMs) continue;
    const word = {
      word: text.toLowerCase().replace(/^\p{P}+|\p{P}+$/gu, '') || text,
      punctuatedWord: text,
      startMs,
      endMs,
    };
    const last = groups.at(-1)?.at(-1);
    if (!last || startMs - last.endMs >= UTTERANCE_GAP_MS) groups.push([word]);
    else groups.at(-1)!.push(word);
  }
  const segments = groups.map((words) => ({
    source,
    startMs: words[0]!.startMs,
    endMs: words.at(-1)!.endMs,
    text: words.map((word) => word.punctuatedWord).join(' '),
    isFinal: true,
    speechFinal: true,
    words,
  }));
  if (!segments.length && transcript.text.trim()) {
    return {
      durationMs,
      segments: [
        {
          source,
          startMs: offsetMs,
          endMs: offsetMs + durationMs,
          text: transcript.text.trim(),
          isFinal: true,
          speechFinal: true,
        },
      ],
    };
  }
  return { durationMs, segments };
}
