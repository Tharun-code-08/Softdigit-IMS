import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { CheckoutShell, CheckoutView } from '@/components/checkout/CheckoutView';
import { limitsLine, lowerPlan, planFromParam } from '@/components/checkout/checkout-plan';
import { Button } from '@/components/ui/button';
import { useBillingContact } from '@/hooks/use-billing-contact';
import { useCheckoutPayment } from '@/hooks/use-checkout-payment';
import { quoteBody, useOrderQuote, type ChangeMode, type QuoteRequest } from '@/hooks/use-order-quote';
import { usePlanCatalogue } from '@/hooks/use-plan-catalogue';
import { useSubscription } from '@/hooks/use-subscription';
import { applyPaidUpgrade } from '@/lib/apply-upgrade';
import { EMPTY_BILLING_DETAILS, billingDetailsPayload, validateBillingDetails, type BillingDetailsErrors, type BillingDetailsForm } from '@/lib/billing-details';
import { formatRegionalDate } from '@/lib/format-money';
import { planChangeKind, type PlanChangeKind } from '@/lib/plan-change';
import { subscriptionPricingVersion, type SubscriptionSnapshot } from '@/lib/plans';
import { useAuthStore } from '@/store/authStore';

const BACK = { to: '/upgrade', label: 'Back to Billing' };

const TITLE: Record<PlanChangeKind, (name: string) => string> = {
  new: (name) => `Choose ${name}`,
  renew: (name) => `Renew ${name}`,
  upgrade: (name) => `Upgrade to ${name}`,
  downgrade: (name) => `Move to ${name} from your next renewal`,
};

/** Our payment page for a signed-in workspace: `/upgrade/checkout?plan=pro|plus`. */
export function BillingCheckoutPage() {
  const [params] = useSearchParams();
  const plan = planFromParam(params.get('plan'));
  const { data: subscription, isLoading } = useSubscription();
  if (!plan) return <Navigate to="/upgrade" replace />;
  if (!subscription) {
    if (!isLoading) return <Navigate to="/upgrade" replace />;
    return <CheckoutShell back={BACK}><p role="status" className="text-sm text-muted-foreground">Loading your plan…</p></CheckoutShell>;
  }
  // This page sells the 2027 plans; a workspace on today's plans pays from Billing as before.
  if (subscriptionPricingVersion(subscription) !== '2027') return <Navigate to="/upgrade" replace />;
  return <BillingCheckout key={plan} plan={plan} subscription={subscription} />;
}

function BillingCheckout({ plan, subscription }: { plan: 'PRO' | 'PLUS'; subscription: SubscriptionSnapshot }) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const view = usePlanCatalogue({ version: '2027' });
  const entry = view.catalogue?.plans.find((p) => p.id === plan);
  const planName = entry?.name ?? plan;
  // The plan as it was when the page opened: paying changes it, and the page must not re-title itself under the buyer.
  const [opened] = useState(subscription);
  const kind = planChangeKind(opened, plan);
  const [changeMode, setChangeMode] = useState<ChangeMode>('now');
  const [coupon, setCoupon] = useState('');
  const [form, setForm] = useState<BillingDetailsForm>(EMPTY_BILLING_DETAILS);
  const [emailSent, setEmailSent] = useState(false);
  const [errors, setErrors] = useState<BillingDetailsErrors>({});
  const [paid, setPaid] = useState<{ title: string; paymentId?: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const { pay, paying, outcome } = useCheckoutPayment();
  const contact = useBillingContact();

  // Only an upgrade has a choice; every other change is the server's to decide.
  const request: QuoteRequest = { plan: lowerPlan(plan), billing: 'yearly', ...(coupon ? { couponCode: coupon } : {}), ...(kind === 'upgrade' ? { changeMode } : {}) };
  const { quote, loading, error, refetch } = useOrderQuote(paid ? null : request);

  // The saved billing contact is the one detail the API hands back; the rest is asked again.
  const savedEmail = contact.data?.email ?? null;
  useEffect(() => {
    if (!savedEmail || emailSent) return;
    setForm((current) => (current.email ? current : { ...current, email: savedEmail }));
    setEmailSent(true);
  }, [savedEmail, emailSent]);

  const endsOn = opened.subscriptionEndsAt ? formatRegionalDate(opened.subscriptionEndsAt) : null;

  function paidTitle(mode: string): string {
    if (mode === 'at_renewal' && opened.plan !== plan) return `${planName} is paid for and starts ${endsOn ? `on ${endsOn}` : 'at renewal'}`;
    const until = queryClient.getQueryData<SubscriptionSnapshot>(['billing', 'subscription'])?.subscriptionEndsAt;
    // The old date means the subscription could not be read again; better no date than a wrong one.
    return until && until !== opened.subscriptionEndsAt ? `${planName} is active until ${formatRegionalDate(until)}` : `${planName} is active`;
  }

  async function onPay(method: Parameters<typeof pay>[0]['method']) {
    if (!quote) return;
    const found = validateBillingDetails(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const billingDetails = billingDetailsPayload(form, emailSent);
    const mode = quote.changeMode;
    let done = false;
    await pay({
      plan: lowerPlan(plan),
      billing: 'yearly',
      method,
      expectedAmountPaise: quote.totalPaise,
      description: `${planName}, 1 year`,
      prefill: { name: user?.name, email: user?.email },
      orderEndpoint: '/billing/upgrade-order',
      orderBody: { ...quoteBody(request), ...(billingDetails ? { billingDetails } : {}) },
      onSuccess: async (response) => {
        await applyPaidUpgrade({ orderId: response.razorpay_order_id, paymentId: response.razorpay_payment_id, signature: response.razorpay_signature }, queryClient);
        done = true;
        setPaid({ title: paidTitle(mode), paymentId: response.razorpay_payment_id });
      },
    });
    // The price can have moved (a changed price, a used-up coupon), so it is asked again before another try.
    if (!done) void refetch();
  }

  async function checkStatus() {
    setChecking(true);
    try {
      await queryClient.refetchQueries({ queryKey: ['billing', 'subscription'] });
      const now = queryClient.getQueryData<SubscriptionSnapshot>(['billing', 'subscription']);
      if (now && (now.plan !== opened.plan || now.subscriptionEndsAt !== opened.subscriptionEndsAt)) {
        void queryClient.invalidateQueries({ queryKey: ['billing', 'invoices'] });
        setPaid({ title: paidTitle(quote?.changeMode ?? 'now') });
      } else {
        toast.message('We have not received a confirmed payment yet. It can take a few minutes.');
      }
    } finally {
      setChecking(false);
    }
  }

  if (paid) {
    return (
      <CheckoutShell back={BACK}>
        <section aria-label="Payment received" className="mx-auto max-w-md space-y-4 rounded-[10px] border border-border bg-card p-6">
          <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400">Paid</p>
          <h1 className="text-xl font-bold">{paid.title}</h1>
          {paid.paymentId ? <p className="text-sm text-muted-foreground">Payment ID <span className="font-mono">{paid.paymentId}</span></p> : null}
          <p className="text-sm text-muted-foreground">Your tax invoice is in Billing, under Subscription invoices.</p>
          <div className="flex flex-col gap-2">
            <Button asChild><Link to="/upgrade">See your invoice in Billing</Link></Button>
            <Button asChild variant="outline"><Link to="/dashboard">Go to your workspace</Link></Button>
          </div>
        </section>
      </CheckoutShell>
    );
  }

  return (
    <CheckoutShell back={BACK}>
      <CheckoutView
        title={TITLE[kind](planName)}
        intro={kind === 'upgrade' ? (
          <fieldset className="mt-4 space-y-2 text-sm" disabled={paying}>
            <legend className="font-semibold">When should {planName} start?</legend>
            {([['now', 'Start now', 'You get a credit for the unused time on your current plan.'], ['at_renewal', 'Start at renewal', `${planName} begins ${endsOn ? `on ${endsOn}, ` : ''}when your current period ends.`]] as const).map(([value, label, sub]) => (
              <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 ${changeMode === value ? 'border-primary bg-accent' : 'border-border bg-card'}`}>
                <input type="radio" name="change-mode" className="mt-1 accent-[hsl(var(--primary))]" checked={changeMode === value} onChange={() => setChangeMode(value)} />
                <span><span className="block font-semibold">{label}</span><span className="text-xs text-muted-foreground">{sub}</span></span>
              </label>
            ))}
          </fieldset>
        ) : kind === 'downgrade' ? (
          <p className="mt-3 text-sm text-muted-foreground">A lower plan starts when your current period ends{endsOn ? `, on ${endsOn}` : ''}. Until then you keep what you have. If you are over its limits, we say what to reduce first.</p>
        ) : kind === 'renew' ? (
          <p className="mt-3 text-sm text-muted-foreground">Renewing adds a year after your current period ends{endsOn ? ` on ${endsOn}` : ''}.</p>
        ) : null}
        planName={planName}
        planSub={<>{limitsLine(entry)}<span className="block">{quote?.changeMode === 'at_renewal' ? `Starts when your current period ends${endsOn ? ` on ${endsOn}` : ''}.` : 'Starts as soon as the payment is confirmed.'}</span></>}
        quote={quote}
        loading={loading}
        quoteError={error}
        coupon={coupon}
        onCoupon={setCoupon}
        details={form}
        businessName={user?.workspaces?.find((w) => w.active)?.companyName}
        detailErrors={errors}
        onDetails={(next, changed) => {
          setForm(next);
          if (changed === 'email') setEmailSent(true);
          setErrors({});
        }}
        showEmail
        paying={paying}
        outcome={outcome}
        onPay={(method) => void onPay(method)}
        onCheckStatus={() => void checkStatus()}
        checking={checking}
      />
    </CheckoutShell>
  );
}

export default BillingCheckoutPage;
