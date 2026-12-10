import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { BillingDetailsFields } from '@/components/billing/BillingDetailsFields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBillingContact } from '@/hooks/use-billing-contact';
import { useOrderQuote, quoteBody, type ChangeMode, type OrderQuote } from '@/hooks/use-order-quote';
import { useRazorpayCheckout } from '@/hooks/use-razorpay-checkout';
import {
  EMPTY_BILLING_DETAILS,
  billingDetailsPayload,
  validateBillingDetails,
  type BillingDetailsErrors,
  type BillingDetailsForm,
} from '@/lib/billing-details';
import { formatRupees, type Catalogue } from '@/lib/plan-catalogue';
import { planChangeKind, type PlanChangeKind } from '@/lib/plan-change';
import { formatRegionalDate } from '@/lib/format-money';
import type { BillingInterval, SubscriptionSnapshot } from '@/lib/plans';

export type PaidPayload = {
  orderId: string;
  paymentId: string;
  signature: string;
  plan: 'pro' | 'plus';
  billing: BillingInterval;
};

type Props = {
  /** The plan being chosen: PRO is Starter and PLUS is Growth under the 2027 plans. */
  plan: 'PRO' | 'PLUS';
  subscription: SubscriptionSnapshot;
  catalogue: Catalogue;
  onClose: () => void;
  onPaid: (payload: PaidPayload) => void | Promise<void>;
};

const TITLE: Record<PlanChangeKind, (name: string) => string> = {
  new: (name) => `Choose ${name}`,
  renew: (name) => `Renew ${name}`,
  upgrade: (name) => `Upgrade to ${name}`,
  downgrade: (name) => `Move to ${name} from your next renewal`,
};

const lowerPlan = (plan: 'PRO' | 'PLUS') => (plan === 'PRO' ? 'pro' : 'plus') as 'pro' | 'plus';

function QuoteLines({ quote, planName, couponCode }: { quote: OrderQuote; planName: string; couponCode: string }) {
  const discountLabel = quote.promotion === 'renewal_discount' ? 'Renewal discount' : couponCode ? `Coupon ${couponCode}` : 'Discount';
  return (
    <dl className="space-y-1.5 text-sm" aria-label="Order summary">
      <div className="flex justify-between gap-4"><dt>{planName}, 1 year</dt><dd className="tabular-nums">{formatRupees(quote.listPaise)}</dd></div>
      {quote.discountPaise > 0 ? <div className="flex justify-between gap-4 text-emerald-700 dark:text-emerald-400"><dt>{discountLabel}</dt><dd className="tabular-nums">−{formatRupees(quote.discountPaise)}</dd></div> : null}
      {quote.creditPaise > 0 ? <div className="flex justify-between gap-4 text-emerald-700 dark:text-emerald-400"><dt>Credit for unused time on your current plan</dt><dd className="tabular-nums">−{formatRupees(quote.creditPaise)}</dd></div> : null}
      <div className="flex justify-between gap-4 border-t pt-1.5"><dt>Price before GST</dt><dd className="tabular-nums">{formatRupees(quote.netPaise)}</dd></div>
      <div className="flex justify-between gap-4"><dt>GST ({quote.gstPercent}%)</dt><dd className="tabular-nums">{formatRupees(quote.taxPaise)}</dd></div>
      <div className="flex justify-between gap-4 border-t pt-1.5 text-base font-semibold"><dt>Total to pay</dt><dd className="tabular-nums">{formatRupees(quote.totalPaise)}</dd></div>
      {quote.bonusMonths > 0 ? <div className="text-emerald-700 dark:text-emerald-400">{quote.bonusMonths} free month{quote.bonusMonths === 1 ? '' : 's'} added to your plan.</div> : null}
    </dl>
  );
}

/**
 * Choosing a plan on the signed-in billing page under the 2027 plans: what the server says the order costs (price, the
 * discount, the credit for unused time, GST and the total), when it starts, the details for the GST invoice, then payment.
 * The page works no price out itself. An upgrade can start now or at renewal; a lower plan only at the next renewal.
 */
export function PlanChangePanel({ plan, subscription, catalogue, onClose, onPaid }: Props) {
  const { checkout, loading: paying } = useRazorpayCheckout();
  const kind = planChangeKind(subscription, plan);
  const planName = catalogue.plans.find((p) => p.id === plan)?.name ?? plan;
  const [changeMode, setChangeMode] = useState<ChangeMode>('now');
  const [couponInput, setCouponInput] = useState('');
  const [coupon, setCoupon] = useState('');
  const [form, setForm] = useState<BillingDetailsForm>(EMPTY_BILLING_DETAILS);
  const [emailSent, setEmailSent] = useState(false);
  const [errors, setErrors] = useState<BillingDetailsErrors>({});
  const [payError, setPayError] = useState('');
  const contact = useBillingContact();

  // Only an upgrade has a choice; every other change is the server's to decide.
  const request = { plan: lowerPlan(plan), billing: 'yearly' as const, ...(coupon ? { couponCode: coupon } : {}), ...(kind === 'upgrade' ? { changeMode } : {}) };
  const { quote, loading, error } = useOrderQuote(request);

  // The saved billing contact is the one detail the API hands back; the rest is asked again.
  const savedEmail = contact.data?.email ?? null;
  useEffect(() => {
    if (!savedEmail || emailSent) return;
    setForm((current) => (current.email ? current : { ...current, email: savedEmail }));
    setEmailSent(true);
  }, [savedEmail, emailSent]);

  const startsAt = subscription.subscriptionEndsAt ? formatRegionalDate(subscription.subscriptionEndsAt) : null;

  async function pay() {
    setPayError('');
    const found = validateBillingDetails(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const billingDetails = billingDetailsPayload(form, emailSent);
    try {
      await checkout({
        plan: lowerPlan(plan),
        billing: 'yearly',
        orderEndpoint: '/billing/upgrade-order',
        orderBody: { ...quoteBody(request), ...(billingDetails ? { billingDetails } : {}) },
        onSuccess: async (response) => {
          await onPaid({ orderId: response.razorpay_order_id, paymentId: response.razorpay_payment_id, signature: response.razorpay_signature, plan: lowerPlan(plan), billing: 'yearly' });
          toast.success('Payment verified. Your plan is active.');
          onClose();
        },
        onDismiss: () => toast.message('Payment cancelled'),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Payment could not be completed';
      if (message !== 'Payment cancelled') setPayError(message);
    }
  }

  const busy = paying || loading;
  return (
    <section aria-label={TITLE[kind](planName)} className="rounded-2xl border border-primary/30 bg-card p-5 shadow-xs sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-lg font-semibold text-foreground">{TITLE[kind](planName)}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={paying}>Close</Button>
      </div>

      {kind === 'upgrade' ? (
        <fieldset className="mt-4 space-y-2 text-sm" disabled={paying}>
          <legend className="font-medium">When should {planName} start?</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="change-mode" className="mt-1" checked={changeMode === 'now'} onChange={() => setChangeMode('now')} />
            <span><span className="font-medium">Start now</span>: you get a credit for the unused time on your current plan.</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="change-mode" className="mt-1" checked={changeMode === 'at_renewal'} onChange={() => setChangeMode('at_renewal')} />
            <span><span className="font-medium">Start at renewal</span>{startsAt ? `: ${planName} begins on ${startsAt}, when your current period ends.` : ': when your current period ends.'}</span>
          </label>
        </fieldset>
      ) : null}
      {kind === 'downgrade' ? <p className="mt-3 text-sm text-muted-foreground">A lower plan starts when your current period ends{startsAt ? `, on ${startsAt}` : ''}. Until then you keep what you have. If you are over its limits, we say what to reduce first.</p> : null}
      {kind === 'renew' ? <p className="mt-3 text-sm text-muted-foreground">Renewing adds a year after your current period ends{startsAt ? ` on ${startsAt}` : ''}.</p> : null}

      <div className="mt-4 rounded-xl border border-border bg-muted/30 p-4" aria-live="polite">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {!error && loading && !quote ? <p className="text-sm text-muted-foreground">Working out the price…</p> : null}
        {!error && quote ? (
          <div className="space-y-3">
            <QuoteLines quote={quote} planName={planName} couponCode={coupon} />
            <p className="text-xs text-muted-foreground">
              {quote.changeMode === 'at_renewal'
                ? `Starts when your current period ends${startsAt ? ` on ${startsAt}` : ''}.`
                : 'Starts as soon as the payment is confirmed.'}
              {' '}Billed yearly; GST is added at {quote.gstPercent}%.
            </p>
          </div>
        ) : null}
      </div>

      <div className="mt-4">
        {coupon ? (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            Coupon <span className="font-mono font-semibold">{coupon}</span>
            <button type="button" className="text-xs underline" disabled={paying} onClick={() => { setCoupon(''); setCouponInput(''); }}>Remove coupon</button>
          </p>
        ) : (
          <form
            className="flex max-w-sm gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (couponInput.trim()) setCoupon(couponInput.trim().toUpperCase());
            }}
          >
            <Input aria-label="Coupon code" placeholder="Coupon code" className="uppercase" maxLength={32} value={couponInput} disabled={paying} onChange={(event) => setCouponInput(event.target.value)} />
            <Button type="submit" variant="outline" disabled={paying || !couponInput.trim()}>Apply</Button>
          </form>
        )}
      </div>

      <div className="mt-5">
        <h4 className="text-sm font-semibold">Details for your GST invoice (optional)</h4>
        <p className="mb-3 mt-1 text-xs text-muted-foreground">Add your GSTIN to claim input tax credit. Without one you still get an invoice.</p>
        <BillingDetailsFields
          value={form}
          errors={errors}
          disabled={paying}
          idPrefix="plan-billing"
          onChange={(next, changed) => {
            setForm(next);
            if (changed === 'email') setEmailSent(true);
            setErrors({});
          }}
        />
      </div>

      {payError ? <p role="alert" className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{payError}</p> : null}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button type="button" disabled={busy || !quote || Boolean(error)} onClick={() => void pay()}>
          {quote ? `Pay ${formatRupees(quote.totalPaise)}` : 'Pay'}
        </Button>
        <Button type="button" variant="ghost" disabled={paying} onClick={onClose}>Cancel</Button>
      </div>
    </section>
  );
}
