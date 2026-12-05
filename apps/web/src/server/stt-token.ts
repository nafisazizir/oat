import type { RateLimiter } from '@oat/auth';
import { LIVE_TRANSCRIPTION_MODEL } from '@oat/stt/gateway-live';
import { createGateway } from 'ai';

import type { SttTokenResponse } from '@/lib/api-types';

import { ApiError, errorResponse, toApiError, unauthorized } from './api/errors';
import { isTrustedWrite } from './api/route';

/*
 * `POST /api/stt/token` (task 2.5, D-17): the desktop never holds a long-lived STT key. A signed-in client
 * (cookie or `Authorization: Bearer`) gets a short-lived token from the provider's grant endpoint plus the
 * live websocket URL it is valid for, from AI Gateway or the local mock.
 * Each call asks the provider for a fresh token: tokens are never cached or shared between users.
 *
 *   200 { accessToken, expiresIn, listenUrl, keyterms } · 401 no session · 403 cross-site cookie request
 *   · 503 stt_unavailable (no provider configured in production, or the grant failed)
 */

/** Requested lifetime. Tokens are only needed to open a connection (reconnects ask again). */
export const STT_TOKEN_TTL_SECONDS = 60;
const GRANT_TIMEOUT_MS = 5_000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
type SttEnv = Readonly<Record<string, string | undefined>>;

export type SttTokenDeps = {
  /** Better Auth session lookup (cookie or bearer). */
  getSession(headers: Headers): Promise<{ user: { id: string } } | null>;
  allowedOrigins(): readonly string[];
  env(): SttEnv;
  rateLimiter(): RateLimiter;
  fetch?: typeof globalThis.fetch;
  onError?: (message: string, error?: unknown) => void;
  /**
   * The user's "About me" vocabulary, offered to the client as STT keyterms (4.6, D-17). Best effort: a
   * failure here never costs the user their token.
   */
  keyterms?: (userId: string) => Promise<string[]>;
};

/**
 * Bound the profile vocabulary passed to the model.
 */
export const KEYTERM_LIMITS = { terms: 50, termChars: 40, queryBytes: 2048 } as const;

/** The first terms that fit the budget (over-long terms skipped, duplicates dropped, order kept). */
export function capKeyterms(terms: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const raw of terms) {
    const term = raw.replace(/\s+/g, ' ').trim();
    const key = term.toLowerCase();
    if (!term || term.length > KEYTERM_LIMITS.termChars || seen.has(key)) continue;
    const cost = `&keyterm=${encodeURIComponent(term)}`.length;
    if (bytes + cost > KEYTERM_LIMITS.queryBytes) break;
    seen.add(key);
    out.push(term);
    bytes += cost;
    if (out.length === KEYTERM_LIMITS.terms) break;
  }
  return out;
}

const unavailable = () =>
  new ApiError(503, 'stt_unavailable', 'Live transcription is unavailable right now.');
const missingGrantKey = () =>
  new ApiError(
    503,
    'stt_unavailable',
    'Live transcription requires a server-side AI_GATEWAY_API_KEY. Ask your administrator to configure it.',
  );

const STT_REQUESTS_PER_MINUTE = { 'stt-token': 30, 'stt-transcribe': 20 } as const;

export async function limitStt(
  rateLimiter: SttTokenDeps['rateLimiter'],
  operation: keyof typeof STT_REQUESTS_PER_MINUTE,
  userId: string,
) {
  const hit = await rateLimiter().hit(
    `${operation}:${userId}`,
    STT_REQUESTS_PER_MINUTE[operation],
    60,
  );
  if (!hit.allowed) {
    throw new ApiError(429, 'rate_limited', 'Too many transcription requests. Try again shortly.', {
      retryAfter: hit.retryAfter,
    });
  }
}

export function createSttTokenRoute(deps: SttTokenDeps): (request: Request) => Promise<Response> {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const onError = deps.onError ?? ((message, error) => console.error(message, error ?? ''));
  return async (request) => {
    try {
      if (!isTrustedWrite(request, deps.allowedOrigins())) {
        throw new ApiError(403, 'cross_site', 'Cross-site request refused.');
      }
      const session = await deps.getSession(request.headers);
      if (!session) throw unauthorized();
      await limitStt(deps.rateLimiter, 'stt-token', session.user.id);

      const env = deps.env();
      let grant: { token: string; url: string };
      try {
        grant = await sttGateway(
          env,
          (input, init) =>
            doFetch(input, {
              ...init,
              redirect: 'error',
              signal: AbortSignal.timeout(GRANT_TIMEOUT_MS),
            }),
          'realtime',
        ).gateway.experimental_transcription.getToken({
          model: LIVE_TRANSCRIPTION_MODEL,
          expiresAfterSeconds: STT_TOKEN_TTL_SECONDS,
        });
      } catch (error) {
        if (error instanceof ApiError) throw error;
        onError('stt-token: Gateway could not mint a transcription token');
        throw unavailable();
      }
      let keyterms: string[] = [];
      if (deps.keyterms) {
        try {
          keyterms = capKeyterms(await deps.keyterms(session.user.id));
        } catch (error) {
          onError('stt-token: could not read the profile vocabulary', error);
        }
      }
      const payload: SttTokenResponse = {
        accessToken: grant.token,
        expiresIn: STT_TOKEN_TTL_SECONDS,
        listenUrl: grant.url,
        keyterms,
      };
      return Response.json(payload, { headers: { 'cache-control': 'no-store' } });
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError) return errorResponse(apiError);
      throw error;
    }
  };
}

export function sttGateway(
  env: SttEnv,
  fetch?: typeof globalThis.fetch,
  mode: 'batch' | 'realtime' = 'batch',
) {
  const apiKey = env.AI_GATEWAY_API_KEY?.trim();
  const oidc = env.VERCEL_OIDC_TOKEN?.trim() || env.VERCEL?.trim();
  if (apiKey || oidc) {
    if (!apiKey && mode === 'realtime') throw missingGrantKey();
    return {
      mock: false,
      gateway: createGateway({
        apiKey,
        baseURL: env.AI_GATEWAY_BASE_URL?.trim() || undefined,
        fetch,
      }),
    };
  }
  const mock = new URL(env.MOCKS_URL?.trim() || 'http://localhost:14010');
  if (env.NODE_ENV === 'production' && (!env.MOCKS_URL?.trim() || !LOOPBACK.has(mock.hostname))) {
    if (mode === 'realtime') throw missingGrantKey();
    throw new Error('No AI Gateway credential configured');
  }
  return {
    mock: true,
    gateway: createGateway({
      apiKey: 'oat-local-mock',
      baseURL: new URL('/stt', mock).toString(),
      fetch,
    }),
  };
}
