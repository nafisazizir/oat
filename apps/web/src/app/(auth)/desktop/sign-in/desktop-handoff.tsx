'use client';

import { DESKTOP_CODE_ENDPOINT } from '@oat/auth/desktop-link';
import { AuthHeader, AuthTitle, AuthDescription } from '@oat/ui/components/auth-layout';
import { Button } from '@oat/ui/components/button';
import { Alert, AlertDescription } from '@oat/ui/components/alert';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@oat/ui/components/empty';
import { Spinner } from '@oat/ui/components/spinner';
import { IconCheck, IconCopy, IconDeviceDesktop, IconShieldExclamation } from '@tabler/icons-react';
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { authClient } from '@/lib/auth-client';
import { signInPath } from '@/lib/redirect';
import { useHydrated } from '@/lib/use-hydrated';

type State =
  | { step: 'ready'; pending: 'continue' | 'switch' | null; error: string | null }
  | { step: 'opened'; url: string; copied: boolean };

/** Shown in every build: the page can be reached from a link someone else crafted (1.8 review). */
export const HANDOFF_WARNING =
  'Only continue if you just chose Sign in in the Oat app on this computer. Never share this link or code.';

/**
 * "Continue to the app": gets a one-time code for this account (cookie session, same-origin POST) and
 * hands it to the app through the `oat://` link. If the app doesn't open, the link can be opened again.
 * Development builds also offer to copy the link for the app's paste field (`devFallback`); production
 * never does, because a copyable code is something a phisher can ask for.
 */
export function DesktopHandoff({
  email,
  state,
  challenge,
  returnTo,
  devFallback,
}: {
  email: string;
  state: string;
  challenge: string;
  /** This page's path, to come back to after switching account. */
  returnTo: string;
  /** Development only (`desktopDevHandoff`): offer "Copy link for the app". */
  devFallback: boolean;
}) {
  const router = useRouter();
  const [ui, setUi] = useState<State>({ step: 'ready', pending: null, error: null });
  // Until hydrated, a click would do nothing (see useHydrated).
  const hydrated = useHydrated();

  async function continueToApp() {
    setUi({ step: 'ready', pending: 'continue', error: null });
    const result = await authClient
      .$fetch<{ redirectUrl: string }>(DESKTOP_CODE_ENDPOINT, {
        method: 'POST',
        body: { state, challenge },
      })
      .catch(() => null);
    if (!result) {
      setUi({
        step: 'ready',
        pending: null,
        error: 'Couldn’t reach Oat. Check your connection and try again.',
      });
      return;
    }
    const { data, error } = result;
    if (error || !data) {
      setUi({
        step: 'ready',
        pending: null,
        error:
          error?.status === 401
            ? 'Your session ended. Reload this page to sign in again.'
            : 'Something went wrong. Start signing in again from the app.',
      });
      return;
    }
    setUi({ step: 'opened', url: data.redirectUrl, copied: false });
    window.location.href = data.redirectUrl;
  }

  /** Signs out, then signs in again coming back here. Still signed in, the sign-in page would bounce back. */
  async function switchAccount() {
    setUi({ step: 'ready', pending: 'switch', error: null });
    const result = await authClient.signOut().catch(() => null);
    if (!result || result.error) {
      setUi({ step: 'ready', pending: null, error: 'Couldn’t sign out. Try again.' });
      return;
    }
    // Stays pending until the sign-in page replaces this one.
    router.replace(signInPath(returnTo) as Route);
  }

  if (ui.step === 'opened') {
    return (
      <Empty className="gap-5 p-0" data-testid="desktop-opened">
        <EmptyHeader>
          <EmptyTitle className="text-heading-24">
            <h1>Back to the app</h1>
          </EmptyTitle>
          <EmptyDescription role="status">
            Oat should open and finish signing in. You can close this tab.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="gap-1 text-copy-13 text-gray-900">
          <span>Didn’t open? Make sure Oat is running, then</span>
          <div className="flex gap-1">
            <Button size="sm" type="button" onClick={() => (window.location.href = ui.url)}>
              Open Oat again
            </Button>
            {devFallback && (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(ui.url);
                  setUi({ ...ui, copied: true });
                }}
              >
                {ui.copied ? (
                  <IconCheck data-icon="inline-start" />
                ) : (
                  <IconCopy data-icon="inline-start" />
                )}
                {ui.copied ? 'Copied' : 'Copy link for the app (dev)'}
              </Button>
            )}
          </div>
          <span data-testid="desktop-never-share">
            Never share this link. Oat will never ask for it.
          </span>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <AuthHeader>
        <AuthTitle>
          <h1>Sign in to the Oat app</h1>
        </AuthTitle>
        <AuthDescription>
          Continue as{' '}
          <span className="break-all text-gray-1000" data-testid="desktop-email">
            {email}
          </span>
          .
        </AuthDescription>
      </AuthHeader>
      <Alert className="border-amber-400 bg-amber-100" data-testid="desktop-warning">
        <IconShieldExclamation className="text-amber-900" aria-hidden />
        <AlertDescription className="text-gray-1000">{HANDOFF_WARNING}</AlertDescription>
      </Alert>
      <div className="flex flex-col gap-2">
        <Button
          size="lg"
          className="w-full"
          type="button"
          disabled={!hydrated || ui.pending !== null}
          onClick={continueToApp}
        >
          {ui.pending === 'continue' ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <IconDeviceDesktop data-icon="inline-start" />
          )}
          Continue to the app
        </Button>
        <Button
          variant="ghost"
          size="lg"
          className="w-full"
          type="button"
          disabled={!hydrated || ui.pending !== null}
          onClick={switchAccount}
        >
          {ui.pending === 'switch' && <Spinner data-icon="inline-start" />}
          Use a different account
        </Button>
      </div>
      <p role="status" className="text-center text-copy-13 text-red-900 empty:hidden">
        {ui.error}
      </p>
    </div>
  );
}
