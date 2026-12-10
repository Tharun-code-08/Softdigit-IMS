import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ShieldCheck } from '@/components/ui/icons';
import { AuthLayout } from '@/components/auth/AuthLayout';
import BackupCodesCard from '@/components/auth/BackupCodesCard';
import PhoneCodeSetup from '@/components/auth/PhoneCodeSetup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, applyAccessToken } from '@/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { dashboardHomePath } from '@/lib/roles';
import { useAuthStore, type AuthUser } from '@/store/authStore';

type EnrollmentStart = { challengeToken: string; manualCode: string; qrCodeDataUrl: string | null };
const unwrap = <T,>(response: { data: { data?: T } | T }): T => ((response.data as { data?: T }).data ?? response.data) as T;

/**
 * Owners, admins and accountants must use two-step verification. One who has not set it up
 * is signed in at the SECURITY stage, where the API only allows enrollment, and lands here;
 * finishing returns them to where they were. A code to the mobile is the main way; "Use another
 * method" is the authenticator app (MFA). Either one is enough here, and Settings can add the other.
 */
export function SecuritySetupPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.accessToken);
  const setUser = useAuthStore((s) => s.setUser);
  const clear = useAuthStore((s) => s.clear);
  const [method, setMethod] = useState<'phone' | 'app'>('phone');
  const [savedPhone, setSavedPhone] = useState<string | null>(null);
  const [setup, setSetup] = useState<EnrollmentStart | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) return;
    api.get('/auth/mfa/status').then((res) => setSavedPhone(unwrap<{ phone: string | null }>(res).phone)).catch(() => undefined);
  }, [token]);

  if (!token || !user) return <Navigate to="/login" replace />;
  if (user.onboardingStage !== 'SECURITY' && !backupCodes.length) {
    return <Navigate to={dashboardHomePath(user.role)} replace />;
  }

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Something went wrong. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(async () => {
    setSetup(unwrap<EnrollmentStart>(await api.post('/auth/mfa/settings/enroll/start')));
    setCode('');
  });

  const verify = () => run(async () => {
    if (!setup) return;
    const result = unwrap<{ backupCodes: string[] | null }>(
      await api.post('/auth/mfa/settings/enroll/verify', { token: setup.challengeToken, code }),
    );
    setBackupCodes(result.backupCodes ?? []);
  });

  const finish = () => run(async () => {
    const me = unwrap<AuthUser>(await api.get('/auth/me'));
    setUser(me);
    navigate(dashboardHomePath(me.role), { replace: true });
  });

  const signOut = async () => {
    try { await api.post('/auth/logout'); } catch { /* the session still clears locally */ }
    applyAccessToken(null);
    clear();
    navigate('/login', { replace: true });
  };

  return (
    <AuthLayout headline={'Your business.\nProtected.'} description="Owner and administrator accounts can change everything in the workspace, so they sign in with a second step.">
      <div className="auth-form-heading">
        <span className="auth-eyebrow">ONE-TIME SETUP</span>
        <h1>Set up two-step verification</h1>
        <p>{method === 'phone'
          ? 'Owners and administrators confirm sign-ins with a code sent to their mobile, as well as Google or a password. This takes about a minute.'
          : 'Owners and administrators confirm sign-ins with a code from an authenticator app, as well as Google or a password.'}</p>
      </div>
      {error && <div role="alert" className="my-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{error}</div>}
      {backupCodes.length ? (
        <section className="space-y-4">
          <p className="text-sm">Two-step verification is on. Save these backup codes somewhere safe: each one signs you in once if you lose your phone.</p>
          <BackupCodesCard codes={backupCodes} />
          <Button className="w-full" disabled={busy} onClick={() => void finish()}>I saved my backup codes</Button>
        </section>
      ) : method === 'phone' ? (
        <section className="space-y-4">
          <PhoneCodeSetup key={savedPhone ?? 'none'} savedPhone={savedPhone} onDone={(result) => setBackupCodes(result.backupCodes ?? [])} />
          <button type="button" className="min-h-6 text-sm underline" onClick={() => { setError(''); setMethod('app'); }}>Use another method: authenticator app (MFA)</button>
        </section>
      ) : !setup ? (
        <section className="space-y-4">
          <div className="flex items-start gap-3 rounded-lg border border-border p-3 text-sm">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <span>Install an authenticator app such as Google Authenticator or Microsoft Authenticator on your phone, then continue.</span>
          </div>
          <Button className="w-full" disabled={busy} onClick={() => void start()}>Set up authenticator</Button>
          <button type="button" className="min-h-6 text-sm underline" onClick={() => { setError(''); setMethod('phone'); }}>Get codes on my mobile instead</button>
        </section>
      ) : (
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void verify(); }}>
          {setup.qrCodeDataUrl && <img className="h-44 w-44" src={setup.qrCodeDataUrl} alt="Scan with your authenticator app" />}
          <details>
            <summary className="text-sm">Enter a setup key instead</summary>
            <code className="break-all text-sm">{setup.manualCode}</code>
          </details>
          <div>
            <Label htmlFor="authenticator-code">6-digit code from the app</Label>
            <Input id="authenticator-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
          </div>
          <Button className="w-full" type="submit" disabled={busy || code.length !== 6}>Turn on two-step verification</Button>
          <button type="button" className="min-h-6 text-sm underline" disabled={busy} onClick={() => void start()}>Start again with a new code</button>
          <button type="button" className="ml-4 min-h-6 text-sm underline" disabled={busy} onClick={() => { setSetup(null); setError(''); setMethod('phone'); }}>Get codes on my mobile instead</button>
        </form>
      )}
      <button type="button" className="mt-5 min-h-6 text-xs text-muted-foreground underline" onClick={() => void signOut()}>Sign out</button>
    </AuthLayout>
  );
}

export default SecuritySetupPage;
