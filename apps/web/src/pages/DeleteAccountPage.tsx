import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingHeader } from '@/components/marketing/MarketingHeader';
import { TurnstileField } from '@/components/TurnstileField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { BRAND } from '@/lib/brand';
import { portalPost } from '@/lib/portal-api';
import { SUPPORT_EMAIL } from '@/lib/seo';

type Confirmed = { scope: 'LOGIN' | 'WORKSPACE'; dueAt: string; closes: string[] };

const FAILED = 'That did not work. Try again, or write to us.';

const Support = () => (
  <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-primary underline">
    {SUPPORT_EMAIL}
  </a>
);

const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
    {children}
  </p>
);

/** Step 2, opened from the emailed link. Only a click confirms: mail scanners open links too. */
function Confirm({ token }: { token: string }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Confirmed | null>(null);

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      setDone(await portalPost<Confirmed>('/public/account-deletion/confirm', { token }));
    } catch (err) {
      setError(getApiErrorMessage(err, FAILED));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const by = new Date(done.dueAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    return (
      <div role="status" className="space-y-3 text-sm">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-foreground">We have your request</h2>
        <p>Your sign-in and personal details are erased by {by}. We have emailed you this.</p>
        {done.closes.length ? <p>Because you are its only owner, {done.closes.join(', ')} closes when we handle the request.</p> : null}
        <p>
          To take it back before then, write to <Support />.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-sm">
      <h2 className="text-lg font-semibold text-slate-900 dark:text-foreground">Confirm your request</h2>
      <p>Press the button to ask us to delete your account. Read what is erased and what is kept above first.</p>
      {error ? <Problem>{error}</Problem> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="destructive" onClick={confirm} disabled={busy}>
          {busy ? 'Sending…' : 'Delete my account'}
        </Button>
        <Button type="button" variant="outline" onClick={() => navigate('/delete-account', { replace: true })}>
          {error ? 'Ask for a new link' : 'Not now'}
        </Button>
      </div>
    </div>
  );
}

/** Step 1: the mailbox. The answer is the same whether or not an account uses the address. */
function Ask() {
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim();
  const [email, setEmail] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const address = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(address)) return setError('Enter the email address you sign in with.');
    if (siteKey && !turnstileToken) return setError('Complete the captcha and try again.');
    setBusy(true);
    try {
      const answer = await portalPost<{ message: string }>('/public/account-deletion', { email: address, ...(turnstileToken ? { turnstileToken } : {}) });
      setSent(answer.message);
    } catch (err) {
      // The captcha token was spent by this attempt; get a fresh one.
      setTurnstileResetKey((n) => n + 1);
      setError(getApiErrorMessage(err, FAILED));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <p role="status" className="text-sm">
        {sent}
      </p>
    );
  }

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="delete-account-email">Email address you sign in with</Label>
        <Input id="delete-account-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </div>
      <TurnstileField siteKey={siteKey} onToken={setTurnstileToken} resetKey={turnstileResetKey} />
      {error ? <Problem>{error}</Problem> : null}
      <Button type="submit" disabled={busy}>
        {busy ? 'Sending…' : 'Email me a link'}
      </Button>
    </form>
  );
}

const heading = 'mt-8 text-lg font-semibold text-slate-900 dark:text-foreground';
const list = 'mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-600 dark:text-slate-400';

/** Public page: ask for a SoftdigitIMS account to be deleted, from the website or the phone app's store listing. */
export function DeleteAccountPage() {
  // The emailed link carries its token after "#", which is never sent to a server.
  const token = new URLSearchParams(useLocation().hash.slice(1)).get('token');

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-muted/40 dark:text-foreground">
      <MarketingHeader />
      <main className="flex-1">
        <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Your account</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl dark:text-foreground">Delete your account</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            You can ask for your {BRAND.productName} account to be deleted in the phone app, or here with your email address.
          </p>

          <h2 className={heading}>What is erased</h2>
          <ul className={list}>
            <li>Your sign-in, name, email address and mobile number, within 30 days.</li>
            <li>Your access to every business you work in.</li>
            <li>
              If you are the only owner of a business, its workspace closes and the logins of people who work only there are erased too. Only our
              support team can open a closed workspace again.
            </li>
          </ul>

          <h2 className={heading}>What is kept</h2>
          <ul className={list}>
            <li>Bills, stock, accounts and other business records stay with the business. Where they show who did something, you appear as a deleted user.</li>
            <li>The activity log of a business is kept as it was written, and can still hold your name or email address.</li>
            <li>GST records are kept for 72 months and company books for 8 years, as the law requires.</li>
            <li>An employee record your employer holds (attendance, leave, pay) stays with your employer.</li>
            <li>If you used a free trial, we remember the number or Google account it was given to, so it is not given twice.</li>
          </ul>

          <section aria-label="Delete your account" className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 dark:border-border dark:bg-card">
            {token ? <Confirm key={token} token={token} /> : <Ask />}
          </section>

          <p className="mt-6 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            No email address on your account, no access to it, or your workspace is suspended and no link arrives? Write to <Support />. See also our{' '}
            <Link to="/privacy" className="font-medium text-primary underline">
              Privacy Policy
            </Link>
            .
          </p>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}

export default DeleteAccountPage;
