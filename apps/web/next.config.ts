import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

import manifest from './package.json' with { type: 'json' };
import { workspacePackages } from './src/lib/workspace-packages';

/** Walks up from the cwd to the monorepo root (the folder with `pnpm-workspace.yaml`). */
function findRepoRoot(from = process.cwd()): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/**
 * Loads the repo-root `.env` (DEV.md: Next.js on its own only reads `apps/web/.env*`). Variables already
 * set in the shell win: `process.loadEnvFile` never overrides. In `next dev` only, a missing `.env` falls
 * back to `.env.example`, whose defaults point at the local compose stack (D-11), so a fresh checkout boots.
 */
function loadRootEnv(phase: string) {
  const root = findRepoRoot();
  if (!root) return;
  const env = join(root, '.env');
  const example = join(root, '.env.example');
  if (existsSync(env)) process.loadEnvFile(env);
  else if (phase === PHASE_DEVELOPMENT_SERVER && existsSync(example)) process.loadEnvFile(example);
}

function originOf(value: string | undefined, protocols: string[]): string | undefined {
  try {
    const url = new URL(value ?? '');
    if (protocols.includes(url.protocol)) return url.origin;
  } catch {
    // Startup env validation reports malformed URLs; never put raw env values in a response.
  }
}

function securityHeaders(dev: boolean) {
  const localMocks = dev || process.env.OAT_LOCAL_MOCKS === '1';
  const stt = new Set([
    'wss://ai-gateway.vercel.sh',
    originOf(
      process.env.AI_GATEWAY_BASE_URL?.trim().replace(/^http/, 'ws'),
      localMocks ? ['ws:', 'wss:'] : ['wss:'],
    ),
    ...(localMocks
      ? [
          originOf((process.env.MOCKS_URL || 'http://localhost:14010').replace(/^http/, 'ws'), [
            'ws:',
            'wss:',
          ]),
        ]
      : []),
  ]);
  const formTargets = new Set([
    'https://accounts.google.com',
    'https://api.notion.com',
    originOf(process.env.NOTION_BASE_URL, localMocks ? ['http:', 'https:'] : ['https:']),
    ...(localMocks
      ? [
          originOf(process.env.OAUTH_GOOGLE_ISSUER, ['http:', 'https:']),
          originOf(process.env.MOCKS_URL ?? 'http://localhost:14010', ['http:', 'https:']),
        ]
      : []),
  ]);
  const csp = [
    "default-src 'self'",
    // Static Next/React bootstrap + the theme initializer are inline; the recorder uses a blob AudioWorklet.
    `script-src 'self' 'unsafe-inline' blob:${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://lh3.googleusercontent.com",
    "font-src 'self' data:",
    `connect-src 'self' ${[...stt].filter(Boolean).join(' ')}${dev ? ' ws: wss:' : ''}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action 'self' ${[...formTargets].filter(Boolean).join(' ')}`,
    "frame-ancestors 'none'",
  ].join('; ');

  return [
    { key: 'Content-Security-Policy', value: csp },
    ...(!dev ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), geolocation=(), microphone=(self), display-capture=(self)',
    },
  ];
}

export default function config(phase: string): NextConfig {
  loadRootEnv(phase);
  return {
    async headers() {
      return [{ source: '/:path*', headers: securityHeaders(phase === PHASE_DEVELOPMENT_SERVER) }];
    },
    // 1.9: `next build` also emits `.next/standalone` (server.js + only the traced node_modules), which the
    // Docker image ships. Tracing starts at the monorepo root so workspace packages and pnpm's
    // `node_modules/.pnpm` store are included. `next dev` and Vercel ignore it.
    output: 'standalone',
    outputFileTracingRoot: findRepoRoot(),
    // Default `.next`. The desktop e2e (apps/desktop/playwright.config.ts) runs its own `next dev` with
    // `OAT_NEXT_DIST_DIR=.next-desktop-e2e`: a `.next/dev` left behind by that server made the web e2e's
    // `next dev` reload-loop when the two ran back to back in `pnpm run ci`.
    distDir: process.env.OAT_NEXT_DIST_DIR || '.next',
    reactStrictMode: true,
    typedRoutes: true,
    // D-15: every @oat/* dependency is TypeScript source; Next compiles them (derived from package.json).
    transpilePackages: workspacePackages(manifest),
    // The dev indicator would sit on top of the sidebar footer; errors still open the overlay.
    devIndicators: { position: 'bottom-right' },
  };
}
