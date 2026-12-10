import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { OtpCodeInput } from '@/components/auth/OtpCodeInput';
import { TurnstileField } from '@/components/TurnstileField';
import { TalkToUsButton } from '@/components/talk-to-us/TalkToUsButton';
import { BillingDetailsFields } from '@/components/billing/BillingDetailsFields';
import { CouponBox, formatPaise } from '@/components/billing/CouponBox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Check, X } from '@/components/ui/icons';
import { api } from '@/api/client';
import { useCouponQuotes } from '@/hooks/use-coupon-quotes';
import { usePlanCatalogue } from '@/hooks/use-plan-catalogue';
import { useRazorpayCheckout } from '@/hooks/use-razorpay-checkout';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { EMPTY_BILLING_DETAILS, billingDetailsPayload, validateBillingDetails, type BillingDetailsErrors, type BillingDetailsForm } from '@/lib/billing-details';
import { cataloguePlan, formatRupees, supportLines, yearlyLine, type CataloguePlan } from '@/lib/plan-catalogue';
import { ENTERPRISE_PLAN, PLAN_CATALOG, planDisplayName, planPrice, yearlySavingsLabel, type BillingInterval } from '@/lib/plans';
import { refreshCurrentUser } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';

type Paid = 'pro' | 'plus';
type PlanSnapshot = {
  stage: string;
  firstName: string;
  /** method: how the trial is proven. 'google' (no SMS provider) needs no phone step. */
  trial: { available: boolean; method?: 'phone' | 'google' | null; testMode: boolean; eligible: boolean };
  preselect: { plan: Paid; billing: BillingInterval } | null;
  pendingCheckout: { plan: Paid; billing: BillingInterval; amountPaise: number; status: string; hasOrder: boolean; couponCode?: string | null } | null;
};

const unwrap = <T,>(response: { data: unknown }): T => (((response.data as { data?: T }).data ?? response.data) as T);
const inr = (rupees: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(rupees);

/**
 * Choose a plan, the last step before the dashboard. Trial: captcha and a phone code,
 * then the workspace starts at once (no payment). Pro or Plus: Razorpay; the workspace
 * opens only after the server verifies the payment. A checkout left open (closed modal,
 * failed payment, another device) can be resumed or replaced.
 */
export function ChoosePlanPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { checkout, loading: paying } = useRazorpayCheckout();
  const [snapshot, setSnapshot] = useState<PlanSnapshot | null>(null);
  const [billing, setBilling] = useState<BillingInterval>('yearly');
  const [agreed, setAgreed] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [trialOpen, setTrialOpen] = useState(false);
  const [mobile, setMobile] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [codeSentTo, setCodeSentTo] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim();
  const coupon = useCouponQuotes('/welcome/coupon-quote', billing);
  // The 2027 plans: yearly only, details for the GST invoice, and a coupon typed without a price preview (the
  // coupon check on this step prices from today's list, so under 2027 the server applies the code when the order is made).
  const [typedCoupon, setTypedCoupon] = useState('');
  const [details, setDetails] = useState<BillingDetailsForm>(EMPTY_BILLING_DETAILS);
  const [detailErrors, setDetailErrors] = useState<BillingDetailsErrors>({});

  const load = useCallback(async () => {
    const state = unwrap<PlanSnapshot>(await api.get('/welcome/plan'));
    setSnapshot(state);
    if (state.preselect) setBilling(state.preselect.billing);
    if (state.pendingCheckout) setBilling(state.pendingCheckout.billing);
    return state;
  }, []);

  useEffect(() => { load().catch((err) => setError(getApiErrorMessage(err, 'Could not load plans. Reload the page.'))); }, [load]);
  // After the first request above, so the plan snapshot is always asked for first. A visitor without a workspace follows the platform default.
  const view = usePlanCatalogue();
  const is2027 = view.version === '2027' && view.catalogue !== null;
  const period: BillingInterval = is2027 ? 'yearly' : billing;

  async function enterWorkspace() {
    await refreshCurrentUser();
    navigate('/dashboard', { replace: true });
  }

  async function run(message: string, work: () => Promise<void>) {
    setBusy(message); setError('');
    try { await work(); } catch (err) { setError(getApiErrorMessage(err, err instanceof Error ? err.message : 'Please try again.')); }
    finally { setBusy(''); }
  }

  function needConsent() {
    if (agreed) return false;
    setError('Please accept the Terms of Service and Privacy Policy to continue.');
    return true;
  }

  const sendCode = () => {
    if (needConsent()) return;
    void run('Sending your code…', async () => {
      try {
        const sent = unwrap<{ phoneMasked: string }>(await api.post('/welcome/trial/start', { mobile, turnstileToken: turnstileToken || undefined }));
        setCodeSentTo(sent.phoneMasked);
        setCode('');
      } finally {
        // A captcha token is single use.
        setTurnstileReset((n) => n + 1);
      }
    });
  };

  const startTrial = () => {
    if (needConsent()) return;
    void run('Starting your free trial…', async () => {
      await api.post('/welcome/trial/verify', { mobile, code, agreedToTerms: true, marketingOptIn: marketing });
      await enterWorkspace();
    });
  };

  const startGoogleTrial = () => {
    if (needConsent()) return;
    void run('Starting your free trial…', async () => {
      try {
        await api.post('/welcome/trial/google', { agreedToTerms: true, marketingOptIn: marketing, turnstileToken: turnstileToken || undefined });
      } finally {
        setTurnstileReset((n) => n + 1);
      }
      await enterWorkspace();
    });
  };

  const buy = (plan: Paid, couponCode = is2027 ? typedCoupon.trim().toUpperCase() || undefined : coupon.codeFor(plan)) => {
    if (needConsent()) return;
    let billingDetails: ReturnType<typeof billingDetailsPayload>;
    if (is2027) {
      const found = validateBillingDetails(details);
      setDetailErrors(found);
      if (Object.keys(found).length > 0) { setError('Check the details for your GST invoice.'); return; }
      billingDetails = billingDetailsPayload(details, false);
    }
    void run('Preparing secure checkout…', async () => {
      try {
        await checkout({
          plan, billing: period,
          orderEndpoint: '/welcome/checkout',
          orderBody: { plan, billing: period, agreedToTerms: true, marketingOptIn: marketing, ...(couponCode ? { couponCode } : {}), ...(billingDetails ? { billingDetails } : {}) },
          verifyEndpoint: '/welcome/payment/verify',
          prefill: { name: user?.name, email: user?.email },
          onSuccess: enterWorkspace,
        });
      } catch (err) {
        await load().catch(() => undefined);
        if (err instanceof Error && err.message === 'Payment cancelled') {
          throw new Error('Payment was not completed. You can resume it any time, or choose a different plan.', { cause: err });
        }
        throw err;
      }
    });
  };

  const checkStatus = () => void run('Checking your payment…', async () => {
    const state = await load();
    if (state.stage === 'DONE') return enterWorkspace();
    setError('We have not received a confirmed payment yet. If you were charged, it can take a minute; check again shortly.');
  });

  const switchPlan = () => void run('Clearing the unfinished checkout…', async () => {
    await api.post('/welcome/checkout/cancel');
    await load();
  });

  const disabled = Boolean(busy) || paying;
  const pending = snapshot?.pendingCheckout;
  const trial = snapshot?.trial;
  const trialState = !trial ? 'loading' : !trial.available ? 'soon' : !trial.eligible ? 'used' : 'open';
  const trialDays = view.trialDays;
  const names = { pro: planDisplayName('PRO', view.version), plus: planDisplayName('PLUS', view.version) };

  return <AuthLayout full headline={'Pick a plan.\nStart working today.'} description={`Start free for ${trialDays} days, or go straight to ${names.pro} or ${names.plus}. Change or cancel any time.`}>
    <div className="auth-form-heading">
      <span className="auth-eyebrow">CHOOSE YOUR PLAN</span>
      <h1>{snapshot?.firstName ? `${snapshot.firstName}, choose a plan` : 'Choose a plan'}</h1>
      <p>Your workspace is ready as soon as you pick one. No payment is needed for the trial.</p>
    </div>

    {pending && <div role="status" className="mb-5 rounded-xl border border-amber-300/60 bg-amber-50 p-4 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
      <p className="font-medium">You have an unfinished {names[pending.plan]} ({pending.billing}) checkout of {inr(pending.amountPaise / 100)}.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={disabled} onClick={() => { setAgreed(true); buy(pending.plan, pending.couponCode ?? undefined); }}>Resume payment</Button>
        <Button size="sm" variant="outline" disabled={disabled} onClick={checkStatus}>Check payment status</Button>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={switchPlan}>Choose a different plan</Button>
      </div>
    </div>}

    {!is2027 && <div className="mb-5 inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 p-1" role="group" aria-label="Billing period">
      {(['monthly', 'yearly'] as const).map((interval) => (
        <button key={interval} type="button" aria-pressed={billing === interval} onClick={() => setBilling(interval)}
          className={cn('rounded-full px-4 py-1.5 text-sm font-medium transition', billing === interval ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
          {interval === 'monthly' ? 'Monthly' : 'Yearly'}
          {interval === 'yearly' && <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">{yearlySavingsLabel()}</span>}
        </button>
      ))}
    </div>}

    <div className="mb-5 space-y-2 text-sm">
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
        <span>I agree to the <Link className="underline" to="/terms" target="_blank">Terms of Service</Link> and <Link className="underline" to="/privacy" target="_blank">Privacy Policy</Link>.</span></label>
      <label className="flex items-start gap-2 text-muted-foreground"><input type="checkbox" className="mt-1" checked={marketing} onChange={(event) => setMarketing(event.target.checked)} />
        <span>Send me product tips and offers by email (optional).</span></label>
    </div>

    {is2027 ? <div className="mb-5 max-w-sm">
      <Label htmlFor="typed-coupon">Coupon code (optional)</Label>
      <Input id="typed-coupon" className="uppercase" maxLength={32} value={typedCoupon} disabled={disabled} onChange={(event) => setTypedCoupon(event.target.value)} />
      <p className="mt-1 text-xs text-muted-foreground">The discount is applied when you pay; the payment window shows the total.</p>
    </div> : <CouponBox coupon={coupon} disabled={disabled} className="mb-5" />}

    <div className="grid gap-4 md:grid-cols-3">
      <PlanCard
        title="Free trial" price={inr(0)} period={`for ${trialDays} days`} features={is2027 ? catalogueFeatures(cataloguePlan(view.catalogue!, 'TRIAL')) : PLAN_CATALOG.trial.features} all={is2027}
        note={trialState === 'soon' ? 'Free trial coming soon' : trialState === 'used' ? 'You have already used your free trial' : 'No payment details needed'}
        action={<Button className="w-full" variant="outline" disabled={disabled || trialState !== 'open' || Boolean(pending)} onClick={() => setTrialOpen(true)}>{trialState === 'soon' ? 'Coming soon' : 'Start free trial'}</Button>}
        selected={trialOpen}
      />
      {(['pro', 'plus'] as const).map((plan) => {
        if (is2027) {
          const entry = cataloguePlan(view.catalogue!, plan === 'pro' ? 'PRO' : 'PLUS');
          return (
            <PlanCard key={plan}
              title={entry.name} badge={entry.badge ?? undefined}
              price={formatRupees((entry.perMonthRupees ?? 0) * 100)} period="a month, billed annually"
              features={catalogueFeatures(entry)} all
              note={`${yearlyLine(entry)}${view.gstPercent ? ` (${view.gstPercent}% GST)` : ''}`}
              selected={snapshot?.preselect?.plan === plan && !pending}
              action={<Button className="w-full" disabled={disabled} onClick={() => buy(plan)}>Choose {entry.name}</Button>}
            />
          );
        }
        return (
        <PlanCard key={plan}
          title={PLAN_CATALOG[plan].name} badge={plan === 'pro' ? PLAN_CATALOG.pro.badge : undefined}
          price={inr(planPrice(plan, billing))} period={billing === 'yearly' ? '/month, billed yearly' : '/month'}
          features={PLAN_CATALOG[plan].features}
          note={coupon.quotes[plan]
            ? `${formatPaise(coupon.quotes[plan]!.amountPaise)} today with ${coupon.applied} (was ${formatPaise(coupon.quotes[plan]!.baseAmountPaise)})`
            : billing === 'yearly' ? `${inr(planPrice(plan, 'yearly') * 12)} today, renews yearly` : `${inr(planPrice(plan, 'monthly'))} today, renews monthly`}
          selected={snapshot?.preselect?.plan === plan && !pending}
          action={<Button className="w-full" disabled={disabled} onClick={() => buy(plan)}>Choose {PLAN_CATALOG[plan].name}</Button>}
        />
        );
      })}
      <article className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 md:col-span-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-base font-semibold">{ENTERPRISE_PLAN.name}</h2>
          <p className="mt-1 text-lg font-bold">{ENTERPRISE_PLAN.price}</p>
          <ul className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
            {ENTERPRISE_PLAN.features.map((feature) => (
              <li key={feature} className="flex items-center gap-2"><Check className="h-4 w-4 text-emerald-600" />{feature}</li>
            ))}
          </ul>
        </div>
        <TalkToUsButton source="pricing_page" variant="outline" className="shrink-0">{ENTERPRISE_PLAN.cta}</TalkToUsButton>
      </article>
    </div>

    {trialOpen && trialState === 'open' && trial?.method === 'google' && <section aria-label="Start your free trial" className="mt-5 space-y-4 rounded-xl border border-border p-4">
      <h2 className="font-semibold">Start your {trialDays}-day free trial</h2>
      <p className="text-sm text-muted-foreground">Your Google account verifies the trial: one free trial per Google account. No payment details needed.</p>
      <TurnstileField siteKey={siteKey} onToken={setTurnstileToken} resetKey={turnstileReset} />
      <Button disabled={disabled || (Boolean(siteKey) && !turnstileToken)} onClick={startGoogleTrial}>Start free trial</Button>
    </section>}

    {trialOpen && trialState === 'open' && trial?.method !== 'google' && <section aria-label="Start your free trial" className="mt-5 space-y-4 rounded-xl border border-border p-4">
      <h2 className="font-semibold">Verify your mobile number to start the trial</h2>
      {trial?.testMode && <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">Test mode: no message is sent. Use the code 000000.</p>}
      {!codeSentTo ? <>
        <div><Label htmlFor="trial-mobile">Mobile number</Label><Input id="trial-mobile" type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" value={mobile} onChange={(event) => setMobile(event.target.value)} /></div>
        <TurnstileField siteKey={siteKey} onToken={setTurnstileToken} resetKey={turnstileReset} />
        <Button disabled={disabled || mobile.replace(/\D/g, '').length < 10 || (Boolean(siteKey) && !turnstileToken)} onClick={sendCode}>Send code</Button>
      </> : <>
        <p className="text-sm">Enter the 6-digit code sent to {codeSentTo}.</p>
        <OtpCodeInput value={code} onChange={setCode} hasError={Boolean(error)} autoFocus />
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={disabled || code.length !== 6} onClick={startTrial}>Verify and start trial</Button>
          <button type="button" className="text-sm underline" disabled={disabled} onClick={() => { setCodeSentTo(''); setCode(''); }}>Change number or resend</button>
        </div>
      </>}
    </section>}

    {(busy || paying) && <p role="status" className="auth-notice mt-4">{paying && !busy ? 'Complete the secure Razorpay checkout…' : busy}</p>}
    {error && <p role="alert" className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{error}</p>}
    {is2027 && <section aria-label="Details for your GST invoice" className="mt-5 space-y-3 rounded-xl border border-border p-4">
      <div>
        <h2 className="font-semibold">Details for your GST invoice (optional)</h2>
        <p className="mt-1 text-xs text-muted-foreground">Add your GSTIN to claim input tax credit. Without one you still get an invoice.</p>
      </div>
      <BillingDetailsFields value={details} errors={detailErrors} disabled={disabled} idPrefix="signup-billing" showEmail={false} onChange={(next) => { setDetails(next); setDetailErrors({}); }} />
    </section>}
    <p className="mt-5 text-xs text-muted-foreground">{is2027 ? 'Prices are before GST, which is added when you pay.' : 'Prices include tax under current pricing.'} Paid access starts only after the payment is verified. <Link className="underline" to="/welcome/about">Back</Link></p>
  </AuthLayout>;
}

/** A catalogue plan as the card's feature list: what it includes, what it leaves out, and its support promises. */
function catalogueFeatures(plan: CataloguePlan): { label: string; included: boolean }[] {
  return [
    ...plan.included.map((label) => ({ label, included: true })),
    ...supportLines(plan.support).map((label) => ({ label, included: true })),
    ...plan.notIncluded.map((label) => ({ label, included: false })),
  ];
}

function PlanCard({ title, badge, price, period, features, note, action, selected, all }: {
  title: string; badge?: string; price: string; period: string; note: string; selected?: boolean; all?: boolean;
  features: readonly { label: string; included: boolean }[]; action: React.ReactNode;
}) {
  return <article className={cn('flex flex-col rounded-2xl border bg-card p-5', selected ? 'border-primary ring-2 ring-primary/20' : 'border-border')}>
    <div className="flex items-center justify-between gap-2"><h2 className="text-base font-semibold">{title}</h2>{badge && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">{badge}</span>}</div>
    <p className="mt-3"><span className="text-3xl font-bold">{price}</span> <span className="text-sm text-muted-foreground">{period}</span></p>
    <p className="mt-1 text-xs text-muted-foreground">{note}</p>
    <ul className="my-4 flex-1 space-y-1.5 text-sm">
      {(all ? features : features.slice(0, 6)).map((feature) => (
        <li key={feature.label} className={cn('flex items-center gap-2', !feature.included && 'text-muted-foreground line-through')}>
          {feature.included ? <Check className="h-4 w-4 text-emerald-600" /> : <X className="h-4 w-4" />}{feature.label}
        </li>
      ))}
    </ul>
    {action}
  </article>;
}

export default ChoosePlanPage;
