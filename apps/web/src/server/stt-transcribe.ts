import {
  BATCH_TRANSCRIPTION_MODEL,
  mapGatewayBatch,
  STT_BATCH_MAX_BYTES,
} from '@oat/stt/gateway-batch';
import { transcribe } from 'ai';

import { ApiError, badRequest, errorResponse, toApiError, unauthorized } from './api/errors';
import { isTrustedWrite } from './api/route';
import { limitStt, sttGateway, type SttTokenDeps } from './stt-token';

export function createSttTranscribeRoute(deps: Omit<SttTokenDeps, 'keyterms'>) {
  return async (request: Request): Promise<Response> => {
    try {
      if (!isTrustedWrite(request, deps.allowedOrigins())) {
        throw new ApiError(403, 'cross_site', 'Cross-site request refused.');
      }
      const session = await deps.getSession(request.headers);
      if (!session) throw unauthorized();
      await limitStt(deps.rateLimiter, 'stt-transcribe', session.user.id);
      const params = new URL(request.url).searchParams;
      const source = params.get('source');
      const offsetMs = Number(params.get('offsetMs') ?? 0);
      const sampleRate = 16_000;
      const wavHeaderBytes = 44;
      const mime = request.headers.get('content-type');
      if (
        (source !== 'mic' && source !== 'system') ||
        !Number.isSafeInteger(offsetMs) ||
        offsetMs < 0 ||
        mime !== 'audio/wav'
      ) {
        throw badRequest('Expected mono PCM WAV audio and a recording offset.');
      }
      if (Number(request.headers.get('content-length')) > STT_BATCH_MAX_BYTES) {
        throw new ApiError(413, 'bad_request', 'Audio chunk is too large.');
      }
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length > STT_BATCH_MAX_BYTES)
        throw new ApiError(413, 'bad_request', 'Audio chunk is too large.');
      const header = new DataView(bytes.buffer);
      if (
        bytes.length <= wavHeaderBytes ||
        (bytes.length - wavHeaderBytes) % 2 !== 0 ||
        header.getUint32(0) !== 0x52494646 ||
        header.getUint32(8) !== 0x57415645 ||
        header.getUint16(20, true) !== 1 ||
        header.getUint16(22, true) !== 1 ||
        header.getUint32(24, true) !== sampleRate ||
        header.getUint16(34, true) !== 16 ||
        header.getUint32(36) !== 0x64617461 ||
        header.getUint32(40, true) !== bytes.length - wavHeaderBytes
      ) {
        throw badRequest('Expected a 16 kHz mono 16-bit PCM WAV.');
      }
      const fixture = params.get('fixture');
      const languageCode = params.get('language')?.split('-')[0];
      const env = deps.env();
      let mock = false;
      const doFetch = deps.fetch ?? globalThis.fetch;
      try {
        const backend = sttGateway(env, (input, init) => {
          if (mock && fixture) {
            const url = new URL(String(input));
            url.searchParams.set('mock_fixture', fixture);
            url.searchParams.set('mock_channel', source);
            url.searchParams.set('mock_offset_ms', String(offsetMs));
            input = url;
          }
          return doFetch(input, { ...init, redirect: 'error' });
        });
        mock = backend.mock;
        const result = await transcribe({
          model: backend.gateway.transcription(BATCH_TRANSCRIPTION_MODEL),
          audio: bytes,
          maxRetries: 0,
          abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]),
          providerOptions: {
            elevenlabs: {
              diarize: false,
              tagAudioEvents: false,
              timestampsGranularity: 'word',
              ...(languageCode && languageCode !== 'multi' ? { languageCode } : {}),
            },
          },
        });
        return Response.json(
          mapGatewayBatch(
            result,
            source,
            offsetMs,
            ((bytes.length - wavHeaderBytes) * 500) / sampleRate,
          ),
        );
      } catch {
        (deps.onError ?? console.error)('stt-transcribe: Gateway transcription failed');
        throw new ApiError(503, 'stt_unavailable', 'Transcription is unavailable right now.');
      }
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError) return errorResponse(apiError);
      throw error;
    }
  };
}
