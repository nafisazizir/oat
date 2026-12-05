import { describe, expect, it } from 'vitest';

import { checkListenUrl } from './stt-credentials.ts';

describe('checkListenUrl', () => {
  it('wss anywhere, ws only on loopback, no credentials', () => {
    expect(checkListenUrl('wss://ai-gateway.vercel.sh/v4/ai/transcription-model')).toBe(
      'wss://ai-gateway.vercel.sh/v4/ai/transcription-model',
    );
    expect(checkListenUrl('ws://127.0.0.1:1/x')).toBe('ws://127.0.0.1:1/x');
    expect(() => checkListenUrl('ws://evil.example/x')).toThrow(/wss/);
    expect(() => checkListenUrl('https://ai-gateway.vercel.sh/v4/ai/transcription-model')).toThrow(
      /wss/,
    );
    expect(() => checkListenUrl('wss://u:p@ai-gateway.vercel.sh/')).toThrow(/credentials/);
    expect(() => checkListenUrl('nope')).toThrow(/not a URL/);
  });
});
