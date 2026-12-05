import { createMemoryRateLimiter } from '@oat/auth';
import { startMocks, sttProvider, type RunningMocks } from '@oat/mocks';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { denies } from './api/authz-markers';
import { BASE, createHarness, type Harness, type TestUser } from './api/test-harness';
import { createSttTranscribeRoute } from './stt-transcribe';

let harness: Harness;
let mocks: RunningMocks;
let user: TestUser;
let route: ReturnType<typeof createSttTranscribeRoute>;
const limiter = createMemoryRateLimiter();

beforeAll(async () => {
  [harness, mocks] = await Promise.all([createHarness(), startMocks({ providers: [sttProvider] })]);
  user = await harness.signUp('stt-batch');
  route = createSttTranscribeRoute({
    getSession: (headers) => harness.auth.api.getSession({ headers }),
    allowedOrigins: () => [BASE],
    env: () => ({ MOCKS_URL: mocks.url }),
    rateLimiter: () => limiter,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all([harness?.close(), mocks?.close()]);
});

function wav() {
  const bytes = Buffer.alloc(44 + 2 * 16_000);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16_000, 24);
  bytes.writeUInt32LE(32_000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  for (let i = 0; i < 16_000; i++) {
    bytes.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / 16_000)), 44 + i * 2);
  }
  return bytes;
}

const post = (headers: Record<string, string>, body: BodyInit = wav(), handler = route) =>
  handler(
    new Request(`${BASE}/api/stt/transcribe?source=system&offsetMs=2000`, {
      method: 'POST',
      headers: { 'content-type': 'audio/wav', ...headers },
      body,
    }),
  );

describe('POST /api/stt/transcribe', () => {
  it('refuses anonymous and cross-site cookie callers before forwarding audio', async () => {
    denies('POST /api/stt/transcribe');
    expect((await post({ origin: BASE })).status).toBe(401);
    expect((await post({ origin: 'https://example.com', cookie: user.cookie })).status).toBe(403);
    expect(mocks.log.list({ provider: 'stt' })).toEqual([]);
  });

  it('transcribes mono PCM through the AI SDK and offsets the result to the recording clock', async () => {
    const bearer = { authorization: `Bearer ${user.bearer}` };
    expect((await post(bearer, 'invalid WAV')).status).toBe(400);
    const response = await post(bearer);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      durationMs: 1000,
      segments: [{ source: 'system', text: 'Let us', startMs: 2040, isFinal: true }],
    });
    expect(mocks.log.list({ provider: 'stt' })).toMatchObject([
      {
        path: '/stt/transcription-model',
        status: 200,
        headers: { 'ai-model-id': 'elevenlabs/scribe-v2' },
      },
    ]);
  });

  it('rate limits the signed-in account before uploading audio to Gateway', async () => {
    const hit = vi.fn(async () => ({ allowed: false, count: 21, retryAfter: 17 }));
    const fetch = vi.fn(globalThis.fetch);
    const handler = createSttTranscribeRoute({
      getSession: async () => ({ user: { id: 'batch-user' } }),
      allowedOrigins: () => [BASE],
      env: () => ({ MOCKS_URL: mocks.url }),
      fetch,
      rateLimiter: () => ({ hit, close: async () => {} }),
    });
    const response = await post({ authorization: `Bearer ${user.bearer}` }, wav(), handler);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('17');
    expect(hit).toHaveBeenCalledWith('stt-transcribe:batch-user', 20, 60);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('supports OIDC-only batch transcription without a realtime grant key', async () => {
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
    const oidc = `eyJhbGciOiJIUzI1NiJ9.${payload.toString('base64url')}.test-signature`;
    vi.stubEnv('AI_GATEWAY_API_KEY', undefined);
    vi.stubEnv('VERCEL_OIDC_TOKEN', oidc);
    try {
      const fetch = vi.fn(globalThis.fetch);
      const handler = createSttTranscribeRoute({
        getSession: async () => ({ user: { id: 'batch-oidc-user' } }),
        allowedOrigins: () => [BASE],
        env: () => ({ VERCEL_OIDC_TOKEN: oidc, AI_GATEWAY_BASE_URL: `${mocks.url}/stt` }),
        fetch,
        rateLimiter: () => limiter,
      });
      const response = await post({ authorization: `Bearer ${user.bearer}` }, wav(), handler);
      expect(response.status).toBe(200);
      expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('authorization')).toBe(
        `Bearer ${oidc}`,
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
