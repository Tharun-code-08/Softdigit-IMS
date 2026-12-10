import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Mail, XCircle } from '@/components/ui/icons';
import { portalGet, portalPost } from '@/lib/portal-api';

/** What a signed link controls. `productTips` is what links from before news and offers existed answer with. */
type LinkState = { email: string; scope?: 'tips' | 'news'; enabled?: boolean; productTips?: boolean };

/** The words for each kind of link. The link says which it is (a news link never touches product tips, nor the other way round). */
const COPY = {
  tips: {
    ask: 'Stop product tips?',
    onLine: 'Product tips and the monthly update go to',
    backOnLine: 'Product tips are back on for',
    off: 'Product tips are off',
    offLine: 'gets no product tips.',
    stop: 'Unsubscribe from product tips',
    turnOn: 'Turn product tips back on',
  },
  news: {
    ask: 'Stop news and offers?',
    onLine: 'News and offers from SoftdigitIMS go to',
    backOnLine: 'News and offers are back on for',
    off: 'News and offers are off',
    offLine: 'gets no news and offers.',
    stop: 'Unsubscribe from news and offers',
    turnOn: 'Turn news and offers back on',
  },
} as const;

/**
 * Opened from the unsubscribe link in a product-tip or a news-and-offers email (email plan slice 7,
 * mail plan 3.1). No sign-in. Opening the page changes nothing (mail scanners open links); the change
 * happens on the button. Mail apps that support one-click unsubscribe call the API directly instead.
 */
export function EmailUnsubscribePage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [state, setState] = useState<LinkState | null>(null);
  const [error, setError] = useState(token ? '' : 'This link is incomplete. Open the full link from the email, or change your emails in Settings.');
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    portalGet<LinkState>('/email-preferences/unsubscribe', { token })
      .then((s) => !cancelled && setState(s))
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function change(on: boolean) {
    setBusy(true);
    setError('');
    try {
      const next = await portalPost<LinkState>(`/email-preferences/${on ? 'resubscribe' : 'unsubscribe'}?token=${encodeURIComponent(token)}`);
      setState(next);
      setChanged(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const copy = COPY[state?.scope === 'news' ? 'news' : 'tips'];
  const enabled = state ? (state.enabled ?? state.productTips ?? false) : false;

  const buttonClass =
    'mt-6 inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60';

  return (
    <div className="min-h-screen bg-muted">
      <header className="bg-slate-900 px-4 py-4 text-white">
        <div className="flex items-center gap-2.5">
          <span className="text-sm font-bold text-white">SoftdigitIMS</span>
          <span className="text-[11px] text-slate-300">Email preferences</span>
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 py-12">
        <div className="rounded-xl border border-border bg-card p-8 text-center shadow-xs">
          {error && !state && (
            <>
              <XCircle className="mx-auto mb-4 h-14 w-14 text-destructive" />
              <h1 className="text-xl font-semibold text-foreground">This link does not work</h1>
              <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>
            </>
          )}

          {!error && !state && <p role="status" className="text-muted-foreground">Loading…</p>}

          {state && enabled && (
            <>
              <Mail className="mx-auto mb-4 h-14 w-14 text-primary" />
              <h1 className="text-xl font-semibold text-foreground">{copy.ask}</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {changed ? `${copy.backOnLine} ` : `${copy.onLine} `}
                <span className="font-medium text-foreground">{state.email}</span>.
                {' '}Security, account and billing emails always go.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => change(false)}
                className={`${buttonClass} bg-primary text-primary-foreground hover:bg-primary/90`}
              >
                {busy ? 'Saving…' : copy.stop}
              </button>
            </>
          )}

          {state && !enabled && (
            <>
              <CheckCircle2 className="mx-auto mb-4 h-14 w-14 text-emerald-600 dark:text-emerald-400" />
              <h1 className="text-xl font-semibold text-foreground">{changed ? 'You are unsubscribed' : copy.off}</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{state.email}</span> {copy.offLine} Security, account and billing emails still go.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => change(true)}
                className={`${buttonClass} border border-border bg-background text-foreground hover:bg-muted`}
              >
                {busy ? 'Saving…' : copy.turnOn}
              </button>
            </>
          )}

          {error && state && <p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-300">{error}</p>}

          <Link to="/settings" className="mt-8 block py-1 text-sm font-medium text-primary hover:underline">
            All email settings
          </Link>
        </div>
      </main>
    </div>
  );
}
