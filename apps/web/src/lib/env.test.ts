import { readFileSync } from 'node:fs';
import { parseEnv as parseDotenv } from 'node:util';

import { describe, expect, it } from 'vitest';

import { desktopDevHandoff, EnvError, integrationModes, notionConfig, parseEnv } from './env';

const example = parseDotenv(
  readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf8'),
) as Record<string, string>;

const production = {
  ...example,
  NODE_ENV: 'production',
  MOCKS_URL: undefined,
  OAUTH_GOOGLE_ISSUER: 'https://accounts.google.com',
  AI_GATEWAY_API_KEY: 'gateway-key',
};

describe('parseEnv', () => {
  it('accepts the .env.example defaults as-is (the app boots on a fresh checkout)', () => {
    const env = parseEnv(example);
    expect(env.DATABASE_URL).toBe('postgres://oat:oat@localhost:54329/oat');
    expect(env.SMTP_PORT).toBe(11025);
    expect(env.NODE_ENV).toBe('development');
  });

  it('treats blank keys as unset', () => {
    const env = parseEnv(example);
    expect(env.AI_GATEWAY_API_KEY).toBeUndefined();
    expect(env.AI_GATEWAY_BASE_URL).toBeUndefined();
    expect(env.SMTP_USER).toBeUndefined();
  });

  it('names every missing or malformed variable, without echoing values', () => {
    const secret = 'not-a-url-but-maybe-a-secret';
    const run = () =>
      parseEnv({ ...example, DATABASE_URL: undefined, MOCKS_URL: secret, SMTP_PORT: 'abc' });
    expect(run).toThrow(EnvError);
    try {
      run();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('MOCKS_URL');
      expect(message).toContain('SMTP_PORT');
      expect(message).not.toContain(secret);
    }
  });

  it('rejects a malformed optional base URL', () => {
    expect(() => parseEnv({ ...example, AI_GATEWAY_BASE_URL: 'nope' })).toThrow(
      /AI_GATEWAY_BASE_URL/,
    );
  });

  it('lists missing core and provider configuration together in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(
      /DATABASE_URL[\s\S]+SMTP_HOST[\s\S]+OAUTH_GOOGLE_ISSUER[\s\S]+AI_GATEWAY_API_KEY/,
    );
  });

  it('accepts production configuration with one Gateway key for AI and STT', () => {
    expect(integrationModes(parseEnv(production))).toMatchObject({ ai: 'real', stt: 'real' });
  });

  it.each([
    ['VERCEL', '1'],
    ['VERCEL_OIDC_TOKEN', 'oidc'],
    ['AI_BASE_URL', 'https://ai.example.com/v1'],
  ])('requires a realtime grant key in production even with %s', (name, value) => {
    expect(() => parseEnv({ ...production, AI_GATEWAY_API_KEY: ' ', [name]: value })).toThrow(
      'AI_GATEWAY_API_KEY: required to mint realtime transcription grants',
    );
  });

  it('does not silently use dev providers in production', () => {
    expect(() => parseEnv({ ...example, NODE_ENV: 'production' })).toThrow(
      /MOCKS_URL[\s\S]+AI_GATEWAY_API_KEY[\s\S]+OAUTH_GOOGLE_ISSUER/,
    );
  });

  it('allows explicit local mock mode for production-build tests, but not on a public URL', () => {
    const local = { ...example, NODE_ENV: 'production', OAT_LOCAL_MOCKS: '1' };
    expect(integrationModes(parseEnv(local)).notion).toBe('mock');
    expect(() => parseEnv({ ...local, BETTER_AUTH_URL: 'https://oat.example.com' })).toThrow(
      /OAT_LOCAL_MOCKS/,
    );
  });

  it.each([undefined, ' '])('requires MOCKS_URL in production mock mode (%s)', (MOCKS_URL) => {
    expect(() =>
      parseEnv({ ...example, NODE_ENV: 'production', OAT_LOCAL_MOCKS: '1', MOCKS_URL }),
    ).toThrow('MOCKS_URL: required with OAT_LOCAL_MOCKS=1');
  });

  it('requires both credentials when the optional Notion provider is configured', () => {
    expect(() => parseEnv({ ...production, NOTION_OAUTH_CLIENT_ID: 'id' })).toThrow(
      /NOTION_OAUTH_CLIENT_SECRET/,
    );
  });
});

describe('integrationModes', () => {
  it('uses the mocks by default', () => {
    expect(integrationModes(parseEnv(example))).toEqual({
      ai: 'mock',
      stt: 'mock',
      oauth: 'mock',
      calendar: 'mock',
      notion: 'mock',
    });
  });

  it('switches to the real provider when a key or the real issuer is set', () => {
    const env = parseEnv({
      ...example,
      AI_GATEWAY_API_KEY: 'k',
      OAUTH_GOOGLE_ISSUER: 'https://accounts.google.com',
      NOTION_OAUTH_CLIENT_ID: 'id',
      NOTION_OAUTH_CLIENT_SECRET: 'secret',
    });
    expect(integrationModes(env)).toEqual({
      ai: 'real',
      stt: 'real',
      oauth: 'real',
      calendar: 'real',
      notion: 'real',
    });
  });

  it('reports Notion off when it isn’t configured in production', () => {
    const env = parseEnv(production);
    expect(integrationModes(env)).toEqual({
      ai: 'real',
      stt: 'real',
      oauth: 'real',
      calendar: 'real',
      notion: 'off',
    });
    expect(
      notionConfig(parseEnv({ ...example, NOTION_BASE_URL: 'https://api.notion.com' })),
    ).toBeNull();
  });

  it.each(['VERCEL', 'VERCEL_OIDC_TOKEN'])(
    'reports Vercel OIDC via %s as real AI and batch STT outside production',
    (name) => {
      const env = parseEnv({ ...example, [name]: 'set' });
      expect(integrationModes(env)).toMatchObject({ ai: 'real', stt: 'real' });
    },
  );
});

describe('desktopDevHandoff', () => {
  it('offers the copy-link fallback only outside production', () => {
    expect(desktopDevHandoff(parseEnv(example))).toBe(true);
    expect(desktopDevHandoff(parseEnv({ ...example, OAT_DESKTOP_DEV_HANDOFF: '0' }))).toBe(false);
    expect(desktopDevHandoff(parseEnv(production))).toBe(false);
    expect(desktopDevHandoff({ NODE_ENV: 'production', OAT_DESKTOP_DEV_HANDOFF: '1' })).toBe(false);
  });

  it('refuses OAT_DESKTOP_DEV_HANDOFF=1 in production', () => {
    expect(() =>
      parseEnv({ ...example, NODE_ENV: 'production', OAT_DESKTOP_DEV_HANDOFF: '1' }),
    ).toThrow(/OAT_DESKTOP_DEV_HANDOFF/);
    expect(() => parseEnv({ ...example, OAT_DESKTOP_DEV_HANDOFF: 'yes' })).toThrow(
      /OAT_DESKTOP_DEV_HANDOFF/,
    );
  });
});
