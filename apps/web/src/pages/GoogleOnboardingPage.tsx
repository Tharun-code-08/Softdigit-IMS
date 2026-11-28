import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ShieldCheck } from '@/components/ui/icons';
import { api } from '@/api/client';
import { claimGoogleHandoff, confirmGoogleSignup, finishGoogleSignIn, startGoogleOnboarding, type GoogleNext, type GoogleSignInResult } from '@/lib/google-onboarding';
import { getApiErrorMessage } from '@/lib/api-error';
import { initializeSessionFromAuthResponse } from '@/lib/session';
import { onboardingPath } from '@/lib/onboarding-route';
import { dashboardHomePath } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';

type Snapshot = { purpose: 'SIGNUP' | 'LOGIN' | 'INVITE' | 'LINK'; next: GoogleNext; user: { name: string | null; email: string; picture: string | null } | null };

/** Turns the API's `?error=` code from the Google callback into what the person should do next. */
export function callbackFailureMessage(code: string): string {
  switch (code) {
    case 'cancelled': return 'Google sign-in was cancelled. Try again when you are ready.';
    case 'invite-email': return 'This invitation was sent to a different email. Continue with the Google account it was sent to.';
    case 'already-member': return 'This account already belongs to a workspace. Joining a second workspace with the same account is coming soon; for now, use a different Google account.';
    case 'signup-disabled': return 'New sign-ups are paused right now. If you already have an account, sign in.';
    case 'account-unavailable': return 'This account is unavailable or temporarily locked. Try again later or recover your account.';
    case 'subject-taken': return 'That Google account is already connected to another user.';
    default: return 'This Google sign-in is invalid, expired or was already used. Start again.';
  }
}

const unwrap = <T,>(response: { data: unknown }): T => (((response.data as { data?: T }).data ?? response.data) as T);

/**
 * `/signup/google`: starts the redirect flow (used by pricing links, invitations and as
 * the fallback when Google's One Tap script cannot load).
 * `/signup/google/continue`: where Google returns. Opens the session, or asks for the
 * existing password (same email, Google not linked yet), or offers sign-up after a
 * sign-in that found no account.
 */
export function GoogleOnboardingPage() {
  const location = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const continuing = location.pathname.endsWith('/continue');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const started = useRef(false);

  async function handle(result: GoogleSignInResult) {
    if (result.kind === 'mfa') return navigate('/login', { replace: true, state: { mfaChallenge: result.challenge } });
    if (result.kind === 'next') return setSnapshot((s) => (s ? { ...s, next: result.next } : s));
    await initializeSessionFromAuthResponse(result.payload, queryClient);
    const user = useAuthStore.getState().user;
    navigate(onboardingPath(user?.onboardingStage) ?? dashboardHomePath(user?.role), { replace: true });
  }

  async function action(message: string, work: () => Promise<void>) {
    setBusy(message); setError('');
    try { await work(); } catch (err) { setError(getApiErrorMessage(err, err instanceof Error ? err.message : 'Please try again.')); }
    finally { setBusy(''); }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!continuing) {
      const invite = params.get('invite');
      const purpose = invite ? 'invite' : params.get('mode') === 'login' ? 'login' : 'signup';
      const plan = params.get('plan') === 'plus' ? 'plus' : params.get('plan') === 'pro' ? 'pro' : undefined;
      const billing = params.get('billing') === 'yearly' ? 'yearly' : params.get('billing') === 'monthly' ? 'monthly' : undefined;
      void action('Redirecting to Google…', () => startGoogleOnboarding({ purpose, plan, billing, inviteToken: invite ?? undefined }));
      return;
    }
    const failure = params.get('error');
    if (failure) { setError(callbackFailureMessage(failure)); return; }
    void action('Signing you in…', async () => {
      // One Tap on the landing page: take over the sign-in it started on the other host.
      if (params.get('handoff')) {
        navigate(location.pathname, { replace: true });
        await claimGoogleHandoff();
      }
      const state = unwrap<Snapshot>(await api.get('/auth/onboarding/session'));
      setSnapshot(state);
      if (state.next === 'finish') await handle(await finishGoogleSignIn());
      if (state.next === 'linked') navigate('/settings?tab=profile&google=linked', { replace: true });
    });
    // Run once for this page mount: repeated renders must not create OAuth intents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const disabled = Boolean(busy);
  return <AuthLayout headline={'A simpler start.\nA secure workspace.'} description="Continue with Google, pick a plan, and you are in. No long forms.">
    <div className="auth-form-heading">
      <span className="auth-eyebrow">GOOGLE SIGN-IN</span>
      <h1>{snapshot?.next === 'link' ? 'Link your existing account' : snapshot?.next === 'signup-offer' ? 'No account yet' : 'Continue with Google'}</h1>
    </div>
    {snapshot?.user && <div className="my-5 flex items-center gap-3 rounded-lg border border-border p-3">
      {snapshot.user.picture ? <img src={snapshot.user.picture} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full" /> : <ShieldCheck className="h-8 w-8 text-primary" />}
      <div className="min-w-0"><strong className="block text-sm">{snapshot.user.name}</strong><span className="block truncate text-xs text-muted-foreground">{snapshot.user.email} · Verified by Google</span></div>
    </div>}
    {busy && <p role="status" className="auth-notice">{busy}</p>}
    {error && <div role="alert" className="my-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"><p>{error}</p><div className="mt-2 flex flex-wrap gap-4"><Link className="inline-flex min-h-6 items-center underline" to="/signup">Create an account</Link><Link className="inline-flex min-h-6 items-center underline" to="/login">Sign in</Link></div></div>}
    {snapshot?.next === 'link' && <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void action('Verifying your existing account…', async () => { await api.post('/auth/onboarding/link', { password }); setPassword(''); await handle(await finishGoogleSignIn()); }); }}>
      <p className="text-sm">An account already uses this email. Enter its password once to connect Google; after that you can sign in with either. Your current two-step verification still applies.</p>
      <div><Label htmlFor="existing-password">Existing account password</Label><Input id="existing-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></div>
      <div className="flex items-center gap-4"><Button disabled={disabled} type="submit">Verify and link</Button><Link className="text-sm underline" to="/forgot-password">Forgot password?</Link></div>
    </form>}
    {snapshot?.next === 'signup-offer' && <div className="space-y-3">
      <p className="text-sm">There is no account for this Google account yet. Create one now: you pick a plan right after.</p>
      <div className="flex flex-wrap gap-2"><Button disabled={disabled} onClick={() => void action('Creating your account…', async () => handle(await confirmGoogleSignup()))}>Create account</Button><Button variant="outline" disabled={disabled} onClick={() => navigate('/login')}>Use a different account</Button></div>
    </div>}
    {continuing && !snapshot && !busy && !error && <Button onClick={() => window.location.reload()}>Try again</Button>}
  </AuthLayout>;
}
