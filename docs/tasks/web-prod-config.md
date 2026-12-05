# Web production configuration and security headers

## Acceptance

- A production server exits before serving requests if required config is missing. The error lists
  variable names, not values.
- The same build starts with real-provider configuration and no `MOCKS_URL` or `DEEPGRAM_API_KEY`.
- Responses carry the site-wide security headers. Public share pages retain their stricter CSP and
  no-referrer policy.

## Verification

From a checkout without local dotenv files, run `pnpm --filter @oat/web build`, then
`pnpm --filter @oat/web start --port 3179` without provider configuration. The build does not need
secrets; startup should exit with an `Invalid environment` error. Repeat the start with the
[production settings](../DEV.md#switching-a-provider-to-the-real-thing) and no `MOCKS_URL`, then
run `curl -I http://localhost:3179/sign-in`. Placeholder values are sufficient to check startup; they do
not verify external provider connectivity.

Run `pnpm run ci --fast` and, with the local Compose dependencies running,
`DATABASE_URL=postgres://oat:oat@localhost:54329/oat pnpm --filter @oat/web e2e:prod`.

## Production smoke evidence

- `next build`: exit 0 with no provider credentials in the environment.
- `next start` and the standalone server without config: exit 1 and report
  `Invalid environment. Set the production environment variables below:`, naming the missing
  database, Redis, auth, SMTP, Google OAuth and AI Gateway variables.
- With placeholder AI Gateway and Google credentials and no `MOCKS_URL` or `DEEPGRAM_API_KEY`, the same
  artifact started. `HEAD /sign-in` returned `HTTP/1.1 200 OK` with CSP, HSTS, nosniff,
  DENY framing, referrer policy and permissions policy. `GET /api/health` returned
  `{"ok":true,"version":"0.0.0","db":"ok"}`.
- Production Chromium E2E: sign-in and share tests passed. The share response retained one nonce
  CSP and its no-referrer policy; it hydrated and switched themes without CSP violations.
