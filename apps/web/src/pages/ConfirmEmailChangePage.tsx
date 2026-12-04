import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ShieldAlert, XCircle } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { portalPost } from '@/lib/portal-api';
import { useAuthStore } from '@/store/authStore';

/**
 * Opened from the link sent to the new address (email plan slice 4b). The change is made only on
 * an explicit click: mail scanners and link previews that open the page must not make it.
 */
export function ConfirmEmailChangePage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const [state, setState] = useState<'confirm' | 'loading' | 'success' | 'error'>(token ? 'confirm' : 'error');
  const [email, setEmail] = useState('');
  const [error, setError] = useState(token ? '' : 'This link is incomplete. Open the full link from the email, or start again in Settings.');

  async function confirm() {
    setState('loading');
    try {
      const data = await portalPost<{ email: string }>('/auth/email-change/confirm', { token });
      setEmail(data.email);
      if (user) setUser({ ...user, email: data.email });
      setState('success');
    } catch (err) {
      setError(getApiErrorMessage(err, 'This link has expired or was already used. Start again in Settings.'));
      setState('error');
    }
  }

  return (
    <div className="min-h-screen bg-muted">
      <header className="bg-slate-900 px-4 py-4 text-white">
        <div className="flex items-center gap-2.5">
          <span className="text-sm font-bold text-white">SoftdigitIMS</span>
          <span className="text-[11px] text-slate-300">Change sign-in email</span>
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 py-12">
        <div className="rounded-xl border border-border bg-card p-8 text-center shadow-xs">
          {state === 'confirm' && (
            <>
              <ShieldAlert className="mx-auto mb-4 h-14 w-14 text-primary" />
              <h1 className="text-xl font-semibold text-foreground">Confirm your new email</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                After this you sign in with this address, and emails about your account come here.
              </p>
              <button
                type="button"
                onClick={confirm}
                className="mt-6 inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                Confirm new email
              </button>
            </>
          )}

          {state === 'loading' && (
            <>
              <div className="mx-auto mb-4 h-10 w-10 animate-pulse rounded-full bg-slate-200 dark:bg-slate-800" />
              <p role="status" className="text-muted-foreground">Confirming…</p>
            </>
          )}

          {state === 'success' && (
            <>
              <CheckCircle2 className="mx-auto mb-4 h-14 w-14 text-emerald-600 dark:text-emerald-400" />
              <h1 className="text-xl font-semibold text-foreground">Email changed</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                You now sign in with <span className="font-medium text-foreground">{email}</span>. We told your old address too.
              </p>
            </>
          )}

          {state === 'error' && (
            <>
              <XCircle className="mx-auto mb-4 h-14 w-14 text-destructive" />
              <h1 className="text-xl font-semibold text-foreground">Couldn’t change the email</h1>
              <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>
            </>
          )}

          <Link to={user ? '/settings' : '/login'} className="mt-8 inline-block py-1 text-sm font-medium text-primary hover:underline">
            {user ? 'Back to Settings' : 'Go to sign in'}
          </Link>
        </div>
      </main>
    </div>
  );
}
