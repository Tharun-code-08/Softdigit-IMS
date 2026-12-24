import { AuthLayout } from '@/components/auth/AuthLayout';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Toaster } from '@/components/ui/sonner';
import { portalGet, portalPost } from '@/lib/portal-api';
import { initializeSessionFromAuthResponse } from '@/lib/session';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { TurnstileField } from '@/components/TurnstileField';
import { GoogleSignIn } from '@/components/auth/GoogleSignIn';
import { passwordProblem, PASSWORD_RULE } from '@/lib/password-policy';
import { api, applyAccessToken } from '@/api/client';
import { resetClientSessionState } from '@/lib/reset-session-state';
import { onboardingPath } from '@/lib/onboarding-route';
import { dashboardHomePath } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { androidAppLink, isAndroidPhone } from '@/lib/app-link';
import { apiData } from '@/lib/api-data';
import type { MfaChallenge } from '@/lib/google-onboarding';

type InvitePreview = {
  /** The invited email already has an account: they join by signing in, not by creating one. */
  accountExists?: boolean;
  email: string;
  name?: string | null;
  roleName: string;
  shopName?: string | null;
  companyName?: string | null;
  inviterName?: string | null;
  expiresAt: string;
};

export function InviteAcceptPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const nav = useNavigate();
  const session = useAuthStore((s) => (s.accessToken ? s.user : null));
  const [joining, setJoining] = useState(false);
  const queryClient = useQueryClient();
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [isSubmitting, setSubmitting] = useState(false);
  // Joining signs the person in before the next page opens. Until then the form stays, with its busy button.
  const signedIn = isSubmitting ? null : session;
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [joinError, setJoinError] = useState<unknown>(null);

  useEffect(() => {
    if (!token) {
      setError('This invitation link is incomplete. Open the full link from your email, or ask your administrator to resend it.');
      setState('error');
      return;
    }

    let cancelled = false;
    setState('loading');
    (async () => {
      try {
        const data = await portalGet<InvitePreview>('/auth/invite', { token });
        if (cancelled) return;
        setPreview(data);
        setName(data.name ?? '');
        setState('ready');
      } catch (err) {
        if (cancelled) return;
        setError(getApiErrorMessage(err, 'Invitation is invalid or expired.'));
        setState('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(password);
    if (problem) {
      toast.error(problem);
      return;
    }
    if (password !== confirmPassword) {
      toast.error('Passwords do not match.');
      return;
    }
    if (!preview) return;

    setSubmitting(true);
    try {
      const payload = await portalPost('/auth/invite/accept', {
        token,
        password,
        name: name.trim() || undefined,
        turnstileToken: turnstileToken || undefined,
      });
      await initializeSessionFromAuthResponse(payload, queryClient);
      toast.success('Invitation accepted.');
      nav('/products');
    } catch (err) {
      // The captcha token was spent by this attempt; get a fresh one.
      setTurnstileResetKey((n) => n + 1);
      toast.error(getApiErrorMessage(err, 'Failed to accept invitation.'));
      setSubmitting(false);
    }
  };

  const forHr = preview?.roleName === 'HR';
  const isMember = (err: unknown) => getApiErrorCode(err) === 'ALREADY_MEMBER';
  /** Somebody with a login here already does not join again. The server says that to the Owner, not to them. */
  const joinProblem = (err: unknown) => (isMember(err)
    ? `You already have a login in ${preview?.companyName ?? 'this workspace'}. Use it as usual, without this invitation. ${forHr ? 'If you do not have the HR role yet, the Owner can give it to you.' : 'The Owner can change your role.'}`
    : getApiErrorMessage(err, 'Could not join this workspace.'));

  /** Signed in as the invited email: join that workspace and switch to it. */
  const join = async () => {
    setJoining(true);
    try {
      const response = await api.post('/auth/invite/join', { token });
      resetClientSessionState(queryClient);
      await initializeSessionFromAuthResponse(response.data, queryClient);
      window.location.assign(dashboardHomePath(useAuthStore.getState().user?.role));
    } catch (err) {
      setJoining(false);
      toast.error(joinProblem(err));
    }
  };
  /** Signed in as someone else: sign out here and stay on the invitation. */
  const signOut = async () => {
    try { await api.post('/auth/logout'); } catch { /* the session still clears locally */ }
    applyAccessToken(null);
    useAuthStore.getState().clear();
    resetClientSessionState(queryClient);
  };
  /**
   * An existing account joins with its password first, because somebody without any workspace could not sign in. Joining
   * opens no session: the usual sign-in follows, with two-step where it is on. The link works only once, so after joining
   * a problem with the sign-in is solved on the sign-in page.
   */
  const joinWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview || isSubmitting) return;
    setSubmitting(true);
    setJoinError(null);
    try {
      await portalPost('/auth/invite/join-with-password', { token, password });
    } catch (err) {
      setSubmitting(false);
      setJoinError(err);
      return;
    }
    try {
      const response = await api.post('/auth/login', { email: preview.email, password });
      const answer = apiData<Partial<MfaChallenge> & { mfaRequired?: boolean }>(response);
      if (answer.mfaRequired) {
        nav('/login', { replace: true, state: { mfaChallenge: answer as MfaChallenge } });
        return;
      }
      await initializeSessionFromAuthResponse(response.data, queryClient);
      const { user } = useAuthStore.getState();
      nav(onboardingPath(user?.onboardingStage) ?? dashboardHomePath(user?.role), { replace: true });
    } catch {
      nav('/login?reason=joined', { replace: true });
    }
  };
  const returnHere = `/login?returnTo=${encodeURIComponent(`/invite/accept?token=${token}`)}`;
  const sameEmail = Boolean(signedIn && preview && signedIn.email.trim().toLowerCase() === preview.email.trim().toLowerCase());

  return <AuthLayout headline={'Good work starts\nwith good people.'} description="Join your team’s connected business workspace."><div className="auth-form-heading"><span className="auth-eyebrow">YOU'RE INVITED</span><h1>Join your workspace</h1><p>Complete your invitation to get started.</p></div>        <Card className="auth-inner-card">
          <CardContent className="space-y-4">
            {state === 'loading' && <p role="status" className="text-sm text-muted-foreground">Loading invitation…</p>}
            {state === 'error' && (
              <>
                <p role="alert" className="rounded-md border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>
                <p className="text-xs text-muted-foreground">
                  Need a new link? Ask your administrator to resend your invitation.
                </p>
              </>
            )}

            {state === 'ready' && preview && (
              <div className="space-y-4">
                <div className="rounded-md bg-muted p-3 text-sm text-foreground">
                  <p className="font-medium">{preview.companyName ?? 'SoftdigitIMS'}</p>
                  <p className="mt-1">Role: {preview.roleName}</p>
                  {preview.shopName && !forHr && <p>Shop: {preview.shopName}</p>}
                  <p>Email: {preview.email}</p>
                  {preview.inviterName && <p>Invited by: {preview.inviterName}</p>}
                </div>
                {/* Android phones: open this invitation in the phone app (only that app can receive it). HR works on the website alone. */}
                {isAndroidPhone() && !forHr && (
                  <Button asChild variant="outline" className="w-full">
                    <a href={androidAppLink('invite', { token }, window.location.href)}>Open in the app</a>
                  </Button>
                )}
                {signedIn && sameEmail && (
                  <div className="space-y-3">
                    <p className="text-sm">You are signed in as <strong>{signedIn.email}</strong>.</p>
                    <Button type="button" className="w-full" loading={joining} disabled={joining} onClick={() => void join()}>
                      Join {preview.companyName ?? 'this workspace'} as {forHr ? 'HR' : preview.roleName.replace(/_/g, ' ').toLowerCase()}
                    </Button>
                    <p className="text-xs text-muted-foreground">Your other workspaces stay as they are; switch between them from your account menu.</p>
                  </div>
                )}
                {signedIn && !sameEmail && (
                  <div className="space-y-3">
                    <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
                      This invitation is for <strong>{preview.email}</strong>, but you are signed in as <strong>{signedIn.email}</strong>. Sign out, then sign in with the invited account.
                    </p>
                    <Button type="button" variant="outline" className="w-full" onClick={() => void signOut()}>Sign out</Button>
                  </div>
                )}
                {!signedIn && preview.accountExists && (
                  <div className="space-y-3">
                    <p className="text-sm"><strong>{preview.email}</strong> already has an account. Sign in to join; your other workspaces stay as they are.</p>
                    <GoogleSignIn
                      mode="signin"
                      start={{ purpose: 'invite', inviteToken: token }}
                      onMfa={(challenge) => nav('/login', { replace: true, state: { mfaChallenge: challenge } })}
                      destination={() => '/dashboard'}
                    />
                    {!passwordOpen ? (
                      <button type="button" className="min-h-6 w-full text-center text-sm font-medium text-primary hover:underline" onClick={() => setPasswordOpen(true)}>Sign in with your password to join</button>
                    ) : (
                      <form className="space-y-4" onSubmit={(e) => void joinWithPassword(e)}>
                        <div className="space-y-2">
                          <Label htmlFor="invite-join-password">Password of {preview.email}</Label>
                          <Input id="invite-join-password" type="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
                        </div>
                        {Boolean(joinError) && (
                          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
                            <p>{joinProblem(joinError)}</p>
                            {isMember(joinError) && <Link to="/login" className="font-medium text-primary hover:underline">Sign in</Link>}
                          </div>
                        )}
                        <Button type="submit" className="w-full" loading={isSubmitting} disabled={isSubmitting}>Sign in and join</Button>
                        <div className="text-center">
                          <Link to="/forgot-password" className="text-sm font-medium text-primary hover:underline">Forgot password?</Link>
                          <p className="text-xs text-muted-foreground">When you have a new one, open this invitation from your email again.</p>
                        </div>
                      </form>
                    )}
                    <Link to={returnHere} className="block text-center text-xs text-muted-foreground hover:underline">Other ways to sign in</Link>
                  </div>
                )}
                {!signedIn && !preview.accountExists && <>
                {/* Google first: the Google account must use the invited email. You join with the
                    invitation's role and skip plans entirely. */}
                <p className="text-sm">Continue with the Google account for <strong>{preview.email}</strong>.</p>
                <GoogleSignIn
                  mode="signup"
                  start={{ purpose: 'invite', inviteToken: token }}
                  onMfa={(challenge) => nav('/login', { replace: true, state: { mfaChallenge: challenge } })}
                  destination={() => '/products'}
                />
                {!passwordOpen ? (
                  <button type="button" className="min-h-6 w-full text-center text-sm font-medium text-primary hover:underline" onClick={() => setPasswordOpen(true)}>Set a password instead</button>
                ) : (
              <form className="space-y-4" onSubmit={handleSubmit}>
                <div className="flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" />or with a password<span className="h-px flex-1 bg-border" /></div>

                <div className="space-y-2">
                  <Label htmlFor="invite-name">Name</Label>
                  <Input id="invite-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="invite-password">Password</Label>
                  <Input
                    id="invite-password"
                    type="password"
                    autoComplete="new-password"
                    minLength={10}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-describedby="invite-password-rule"
                  />
                  <p id="invite-password-rule" className="text-xs text-muted-foreground">{PASSWORD_RULE}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="invite-confirm">Confirm password</Label>
                  <Input
                    id="invite-confirm"
                    type="password"
                    autoComplete="new-password"
                    minLength={10}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </div>

                <TurnstileField siteKey={siteKey} onToken={setTurnstileToken} resetKey={turnstileResetKey} />

                <Button type="submit" className="w-full" disabled={isSubmitting}>
                  {isSubmitting ? 'Creating account…' : 'Accept and continue'}
                </Button>
              </form>
                )}
                <p className="text-xs text-muted-foreground text-center">
                  Already have an account? <Link to={returnHere} className="text-primary">Sign in</Link>
                </p>
                </>}
              </div>
            )}
          </CardContent>
        </Card><Toaster /></AuthLayout>;
}
export default InviteAcceptPage;
