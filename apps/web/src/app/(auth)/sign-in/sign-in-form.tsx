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
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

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
  const hydrated = useHydrated();
  // Until hydrated, a click would do nothing / submit the form natively (see useHydrated).
  const disabled = !hydrated || pending !== null;
  const cooldownUntil = state.step === 'sent' ? state.cooldown?.until : undefined;
  const sentHeading = useRef<HTMLHeadingElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const step = state.step;
  const previousStep = useRef(step);

  useLayoutEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    (step === 'sent' ? sentHeading.current : emailInput.current)?.focus();
  }, [step]);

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
      sentHeading.current?.focus();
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
              message: error.status === 429 ? 'Too many attempts.' : 'Couldn’t resend the link.',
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
    const result = await authClient.signIn
      .social({
        provider: GOOGLE_PROVIDER_ID,
        callbackURL: next,
        errorCallbackURL: '/sign-in',
      })
      .catch(() => null);
    // On success the browser is already navigating to the provider.
    if (!result || result.error) {
      setState({
        step: 'form',
        pending: null,
        error: result
          ? 'Google sign-in isn’t available right now. Try the email link instead.'
          : 'Couldn’t reach Oat. Check your connection and try again.',
      });
    }
  }

  if (state.step === 'sent') {
    const resending = state.resend?.step === 'sending';
    const resendError = state.resend?.step === 'error' ? state.resend.message : null;
    const feedback = resending
      ? 'Sending…'
      : (resendError ?? (state.resend?.step === 'sent' && state.cooldown ? 'New link sent' : null));
    return (
      <AuthPanel data-testid="magic-link-sent">
        <AuthHeader>
          <AuthTitle>
            <h1
              ref={sentHeading}
              tabIndex={-1}
              className="mx-auto w-fit rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gray-600"
            >
              Check your email
            </h1>
          </AuthTitle>
          <AuthDescription role="status">
            Sign-in link sent to <span className="break-all text-gray-1000">{state.email}</span>. It
            expires in 15 minutes.
          </AuthDescription>
        </AuthHeader>
        <AuthContent className="items-center">
          <Button
            type="button"
            disabled={resending}
            onClick={() => setState({ step: 'form', pending: null, error: null })}
          >
            Use a different email
          </Button>
          <div className="flex min-h-8 flex-wrap items-center justify-center gap-x-1.5 text-center text-copy-13 text-gray-900">
            <span
              role="status"
              className={resendError ? 'empty:absolute text-red-900' : 'empty:absolute'}
            >
              {feedback}
            </span>
            {state.cooldown ? (
              <>
                {feedback && <span aria-hidden="true">·</span>}
                <span className="tabular-nums">
                  Resend in {formatCooldown(state.cooldown.seconds)}
                </span>
              </>
            ) : !resending ? (
              <>
                {!resendError && <span>Didn’t get it?</span>}
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="px-0 text-copy-13 underline"
                  onClick={() => void sendLink(state.email)}
                >
                  Resend link
                </Button>
              </>
            ) : null}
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
          className="w-full aria-disabled:opacity-50"
          type="button"
          disabled={disabled}
          focusableWhenDisabled={hydrated}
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
              ref={emailInput}
              id="email"
              size="lg"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
              className="read-only:opacity-50 focus-visible:border-gray-600 focus-visible:ring-3 focus-visible:ring-gray-600/50"
              required
              disabled={!hydrated}
              readOnly={pending !== null}
            />
          </Field>
          <Button
            type="submit"
            size="lg"
            className="w-full aria-disabled:opacity-50"
            disabled={disabled}
            focusableWhenDisabled={hydrated}
          >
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
