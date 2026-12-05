'use client';

import { Button } from '@oat/ui/components/button';
import {
  AuthPanel,
  AuthHeader,
  AuthTitle,
  AuthDescription,
  AuthContent,
  AuthDivider,
} from '@oat/ui/components/auth-layout';
import { Field, FieldLabel } from '@oat/ui/components/field';
import { Input } from '@oat/ui/components/input';
import { Spinner } from '@oat/ui/components/spinner';
import { IconBrandGoogle } from '@tabler/icons-react';
import { useEffect, useState } from 'react';

import { authClient, GOOGLE_PROVIDER_ID } from '@/lib/auth-client';
import { useHydrated } from '@/lib/use-hydrated';

const RESEND_COOLDOWN_SECONDS = 30;

type Resend = { step: 'sending' | 'sent' } | { step: 'error'; message: string };
type State =
  | { step: 'form'; pending: 'email' | 'google' | null; error: string | null }
  | {
      step: 'sent';
      email: string;
      resend: Resend | null;
      cooldown: { until: number; seconds: number } | null;
    };

function startCooldown(seconds = RESEND_COOLDOWN_SECONDS) {
  return { until: Date.now() + seconds * 1000, seconds };
}

function formatCooldown(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

/**
 * Magic link (email → "check your email") and Google (redirects to the provider; the mock issuer in
 * dev). Both come back through `/api/auth/*`, which sets the session cookie and redirects to `next`.
 */
export function SignInForm({
  next,
  initialError,
  mailpitUrl,
}: {
  /** Same-origin path to land on after sign-in (already sanitised by the page). */
  next: string;
  initialError: string | null;
  /** Dev only: where sent mail can be read (Mailpit). */
  mailpitUrl?: string;
}) {
  const [state, setState] = useState<State>({ step: 'form', pending: null, error: initialError });
  const pending = state.step === 'form' ? state.pending : null;
  // Until hydrated, a click would do nothing / submit the form natively (see useHydrated).
  const disabled = !useHydrated() || pending !== null;
  const cooldownUntil = state.step === 'sent' ? state.cooldown?.until : undefined;

  useEffect(() => {
    if (cooldownUntil === undefined) return;
    const timer = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setState((current) => {
        if (current.step !== 'sent' || current.cooldown?.until !== cooldownUntil) return current;
        if (current.cooldown.seconds === seconds) return current;
        return { ...current, cooldown: seconds ? { until: cooldownUntil, seconds } : null };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  async function sendLink(email: string) {
    if (state.step === 'sent') {
      if (state.cooldown || state.resend?.step === 'sending') return;
      setState({ ...state, resend: { step: 'sending' } });
    } else {
      if (disabled) return;
      setState({ step: 'form', pending: 'email', error: null });
    }

    let retryAfter = RESEND_COOLDOWN_SECONDS;
    const { error } = await authClient.signIn
      .magicLink(
        { email, callbackURL: next, errorCallbackURL: '/sign-in' },
        {
          onResponse: ({ response }) => {
            if (response.status !== 429) return;
            const seconds = Number(response.headers.get('retry-after'));
            if (Number.isSafeInteger(seconds) && seconds > 0) retryAfter = seconds;
          },
        },
      )
      .catch(() => ({ error: { status: 0 } }));

    if (state.step === 'sent') {
      setState({
        ...state,
        resend: error
          ? {
              step: 'error',
              message:
                error.status === 429
                  ? 'Too many attempts. Try again when the countdown ends.'
                  : 'We couldn’t resend the link. Try again.',
            }
          : { step: 'sent' },
        cooldown: error
          ? error.status === 429
            ? startCooldown(retryAfter)
            : null
          : startCooldown(),
      });
      return;
    }

    if (error) {
      setState({
        step: 'form',
        pending: null,
        error:
          error.status === 429
            ? 'Too many attempts. Wait a minute and try again.'
            : 'We couldn’t send the link. Check the address and try again.',
      });
      return;
    }
    setState({ step: 'sent', email, resend: null, cooldown: startCooldown() });
  }

  async function continueWithGoogle() {
    setState({ step: 'form', pending: 'google', error: null });
    const { error } = await authClient.signIn.social({
      provider: GOOGLE_PROVIDER_ID,
      callbackURL: next,
      errorCallbackURL: '/sign-in',
    });
    // On success the browser is already navigating to the provider.
    if (error) {
      setState({
        step: 'form',
        pending: null,
        error: 'Google sign-in isn’t available right now. Try the email link instead.',
      });
    }
  }

  if (state.step === 'sent') {
    const resending = state.resend?.step === 'sending';
    const resendError = state.resend?.step === 'error' ? state.resend.message : null;
    return (
      <AuthPanel data-testid="magic-link-sent">
        <AuthHeader>
          <AuthTitle>
            <h1>Check your email</h1>
          </AuthTitle>
          <AuthDescription role="status">
            Sign-in link sent to <span className="break-all text-gray-1000">{state.email}</span>. It
            expires in 15 minutes.
          </AuthDescription>
        </AuthHeader>
        <AuthContent className="items-center">
          <div className="flex flex-col items-center gap-1">
            <Button
              type="button"
              variant="secondary"
              className="min-w-36 tabular-nums"
              disabled={resending || state.cooldown !== null}
              onClick={() => void sendLink(state.email)}
            >
              {resending && <Spinner data-icon="inline-start" />}
              {resending
                ? 'Sending…'
                : state.cooldown
                  ? `Resend link in ${formatCooldown(state.cooldown.seconds)}`
                  : 'Resend link'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={resending}
              onClick={() => setState({ step: 'form', pending: null, error: null })}
            >
              Use a different email
            </Button>
            <p
              role="status"
              className={`text-center text-copy-13 not-empty:mt-1 ${resendError ? 'text-red-900' : 'text-gray-900'}`}
            >
              {resendError ??
                (state.resend?.step === 'sent' ? 'A new sign-in link was sent.' : null)}
            </p>
          </div>
          {mailpitUrl && (
            <a
              href={mailpitUrl}
              target="_blank"
              rel="noreferrer"
              className="text-copy-13 text-gray-900 underline underline-offset-4 hover:text-gray-1000"
            >
              Running locally? Open Mailpit
            </a>
          )}
        </AuthContent>
      </AuthPanel>
    );
  }

  return (
    <div>
      <AuthHeader className="mb-6">
        <AuthTitle>
          <h1>Welcome to Oat</h1>
        </AuthTitle>
      </AuthHeader>
      <div className="flex flex-col gap-5">
        <Button
          variant="secondary"
          size="lg"
          className="w-full"
          type="button"
          disabled={disabled}
          onClick={continueWithGoogle}
        >
          {pending === 'google' ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <IconBrandGoogle data-icon="inline-start" />
          )}
          Continue with Google
        </Button>

        <AuthDivider />

        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const email = new FormData(event.currentTarget).get('email');
            if (typeof email === 'string' && email.trim()) void sendLink(email.trim());
          }}
        >
          <Field>
            <FieldLabel htmlFor="email">Work email</FieldLabel>
            <Input
              id="email"
              size="lg"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
              required
              disabled={disabled}
            />
          </Field>
          <Button type="submit" size="lg" className="w-full" disabled={disabled}>
            {pending === 'email' && <Spinner data-icon="inline-start" />}
            Email me a sign-in link
          </Button>
        </form>
      </div>

      {/* Live region stays mounted (announcements); it takes no space while empty. */}
      <p role="status" className="text-center text-copy-13 text-red-900 not-empty:mt-4">
        {state.error}
      </p>
    </div>
  );
}
