import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { initializeSessionFromAuthResponse } from '@/lib/session';
import { mountGoogleSignIn } from '@/lib/google-identity';
import { onboardingPath } from '@/lib/onboarding-route';
import {
  confirmGoogleSignup, getGoogleConfigOnce, signInWithCredential, startGoogleOnboarding,
  type GoogleSignInResult, type GoogleStartArgs, type MfaChallenge,
} from '@/lib/google-onboarding';
import { isDesktopApp, openExternal, publicAppOrigin } from '@/platform/desktop';
import { useAuthStore } from '@/store/authStore';
import { SUPPORT_CONTACT } from '@/lib/help-content';

type Props = {
  mode: 'signin' | 'signup';
  /** Pricing preselection or invitation passed to the server with the credential. */
  start?: GoogleStartArgs;
  /** Accounts with two-step verification on continue with the authenticator step. */
  onMfa: (challenge: MfaChallenge) => void;
  /** Where to go after a normal sign-in (the page's own rule, e.g. returnTo). */
  destination: (role: string | undefined) => string;
  /** Called once Google's availability is known: false when it is not configured on the server. */
  onAvailability?: (available: boolean) => void;
};

/**
 * Google One Tap plus the "Continue with Google" button, the primary way in. Falls back
 * to the redirect flow when Google's script cannot load. On the desktop app (no browser
 * cookies for Google), new accounts are created on the web instead.
 */
export function GoogleSignIn({ mode, start, onMfa, destination, onAvailability }: Props) {
  const button = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<'loading' | 'gis' | 'redirect' | 'unavailable'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offer, setOffer] = useState(false);
  // Bumped after a failed attempt: the used nonce is spent, so Google is set up again.
  const [attempt, setAttempt] = useState(0);
  const purpose = start?.purpose ?? (mode === 'signin' ? 'login' : 'signup');
  const args: GoogleStartArgs = { ...start, purpose };
  const desktop = isDesktopApp();

  async function handle(result: GoogleSignInResult) {
    if (result.kind === 'mfa') return onMfa(result.challenge);
    if (result.kind === 'next') {
      if (result.next === 'signup-offer') return setOffer(true);
      return navigate('/signup/google/continue');
    }
    await initializeSessionFromAuthResponse(result.payload, queryClient);
    const user = useAuthStore.getState().user;
    navigate(onboardingPath(user?.onboardingStage) ?? destination(user?.role), { replace: true });
  }

  async function run(work: () => Promise<GoogleSignInResult>) {
    setBusy(true); setError('');
    try { await handle(await work()); } catch (err) {
      setError(getApiErrorMessage(err, 'Google sign-in did not complete. Try again.'));
      setAttempt((n) => n + 1);
    }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (desktop) { onAvailability?.(true); return; }
    let cleanup: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const config = await getGoogleConfigOnce();
        if (cancelled) return;
        if (!config.available) { onAvailability?.(false); return setStatus('unavailable'); }
        onAvailability?.(true);
        if (!config.oneTap || !button.current) return setStatus('redirect');
        setStatus('gis');
        cleanup = await mountGoogleSignIn({
          clientId: config.oneTap.clientId, nonce: config.oneTap.nonce, button: button.current,
          context: mode, onCredential: (credential) => void run(() => signInWithCredential(credential, args)),
        });
      } catch {
        // Google is configured (an unconfigured server returns early above): the redirect flow works.
        if (!cancelled) { onAvailability?.(true); setStatus((current) => (current === 'unavailable' ? current : 'redirect')); }
      }
    })();
    return () => { cancelled = true; cleanup?.(); };
    // Mount once per page (and again after a failed attempt): a new nonce on every render
    // would invalidate One Tap mid-prompt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  if (desktop) {
    return <div className="space-y-2 rounded-xl border border-border p-4 text-sm">
      <p>{mode === 'signup' ? 'Create your account on the web with Google, then sign in here.' : 'Google sign-in opens in your browser.'}</p>
      <Button type="button" variant="outline" className="w-full" onClick={() => void openExternal(`${publicAppOrigin()}/signup`)}>Open the website</Button>
    </div>;
  }

  if (offer) {
    return <div role="status" className="space-y-3 rounded-xl border border-border p-4">
      <p className="text-sm font-medium">No account for this Google account yet.</p>
      <p className="text-sm text-muted-foreground">Create one now: it takes a few seconds, and you can pick your plan next.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" loading={busy} disabled={busy} onClick={() => void run(confirmGoogleSignup)}>Create account</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => { setOffer(false); window.location.reload(); }}>Use a different account</Button>
      </div>
    </div>;
  }

  return <div className="space-y-2">
    <div ref={button} className="flex min-h-[44px] w-full justify-center" aria-busy={status === 'loading' || busy} hidden={status !== 'gis' && status !== 'loading'} />
    {status === 'redirect' && (
      <Button type="button" variant="outline" className="h-12 w-full rounded-xl" loading={busy} disabled={busy}
        onClick={() => { setBusy(true); startGoogleOnboarding(args).catch((err) => { setBusy(false); setError(getApiErrorMessage(err, 'Google sign-in is unavailable.')); }); }}>
        Continue with Google
      </Button>
    )}
    {status === 'unavailable' && (mode === 'signup'
      ? <div role="status" className="space-y-1 rounded-xl border border-border bg-muted p-4 text-sm">
          <p className="font-medium text-foreground">Online sign-up is not open right now.</p>
          <p className="text-muted-foreground">To get an account, email us at <a href={`mailto:${SUPPORT_CONTACT.email}`} className="font-medium text-primary hover:underline">{SUPPORT_CONTACT.email}</a> and we will set you up.</p>
        </div>
      : <p className="text-sm text-muted-foreground">Google sign-in is not available right now. Use your email and password instead.</p>)}
    {busy && status === 'gis' && <p role="status" className="text-center text-xs text-muted-foreground">Signing you in…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
