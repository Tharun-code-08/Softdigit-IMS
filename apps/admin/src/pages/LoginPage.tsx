import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { errorMessage } from '@/lib/api';
import { authApi, type LoginResult, type MfaSignIn } from '@/lib/platform-api';
import { safeRedirectPath } from '@/lib/safe-redirect';
import { useSession } from '@/lib/session';

const input = 'w-full rounded-md border border-slate-300 px-3 py-2 focus:border-ring focus:outline-none';

export function LoginPage() {
  const { accessToken, user, reason, setSession } = useSession();
  const navigate = useNavigate();
  // Attacker-chosen (the URL the visitor arrived on): only a same-app path is followed.
  const from = safeRedirectPath((useLocation().state as { from?: unknown } | null)?.from);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [mfa, setMfa] = useState<MfaSignIn | null>(null);
  const [useApp, setUseApp] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (accessToken && user) return <Navigate to={user.isPlatformAdmin ? from : '/access-denied'} replace />;

  const handle = (result: LoginResult) => {
    if (result.kind === 'session') {
      setSession(result.accessToken, result.user);
      navigate(result.user.isPlatformAdmin ? from : '/access-denied', { replace: true });
    } else if (result.kind === 'mfa') {
      setMfa(result);
      setError(result.sendError ?? null);
    } else {
      setError('This account must finish setting up two-factor authentication in the main app first.');
    }
  };

  // A code to the mobile, unless the person picked their authenticator app.
  const mobile = mfa?.method === 'sms' && !useApp;

  const resend = async () => {
    if (!mfa) return;
    setError(null);
    setNote(null);
    try {
      await authApi.sendMfaCode(mfa.challengeToken);
      setMfa({ ...mfa, codeSent: true, sendError: null });
      setNote('A new code is on its way.');
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const switchWay = () => {
    setUseApp(!useApp);
    setCode('');
    setError(null);
    setNote(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      handle(mfa ? await authApi.verifyMfa(mfa.challengeToken, code.trim(), useApp ? 'totp' : undefined) : await authApi.login(email.trim(), password));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <div>
          <h1 className="text-xl font-semibold">Platform Admin</h1>
          <p className="text-sm text-slate-500">
            {!mfa ? 'Sign in with your SoftDigit account.' : !mobile ? 'Enter the code from your authenticator app.' : mfa.codeSent ? `Enter the code we sent to ${mfa.phone}.` : `Enter the code for ${mfa.phone}.`}
          </p>
        </div>
        {mfa ? (
          <label className="block space-y-1 text-sm">
            <span>Authentication code</span>
            <input className={input} inputMode="numeric" autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
        ) : (
          <>
            <label className="block space-y-1 text-sm">
              <span>Email</span>
              <input className={input} type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="block space-y-1 text-sm">
              <span>Password</span>
              <input className={input} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          </>
        )}
        {reason === 'expired' && !error && (
          <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Your session has ended. Sign in again to continue.
          </p>
        )}
        {note && !error && (
          <p role="status" className="text-sm text-slate-600">
            {note}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className="w-full rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-60">
          {busy ? 'Signing in…' : mfa ? 'Verify' : 'Sign in'}
        </button>
        {mfa && (mobile || mfa.hasApp) && (
          <div className="flex flex-col items-start gap-2 text-sm text-slate-600">
            {mobile && (
              <button type="button" className="underline" onClick={() => void resend()}>
                Send a new code
              </button>
            )}
            {mfa.hasApp && (
              <button type="button" className="underline" onClick={switchWay}>
                {useApp ? 'Use the code from my mobile' : 'Use my authenticator app instead'}
              </button>
            )}
          </div>
        )}
      </form>
    </div>
  );
}
