import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
} from '@/components/ui/icons';
import { api } from '@/api/client';
import { AuthStepIndicator } from '@/components/auth/AuthStepIndicator';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { OtpCodeInput } from '@/components/auth/OtpCodeInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { IN_NO_WORKSPACE, isInNoWorkspace } from '@/lib/no-workspace';
import { initializeSessionFromAuthResponse } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';
import { useCookieConsentStore } from '@/store/cookieConsentStore';
import { dashboardHomePath } from '@/lib/roles';
import { signInDestination } from '@/lib/auth-navigation';
import { onboardingPath } from '@/lib/onboarding-route';
import { GoogleSignIn } from '@/components/auth/GoogleSignIn';
import type { MfaChallenge } from '@/lib/google-onboarding';
import { channelWords, useCountdown, type CodeChannel } from '@/components/auth/PhoneCodeSetup';
import { apiData } from '@/lib/api-data';

type LoginPayload =
  | {
      accessToken: string;
      user: unknown;
    }
  | ({ mfaRequired: true } & MfaChallenge);

/**
 * The one sign-in page. Google (One Tap and the button) is the primary way in; email and
 * password stays available for existing accounts. `/signup` shows the same page in
 * sign-up mode, which is Google only: no forms.
 */
export function LoginPage({ mode = 'signin' }: { mode?: 'signin' | 'signup' } = {}) {
  const nav = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const functionalCookiesEnabled = useCookieConsentStore((state) => state.preferences.functional);
  const [step, setStep] = useState<'credentials' | 'mfa'>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [challengeExpiry, setChallengeExpiry] = useState('');
  const [attemptsRemaining, setAttemptsRemaining] = useState<number | null>(null);
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [mfaInfo, setMfaInfo] = useState<MfaChallenge | null>(null);
  const [codeNote, setCodeNote] = useState('');
  const [codeWait, restartCodeWait] = useCountdown();
  const [sendingCode, setSendingCode] = useState(false);
  const smsStep = mfaInfo?.method === 'sms';
  // On a mobile-code step the person can switch to the authenticator app ("Use another method").
  const [useApp, setUseApp] = useState(false);
  const [otherOpen, setOtherOpen] = useState(false);
  const canUseApp = smsStep && Boolean(mfaInfo?.availableMethods?.includes('totp'));
  const showMobile = smsStep && !useApp;
  const [rememberDevice, setRememberDevice] = useState(true);
  const [err, setErr] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  // Unknown until Google's config loads. Not configured on the server: sign-in goes straight to email and password.
  const [googleAvailable, setGoogleAvailable] = useState<boolean | null>(null);
  const googleUnavailable = googleAvailable === false;
  // If Google's config is slow (or never answers), don't leave password users without a way in.
  const [googleSlow, setGoogleSlow] = useState(false);
  useEffect(() => {
    if (googleAvailable !== null) return;
    const timer = window.setTimeout(() => setGoogleSlow(true), 1500);
    return () => window.clearTimeout(timer);
  }, [googleAvailable]);
  const signup = mode === 'signup';
  const params = new URLSearchParams(location.search);
  const preselect = {
    plan: params.get('plan') === 'plus' ? 'plus' as const : params.get('plan') === 'pro' ? 'pro' as const : undefined,
    billing: params.get('billing') === 'yearly' ? 'yearly' as const : params.get('billing') === 'monthly' ? 'monthly' as const : undefined,
  };

  useEffect(() => {
    if (!functionalCookiesEnabled) {
      setRememberDevice(false);
    }
  }, [functionalCookiesEnabled]);

  const steps = [
    { id: 'credentials', label: 'Credentials' },
    { id: 'mfa', label: 'Verify' },
  ];

  function beginMfa(challenge: MfaChallenge) {
    setChallengeToken(challenge.challengeToken);
    setChallengeExpiry(challenge.expiresAt);
    setAttemptsRemaining(challenge.attemptsRemaining ?? null);
    setStep('mfa');
    setOtpCode('');
    setBackupCode('');
    setUseBackupCode(false);
    setUseApp(false);
    setOtherOpen(false);
    setRememberDevice(Boolean(challenge.allowRememberDevice ?? true) && functionalCookiesEnabled);
    setMfaInfo(challenge);
    setErr(challenge.method === 'sms' && !challenge.codeSent ? (challenge.sendError ?? 'We couldn’t send the code. Try Resend.') : '');
    setCodeNote(challenge.method === 'sms' && challenge.codeSent ? `We sent a 6-digit code ${channelWords(challenge.channel ?? 'sms')} to ${challenge.phone}.` : '');
    if (challenge.method === 'sms' && challenge.codeSent) restartCodeWait();
  }

  /** Which way the person confirms this sign-in: the mobile code (or the app, when it is their main way), the app, or a backup code. */
  function chooseWay(way: 'main' | 'app' | 'backup') {
    setUseApp(way === 'app');
    setUseBackupCode(way === 'backup');
    setOtherOpen(false);
    setErr('');
    setOtpCode('');
    setBackupCode('');
    setRememberDevice(way !== 'backup' && Boolean(mfaInfo?.allowRememberDevice ?? true) && functionalCookiesEnabled);
  }

  async function resendCode(channel: CodeChannel) {
    if (sendingCode) return;
    setSendingCode(true);
    setErr('');
    try {
      const res = await api.post('/auth/mfa/login/send', { challengeToken, channel });
      const sent = ((res.data as { data?: { channel: CodeChannel; phone: string } }).data ?? res.data) as { channel: CodeChannel; phone: string };
      setCodeNote(`We sent a new code ${channelWords(sent.channel)} to ${sent.phone}.`);
      setMfaInfo((info) => (info ? { ...info, channel: sent.channel } : info));
      setOtpCode('');
      restartCodeWait();
    } catch (error) {
      setErr(getApiErrorMessage(error, 'Could not send the code.'));
    } finally {
      setSendingCode(false);
    }
  }

  // A Google sign-in finished on the continuation page may hand over its 2FA step.
  useEffect(() => {
    const handed = (location.state as { mfaChallenge?: MfaChallenge } | null)?.mfaChallenge;
    if (handed) beginMfa(handed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function destination(role: string | undefined) {
    const from = (location.state as { from?: string } | null)?.from ?? new URLSearchParams(location.search).get('returnTo');
    return signInDestination(from, dashboardHomePath(role as never));
  }

  // Already signed in when the page opened (a bookmark, or "Go to Dashboard" on the landing
  // page): go to the app instead of asking again. Decided once, when the startup check ends,
  // so a sign-in made on this page keeps its own navigation.
  const initialized = useAuthStore((s) => s.initialized);
  const arrivedSignedIn = useRef<boolean | null>(null);
  useEffect(() => {
    if (!initialized || arrivedSignedIn.current !== null) return;
    const { accessToken, user } = useAuthStore.getState();
    arrivedSignedIn.current = Boolean(accessToken && user);
    const handedMfa = (location.state as { mfaChallenge?: MfaChallenge } | null)?.mfaChallenge;
    if (arrivedSignedIn.current && !handedMfa) nav(onboardingPath(user?.onboardingStage) ?? destination(user?.role), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized]);

  async function finalizeSignIn(payload: unknown) {
    setIsOpening(true);
    try {
      await initializeSessionFromAuthResponse(payload, queryClient);
      const signedInUser = useAuthStore.getState().user;
      const from = (location.state as { from?: string } | null)?.from ?? new URLSearchParams(location.search).get('returnTo');
      setPassword('');
      nav(onboardingPath(signedInUser?.onboardingStage) ?? signInDestination(from, dashboardHomePath(signedInUser?.role)), { replace: true });
    } catch (error) { setIsOpening(false); throw error; }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErr('');

    try {
      const res = await api.post('/auth/login', { email: email.trim(), password });
      const payload = apiData(res) as LoginPayload;
      if ('mfaRequired' in payload && payload.mfaRequired) {
        beginMfa(payload);
        return;
      }
      await finalizeSignIn(res.data);
    } catch (error) {
      setErr(isInNoWorkspace(error) ? IN_NO_WORKSPACE : getApiErrorMessage(error, 'Login failed.'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function onVerifyMfa(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErr('');

    try {
      const res = await api.post('/auth/mfa/login/verify', {
        challengeToken,
        code: useBackupCode ? undefined : otpCode.trim(),
        method: useBackupCode ? undefined : showMobile ? 'sms' : 'totp',
        backupCode: useBackupCode ? backupCode.trim() : undefined,
        rememberDevice: useBackupCode ? false : functionalCookiesEnabled && rememberDevice,
      });
      await finalizeSignIn(res.data);
    } catch (error) {
      setErr(isInNoWorkspace(error) ? IN_NO_WORKSPACE : getApiErrorMessage(error, 'Could not verify the code.'));
    } finally {
      setIsSubmitting(false);
    }
  }

  const signedOutReason = new URLSearchParams(location.search).get('reason');
  const sessionExpired = signedOutReason === 'session-expired';
  const workspaceSuspended = signedOutReason === 'workspace-suspended';
  return <AuthLayout>
    <div className="auth-form-heading">
      <span className="auth-eyebrow">{step === 'mfa' ? 'ONE MORE STEP' : signup ? 'GET STARTED' : 'WELCOME BACK'}</span>
      <h1>{step === 'mfa' ? 'Verify your sign-in' : signup ? 'Create your workspace' : 'Sign in to your workspace'}</h1>
      <p>{step === 'mfa' ? (useBackupCode ? 'Use one of your single-use backup codes.' : otherOpen ? 'Choose another way to confirm it’s you.' : showMobile ? 'Enter the code we sent to your mobile.' : 'Enter the code from your authenticator app.') : signup ? (googleUnavailable ? 'New accounts are set up with our help for now.' : 'Continue with Google. No forms: you choose a plan right after.') : googleUnavailable ? 'Sign in with your email and password.' : 'Continue with Google, or use your email and password.'}</p>
    </div>
    {sessionExpired && <p className="auth-notice" role="status">Your session has expired. Sign in again to continue where you left off.</p>}
    {signedOutReason === 'joined' && <p className="auth-notice" role="status">You have joined the company. Sign in to go on.</p>}
    {workspaceSuspended && <p className="auth-notice" role="alert">This workspace has been suspended. Contact SoftDigit support.</p>}
    {step === 'mfa' && <AuthStepIndicator steps={steps} current={step} />}
    {step === 'credentials' && (
      <div className="mb-5 space-y-3">
        <GoogleSignIn mode={mode} start={signup ? { purpose: 'signup', ...preselect } : { purpose: 'login' }} onMfa={beginMfa} destination={destination} onAvailability={(available) => { setGoogleAvailable(available); if (!available && !signup) setPasswordOpen(true); }} />
        {signup ? (
          <p className="text-center text-sm text-muted-foreground">Already have an account? <Link to="/login" className="font-medium text-primary hover:underline">Sign in</Link></p>
        ) : googleAvailable === null && !googleSlow && !passwordOpen ? null : !passwordOpen ? (
          <>
            <button type="button" className="min-h-6 w-full text-center text-sm font-medium text-primary hover:underline" onClick={() => setPasswordOpen(true)}>Use email and password instead</button>
            <p className="text-center text-xs text-muted-foreground">New here? Your Google account gets you started. <Link to="/signup" className="underline">Create an account</Link></p>
          </>
        ) : googleUnavailable ? null : (
          <div className="flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" />or with email<span className="h-px flex-1 bg-border" /></div>
        )}
      </div>
    )}
    {step === 'credentials' ? (signup || !passwordOpen ? null :
              <form onSubmit={onSubmit} className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="email"
                      type="email"
                      required
                      autoFocus
                      aria-invalid={!!err}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      autoComplete="username"
                      className="h-12 rounded-xl bg-muted pl-10"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="password"
                      required
                      minLength={8}
                      aria-invalid={!!err}
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete="current-password"
                      className="h-12 rounded-xl bg-muted pl-10 pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((visible) => !visible)}
                      className="absolute right-3 max-md:right-0 top-1/2 max-md:flex max-md:h-11! max-md:w-11! max-md:items-center max-md:justify-center -translate-y-1/2 text-muted-foreground transition hover:text-foreground"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex justify-end">
                  <Link to="/forgot-password" className="max-md:inline-flex max-md:min-h-10 max-md:items-center text-sm font-medium text-primary hover:underline">
                    Forgot password?
                  </Link>
                </div>

                {err ? (
                  <div role="alert" className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">
                    {err}
                  </div>
                ) : null}

                <Button className="h-12 w-full rounded-xl bg-primary text-primary-foreground hover:bg-primary/90" type="submit" loading={isSubmitting || isOpening} disabled={isSubmitting || isOpening}>
                  {isSubmitting ? 'Signing in...' : 'Sign in'}
                </Button>

              </form>
            ) : (
              <form onSubmit={onVerifyMfa} className="space-y-5">
                <div className="rounded-2xl border border-border bg-muted p-5">
                  {otherOpen ? (
                    <div className="space-y-2" role="group" aria-label="Use another method">
                      <p className="mb-3 text-center text-sm font-medium text-foreground">Use another method</p>
                      {canUseApp && (
                        <button type="button" className="flex w-full items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left text-sm hover:border-primary" onClick={() => chooseWay('app')}>
                          <Smartphone className="h-4 w-4 shrink-0 text-primary" />
                          <span>
                            <span className="block font-medium text-foreground">Authenticator app (MFA)</span>
                            <span className="block text-xs text-muted-foreground">Enter the 6-digit code from your app.</span>
                          </span>
                        </button>
                      )}
                      <button type="button" className="flex w-full items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left text-sm hover:border-primary" onClick={() => chooseWay('backup')}>
                        <KeyRound className="h-4 w-4 shrink-0 text-primary" />
                        <span>
                          <span className="block font-medium text-foreground">Backup code</span>
                          <span className="block text-xs text-muted-foreground">One of the single-use codes you saved.</span>
                        </span>
                      </button>
                      <button type="button" className="min-h-6 w-full pt-1 text-center text-sm font-medium text-primary hover:underline" onClick={() => setOtherOpen(false)}>
                        Back to the code from my mobile
                      </button>
                    </div>
                  ) : !useBackupCode ? (
                    <>
                      <div className="mb-4 text-center">
                        <p className="text-sm font-medium text-foreground">{showMobile ? 'Code from your mobile' : 'Authenticator code'}</p>
                        {showMobile ? (
                          <>
                            {codeNote && <p className="mt-1 text-xs text-muted-foreground" role="status">{codeNote}</p>}
                            {mfaInfo?.testCode && <p className="mt-1 text-xs text-muted-foreground">Test mode: the code is {mfaInfo.testCode}.</p>}
                          </>
                        ) : (
                          <p className="mt-1 text-xs text-muted-foreground">
                            This code expires at {new Date(challengeExpiry).toLocaleTimeString()}.
                          </p>
                        )}
                        {attemptsRemaining ? (
                          <p className="mt-1 text-xs font-medium text-muted-foreground">
                            {attemptsRemaining} attempt(s) before the challenge locks.
                          </p>
                        ) : null}
                      </div>
                      <OtpCodeInput value={otpCode} onChange={setOtpCode} hasError={!!err} autoFocus />
                      {showMobile && (
                        <div className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
                          <button type="button" className="min-h-6 font-medium text-primary hover:underline disabled:text-muted-foreground disabled:no-underline" disabled={sendingCode || codeWait > 0} onClick={() => void resendCode(mfaInfo?.channel ?? 'sms')}>
                            {codeWait > 0 ? `Resend in ${codeWait}s` : 'Resend code'}
                          </button>
                          {mfaInfo?.availableMethods?.includes('whatsapp') && mfaInfo.channel !== 'whatsapp' && (
                            <button type="button" className="min-h-6 font-medium text-primary hover:underline" disabled={sendingCode} onClick={() => void resendCode('whatsapp')}>
                              Send on WhatsApp instead
                            </button>
                          )}
                          {mfaInfo?.availableMethods?.includes('sms') && mfaInfo.channel === 'whatsapp' && (
                            <button type="button" className="min-h-6 font-medium text-primary hover:underline" disabled={sendingCode || codeWait > 0} onClick={() => void resendCode('sms')}>
                              Send a text message instead
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor="backup-code">Backup code</Label>
                      <div className="relative">
                        <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          id="backup-code"
                          value={backupCode}
                          onChange={(event) => setBackupCode(event.target.value.toUpperCase())}
                          autoComplete="one-time-code"
                          placeholder="ABCD-EFGH"
                          className="h-12 rounded-xl bg-card pl-10 uppercase tracking-[0.18em]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {!useBackupCode && !otherOpen ? (
                  <label className="flex items-start gap-3 rounded-xl border border-border bg-muted px-4 py-3 text-sm text-foreground">
                    <input
                      type="checkbox"
                      checked={rememberDevice}
                      disabled={!functionalCookiesEnabled}
                      onChange={(event) => setRememberDevice(event.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-border text-primary focus:ring-primary/20"
                    />
                    <span>
                      <span className="block font-medium text-foreground">Remember this device for 15 days</span>
                      <span className="block text-xs text-muted-foreground">
                        {functionalCookiesEnabled
                          ? 'Skip this step on this browser for the next 15 days.'
                          : 'Enable functional cookies in Cookie Preferences to use this convenience feature.'}
                      </span>
                    </span>
                  </label>
                ) : null}

                <div className="flex items-start justify-between gap-3 text-sm">
                  <div className="flex flex-col items-start gap-1">
                    {otherOpen ? null : useBackupCode ? (
                      <>
                        <button type="button" className="min-h-6 text-left font-medium text-primary hover:underline" onClick={() => chooseWay('main')}>
                          {smsStep ? 'Use the code from my mobile' : 'Use authenticator app instead'}
                        </button>
                        {canUseApp && (
                          <button type="button" className="min-h-6 text-left font-medium text-primary hover:underline" onClick={() => chooseWay('app')}>
                            Use the authenticator app (MFA)
                          </button>
                        )}
                      </>
                    ) : canUseApp && !useApp ? (
                      <button type="button" className="min-h-6 text-left font-medium text-primary hover:underline" onClick={() => { setErr(''); setOtherOpen(true); }}>
                        Use another method
                      </button>
                    ) : (
                      <>
                        {useApp && (
                          <button type="button" className="min-h-6 text-left font-medium text-primary hover:underline" onClick={() => chooseWay('main')}>
                            Use the code from my mobile
                          </button>
                        )}
                        <button type="button" className="min-h-6 text-left font-medium text-primary hover:underline" onClick={() => chooseWay('backup')}>
                          Use a backup code instead
                        </button>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    className="min-h-6 text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setUseApp(false);
                      setOtherOpen(false);
                      setStep('credentials');
                      setErr('');
                      setChallengeToken('');
                      setOtpCode('');
                      setBackupCode('');
                      setAttemptsRemaining(null);
                      setRememberDevice(true);
                    }}
                  >
                    Back
                  </button>
                </div>

                {err ? (
                  <div role="alert" className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">
                    {err}
                  </div>
                ) : null}

                {otherOpen ? null : (
                  <Button className="h-12 w-full rounded-xl" type="submit" disabled={isSubmitting || isOpening}>
                    {isSubmitting ? 'Verifying...' : 'Verify and sign in'}
                  </Button>
                )}
              </form>
            )}
    <div className="auth-security-note"><ShieldCheck size={15} /><span>Secure access to your business workspace</span></div>
  </AuthLayout>;
}
export default LoginPage;
