import 'server-only';

import { resolveAiBackend } from '@oat/ai/provider';
import { isLoopbackUrl } from '@oat/auth';
import { isRealGoogleCalendar, resolveGoogleCalendarBaseUrl } from '@oat/calendar/google';
import { type NotionConfig, resolveNotionConfig } from '@oat/integrations-notion/config';
import { resolveDeepgramEndpoints } from '@oat/stt/deepgram-config';
import { z } from 'zod';

/**
 * Typed server environment (D-11 variables, documented in `.env.example`).
 *
 * The repo-root `.env` is loaded by `next.config.ts`. Every value here has a counterpart in
 * `.env.example`, so the app boots against the local compose stack with nothing but those defaults.
 * Blank provider keys can select local mocks in development and tests.
 *
 * Server-only (enforced by the `server-only` import): a client import fails the build.
 */

/** Empty strings (`KEY=` in `.env`) count as unset. */
const optional = z
  .string()
  .trim()
  .transform((value) => (value === '' ? undefined : value))
  .optional();

const url = z.url();
const googleIssuer = (issuer: string) =>
  issuer.replace(/\/+$/, '') === 'https://accounts.google.com';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  DATABASE_URL: url,
  REDIS_URL: url,

  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: url,
  BETTER_AUTH_TRUSTED_ORIGINS: optional,
  AUTH_MAX_TEAM_WORKSPACES: optional.pipe(z.string().regex(/^\d+$/).optional()),

  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: optional,
  SMTP_PASSWORD: optional,
  SMTP_FROM: z.string().min(1),
  MAILPIT_URL: url.optional(),

  OAUTH_GOOGLE_ISSUER: url,
  OAUTH_GOOGLE_CLIENT_ID: z.string().min(1),
  OAUTH_GOOGLE_CLIENT_SECRET: z.string().min(1),

  MOCKS_URL: optional.pipe(url.optional()),
  OAT_LOCAL_MOCKS: optional.pipe(z.enum(['0', '1']).optional()),
  AI_GATEWAY_API_KEY: optional,
  AI_GATEWAY_BASE_URL: optional.pipe(url.optional()),
  AI_BASE_URL: optional.pipe(url.optional()),
  VERCEL: optional,
  VERCEL_OIDC_TOKEN: optional,
  DEEPGRAM_API_KEY: optional,
  DEEPGRAM_BASE_URL: optional.pipe(url.optional()),
  /** Google Calendar API origin (blank: Google with a real issuer, else ${MOCKS_URL}/gcal). */
  GOOGLE_CALENDAR_BASE_URL: optional.pipe(url.optional()),
  /** Notion API origin (blank: api.notion.com with a client id, else ${MOCKS_URL}/notion). */
  NOTION_BASE_URL: optional.pipe(url.optional()),
  /** Notion public-integration OAuth client (blank: the mock's dev client). */
  NOTION_OAUTH_CLIENT_ID: optional,
  NOTION_OAUTH_CLIENT_SECRET: optional,

  /**
   * Desktop sign-in (1.8): the "copy the link for the app" fallback on `/desktop/sign-in`, for dev builds
   * whose Electron binary isn't the registered `oat://` handler. On by default outside production,
   * `0` turns it off; never in production (setting `1` there is refused).
   */
  OAT_DESKTOP_DEV_HANDOFF: optional.pipe(z.enum(['0', '1']).optional()),
});

export type ServerEnv = z.infer<typeof envSchema>;

function productionIssues(source: Record<string, string | undefined>): string[] {
  if (source.NODE_ENV !== 'production') return [];

  const problems: string[] = [];
  if (source.OAT_DESKTOP_DEV_HANDOFF?.trim() === '1') {
    problems.push(
      '  OAT_DESKTOP_DEV_HANDOFF: must not be enabled in production (a copyable sign-in code invites phishing)',
    );
  }

  const appUrl = url.safeParse(source.BETTER_AUTH_URL);
  if (source.OAT_LOCAL_MOCKS?.trim() === '1') {
    if (appUrl.success && isLoopbackUrl(appUrl.data)) {
      if (!source.MOCKS_URL?.trim()) problems.push('  MOCKS_URL: required with OAT_LOCAL_MOCKS=1');
      return problems;
    }
    problems.push('  OAT_LOCAL_MOCKS: only allowed with a loopback BETTER_AUTH_URL');
  }
  if (source.MOCKS_URL?.trim()) problems.push('  MOCKS_URL: unset for production');
  if (
    !source.AI_GATEWAY_API_KEY?.trim() &&
    !source.VERCEL?.trim() &&
    !source.VERCEL_OIDC_TOKEN?.trim() &&
    !source.AI_BASE_URL?.trim()
  ) {
    problems.push(
      '  AI_GATEWAY_API_KEY: required unless using Vercel OIDC or an explicit AI_BASE_URL',
    );
  }
  if (source.OAUTH_GOOGLE_ISSUER && !googleIssuer(source.OAUTH_GOOGLE_ISSUER)) {
    problems.push('  OAUTH_GOOGLE_ISSUER: must be https://accounts.google.com in production');
  }
  const notionId = source.NOTION_OAUTH_CLIENT_ID?.trim();
  const notionSecret = source.NOTION_OAUTH_CLIENT_SECRET?.trim();
  if (notionId || notionSecret || source.NOTION_BASE_URL?.trim()) {
    if (!notionId) problems.push('  NOTION_OAUTH_CLIENT_ID: required when Notion is configured');
    if (!notionSecret)
      problems.push('  NOTION_OAUTH_CLIENT_SECRET: required when Notion is configured');
  }
  return problems;
}

export class EnvError extends Error {
  override name = 'EnvError';
}

/** Validates an env record. Throws an `EnvError` naming every bad variable (never their values). */
export function parseEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = envSchema.safeParse(source);
  const required = productionIssues(source);
  if (result.success && required.length === 0) return result.data;
  const invalid = result.success
    ? []
    : result.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
  const hint =
    source.NODE_ENV === 'production'
      ? 'Set the production environment variables below'
      : 'Copy .env.example to .env (pnpm dev:up does this) and fix';
  throw new EnvError(`Invalid environment. ${hint}:\n${[...invalid, ...required].join('\n')}`);
}

let cached: ServerEnv | undefined;

/** The validated server env, cached after startup in production or first use in development. */
export function serverEnv(): ServerEnv {
  cached ??= parseEnv(process.env);
  return cached;
}

/**
 * Whether `/desktop/sign-in` offers the copy-link fallback. Never in production: a sign-in code someone
 * can be talked into copying and pasting elsewhere is an account-takeover path (1.8 security review).
 */
export function desktopDevHandoff(env: Pick<ServerEnv, 'NODE_ENV' | 'OAT_DESKTOP_DEV_HANDOFF'>) {
  return env.NODE_ENV !== 'production' && env.OAT_DESKTOP_DEV_HANDOFF !== '0';
}

/** Which integrations talk to a real provider vs the local mock. */
export function integrationModes(env: ServerEnv) {
  const ai = resolveAiBackend({
    AI_GATEWAY_API_KEY: env.AI_GATEWAY_API_KEY,
    AI_BASE_URL: env.AI_BASE_URL,
    VERCEL: env.VERCEL,
    VERCEL_OIDC_TOKEN: env.VERCEL_OIDC_TOKEN,
    MOCKS_URL: env.MOCKS_URL,
    NODE_ENV: env.NODE_ENV,
  });
  const stt = resolveDeepgramEndpoints({
    DEEPGRAM_API_KEY: env.DEEPGRAM_API_KEY,
    DEEPGRAM_BASE_URL: env.DEEPGRAM_BASE_URL,
    MOCKS_URL: env.MOCKS_URL,
  });
  return {
    ai: ai.kind === 'gateway' ? 'real' : 'mock',
    stt: stt.mock ? 'mock' : 'real',
    oauth: googleIssuer(env.OAUTH_GOOGLE_ISSUER) ? 'real' : 'mock',
    calendar: isRealGoogleCalendar(googleCalendarBaseUrl(env)) ? 'real' : 'mock',
    notion: notionConfig(env)?.mode ?? 'off',
  } as const;
}

/** Google Calendar API base URL (`@oat/calendar/google` rules: explicit, real Google, else the mock). */
export function googleCalendarBaseUrl(env: ServerEnv): string {
  return resolveGoogleCalendarBaseUrl({
    GOOGLE_CALENDAR_BASE_URL: env.GOOGLE_CALENDAR_BASE_URL,
    OAUTH_GOOGLE_ISSUER: env.OAUTH_GOOGLE_ISSUER,
    MOCKS_URL: env.MOCKS_URL,
    NODE_ENV: env.NODE_ENV,
  });
}

/** Notion API + OAuth client (`@oat/integrations-notion` rules); `null` when not configured (production). */
export function notionConfig(env: ServerEnv): NotionConfig | null {
  return resolveNotionConfig({
    NOTION_BASE_URL: env.NOTION_BASE_URL,
    NOTION_OAUTH_CLIENT_ID: env.NOTION_OAUTH_CLIENT_ID,
    NOTION_OAUTH_CLIENT_SECRET: env.NOTION_OAUTH_CLIENT_SECRET,
    MOCKS_URL: env.MOCKS_URL,
    NODE_ENV: env.NODE_ENV,
  });
}
