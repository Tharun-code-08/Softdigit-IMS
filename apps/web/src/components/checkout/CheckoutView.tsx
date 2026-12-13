import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BillingDetailsFields } from '@/components/billing/BillingDetailsFields';
import { BrandLogoMark } from '@/components/BrandLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { OrderQuote } from '@/hooks/use-order-quote';
import { BILLING_STATES, cleanGstin, type BillingDetailsErrors, type BillingDetailsForm } from '@/lib/billing-details';
import { CHECKOUT_METHODS, type CheckoutMethod } from '@/lib/checkout-methods';
import type { CheckoutOutcome } from '@/hooks/use-checkout-payment';
import { formatRupees } from '@/lib/plan-catalogue';
import { SUPPORT_EMAIL } from '@/lib/seo';

const card = 'border border-border bg-card';

/** The header both payment pages share: the mark and the way back. */
export function CheckoutShell({ back, children }: { back: { to: string; label: string }; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex h-16 items-center justify-between gap-4 border-b border-border bg-card px-4 sm:px-8">
        <div className="flex items-center gap-2.5">
          <BrandLogoMark size={34} />
          <span className="text-[17px] font-bold tracking-tight">SoftdigitIMS</span>
        </div>
        <Link to={back.to} className="flex min-h-11 items-center text-[13px] text-primary hover:underline">{back.label}</Link>
      </header>
      <main className="mx-auto max-w-[1144px] px-4 py-6 sm:px-8 sm:py-9">{children}</main>
    </div>
  );
}

function Line({ label, sub, value, tone }: { label: ReactNode; sub?: ReactNode; value: string; tone?: 'saving' }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${tone === 'saving' ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>
      <dt>
        {label}
        {sub ? <span className="mt-0.5 block text-xs text-muted-foreground">{sub}</span> : null}
      </dt>
      <dd className="whitespace-nowrap tabular-nums">{value}</dd>
    </div>
  );
}

function QuoteLines({ quote, planName, planSub }: { quote: OrderQuote; planName: string; planSub: ReactNode }) {
  const discount = quote.promotion === 'renewal_discount' ? 'Renewal discount' : quote.couponCode ? `Coupon ${quote.couponCode}` : 'Discount';
  const reduced = quote.discountPaise > 0 || quote.creditPaise > 0;
  return (
    <dl className="space-y-3 text-sm" aria-label="Order summary">
      <Line label={<span className="font-semibold">{planName}, 1 year</span>} sub={planSub} value={formatRupees(quote.listPaise)} />
      {quote.discountPaise > 0 ? <Line tone="saving" label={discount} value={`−${formatRupees(quote.discountPaise)}`} /> : null}
      {quote.creditPaise > 0 ? <Line tone="saving" label="Credit for unused time on your current plan" value={`−${formatRupees(quote.creditPaise)}`} /> : null}
      <div className="space-y-3 border-t border-border pt-3">
        {reduced ? <Line label="Price before GST" value={formatRupees(quote.netPaise)} /> : null}
        <Line label={`GST (${quote.gstPercent}%)`} sub={quote.gstPercent > 0 ? 'Shown on the invoice as CGST + SGST or IGST' : undefined} value={formatRupees(quote.taxPaise)} />
      </div>
      <div className="flex items-baseline justify-between gap-4 border-t-2 border-foreground pt-3.5">
        <dt className="font-bold">Total to pay</dt>
        <dd className="text-3xl font-bold tracking-tight tabular-nums">{formatRupees(quote.totalPaise)}</dd>
      </div>
      {quote.bonusMonths > 0 ? <p className="text-emerald-700 dark:text-emerald-400">{quote.bonusMonths} free month{quote.bonusMonths === 1 ? '' : 's'} added to your plan.</p> : null}
    </dl>
  );
}

function Notice({ title, children, tone }: { title: string; children: ReactNode; tone?: 'danger' }) {
  return (
    <div role="alert" className={`space-y-2 rounded-lg border p-3 text-sm ${tone === 'danger' ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-muted/40'}`}>
      <p className={`font-semibold ${tone === 'danger' ? 'text-destructive' : ''}`}>{title}</p>
      {children}
    </div>
  );
}

export type CheckoutViewProps = {
  title: string;
  /** What the buyer decides or should know before the details: when the plan starts, or the upgrade choice. */
  intro?: ReactNode;
  planName: string;
  planSub: ReactNode;
  quote: OrderQuote | null;
  loading: boolean;
  quoteError: string;
  coupon: string;
  onCoupon: (code: string) => void;
  details: BillingDetailsForm;
  /** The workspace's name: what the invoice says when no legal name is given. */
  businessName?: string;
  detailErrors: BillingDetailsErrors;
  onDetails: (next: BillingDetailsForm, changed: keyof BillingDetailsForm) => void;
  showEmail: boolean;
  /** Terms acceptance at sign-up; Pay stays off until `accepted`. */
  consent?: ReactNode;
  accepted?: boolean;
  paying: boolean;
  outcome: CheckoutOutcome | null;
  onPay: (method: CheckoutMethod) => void;
  onCheckStatus: () => void;
  checking: boolean;
};

/**
 * Our payment page: the details for the GST invoice and the way to pay on one side, what is being bought and the server's
 * price on the other. Card, UPI and bank details are entered in Razorpay's window, never here.
 */
export function CheckoutView(props: CheckoutViewProps) {
  const { quote, loading, quoteError, coupon, details, paying, outcome, accepted = true } = props;
  const [method, setMethod] = useState<CheckoutMethod>('card');
  const [couponInput, setCouponInput] = useState(coupon);
  const chosen = CHECKOUT_METHODS.find((item) => item.id === method) ?? CHECKOUT_METHODS[0];
  const unconfirmed = outcome?.kind === 'unconfirmed';
  const state = BILLING_STATES.find((item) => item.code === (details.stateCode || cleanGstin(details.gstin).slice(0, 2)))?.name;
  const disabled = !quote || Boolean(quoteError) || loading || paying || !accepted || unconfirmed;
  const payLabel = paying
    ? 'Finish paying in the Razorpay window'
    : !quote ? 'Pay' : `${outcome?.kind === 'failed' ? 'Try again: ' : ''}Pay ${formatRupees(quote.totalPaise)}`;

  return (
    <section aria-label={props.title} className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start lg:gap-x-10">
      <div className="contents lg:flex lg:flex-col lg:gap-7">
        <div className="order-1">
          <h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-[28px]">{props.title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">One year, paid once. Nothing renews or is charged automatically.</p>
          {props.intro}
        </div>

        <div className="order-3 space-y-3">
          <div>
            <h2 className="text-base font-bold">Details for your GST invoice</h2>
            <p className="mt-1 text-[13px] text-muted-foreground">Optional. Add a GSTIN to claim input tax credit.</p>
          </div>
          <BillingDetailsFields value={details} errors={props.detailErrors} onChange={props.onDetails} disabled={paying} idPrefix="checkout" showEmail={props.showEmail} />
        </div>

        <fieldset className="order-4 min-w-0" disabled={paying}>
          <legend className="mb-3 text-base font-bold">Pay with</legend>
          <div className={`divide-y divide-border overflow-hidden rounded-[10px] ${card}`}>
            {CHECKOUT_METHODS.map((item) => (
              <label key={item.id} className={`flex min-h-[58px] cursor-pointer items-center gap-3.5 px-4 py-2 ${method === item.id ? 'bg-accent' : ''}`}>
                <input type="radio" name="checkout-method" className="h-[18px] w-[18px] flex-none accent-[hsl(var(--primary))]" checked={method === item.id} onChange={() => setMethod(item.id)} />
                <span className="flex flex-col sm:flex-row sm:items-baseline sm:gap-3.5">
                  <span className="text-sm font-semibold sm:w-28">{item.name}</span>
                  <span className="text-[13px] text-muted-foreground">{item.detail}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="mt-2.5 text-[13px] text-muted-foreground">{chosen.next}</p>
        </fieldset>
      </div>

      <div className="contents lg:flex lg:flex-col">
        <aside aria-label="Your order" className={`order-2 rounded-[10px] lg:rounded-b-none lg:border-b-0 ${card}`}>
          <div className="border-b border-border px-6 py-5">
            <p className="text-xs text-muted-foreground">Tax invoice will be made out to</p>
            <p className="mt-0.5 break-words text-base font-bold">{details.legalName.trim() || props.businessName || 'Your business name'}</p>
            <p className="text-xs tabular-nums text-muted-foreground">{[details.gstin ? `GSTIN ${cleanGstin(details.gstin)}` : 'No GSTIN added', state].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="space-y-3 px-6 py-5" aria-live="polite">
            {quoteError ? <p role="alert" className="text-sm text-destructive">{quoteError}</p> : null}
            {!quoteError && !quote ? (
              <div className="space-y-3">
                <span className="sr-only">Working out your price…</span>
                <div className="h-3.5 animate-pulse rounded bg-muted" />
                <div className="h-3.5 w-2/3 animate-pulse rounded bg-muted" />
                <div className="h-3.5 w-5/6 animate-pulse rounded bg-muted" />
              </div>
            ) : null}
            {!quoteError && quote ? <QuoteLines quote={quote} planName={props.planName} planSub={props.planSub} /> : null}

            {coupon ? (
              <p className="flex flex-wrap items-center gap-2 text-sm">
                Coupon <span className="font-mono font-semibold">{coupon}</span>
                <button type="button" className="min-h-11 text-xs underline" disabled={paying} onClick={() => { props.onCoupon(''); setCouponInput(''); }}>Remove coupon</button>
              </p>
            ) : (
              <form className="flex gap-2 pt-1" onSubmit={(event) => { event.preventDefault(); props.onCoupon(couponInput.trim().toUpperCase()); }}>
                <Input aria-label="Coupon code" placeholder="Coupon code" className="uppercase" maxLength={32} value={couponInput} disabled={paying} onChange={(event) => setCouponInput(event.target.value)} />
                <Button type="submit" variant="outline" disabled={paying || !couponInput.trim()}>Apply</Button>
              </form>
            )}
          </div>
        </aside>

        <div className={`order-5 space-y-3 rounded-[10px] px-6 py-5 lg:rounded-t-none lg:border-t-0 lg:pt-0 ${card}`}>
          {props.consent}
          {outcome?.kind === 'unfinished' ? (
            <Notice title="Payment not finished">
              <p>Your details are kept. If you approved it in your UPI app, wait a few minutes and check before paying again.</p>
              <Button type="button" variant="outline" size="sm" disabled={props.checking} onClick={props.onCheckStatus}>{props.checking ? 'Checking…' : 'Check payment status'}</Button>
            </Notice>
          ) : null}
          {outcome?.kind === 'failed' ? (
            <Notice title="The payment did not go through" tone="danger">
              <p>{outcome.reason}</p>
              <p className="text-muted-foreground">You can try again or choose another method. If money left your account, do not pay again yet: write to {SUPPORT_EMAIL}.</p>
            </Notice>
          ) : null}
          {outcome?.kind === 'unconfirmed' ? (
            <Notice title="We could not confirm your payment yet" tone="danger">
              <p>Do not pay again. Razorpay accepted payment <span className="font-mono">{outcome.paymentId}</span>. Check again in a minute, or write to {SUPPORT_EMAIL} with that ID.</p>
              <Button type="button" variant="outline" size="sm" disabled={props.checking} onClick={props.onCheckStatus}>{props.checking ? 'Checking…' : 'Check payment status'}</Button>
            </Notice>
          ) : null}
          {outcome?.kind === 'error' ? <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">{outcome.message}</p> : null}

          <Button type="button" className="h-[52px] w-full text-base font-bold" variant={paying ? 'outline' : 'default'} disabled={disabled} onClick={() => props.onPay(method)}>{payLabel}</Button>
          <p className="text-xs text-muted-foreground">
            A yearly payment may be refunded pro rata within 7 days, at our discretion.{' '}
            <Link className="underline" to="/cancellation" target="_blank">Cancellation and refunds</Link> · <Link className="underline" to="/terms" target="_blank">Terms</Link>
          </p>
          <p className="border-t border-border pt-3 text-xs text-muted-foreground">Question before paying? {SUPPORT_EMAIL}<br />Mon to Sat, 10 am to 7 pm IST</p>
        </div>
      </div>
    </section>
  );
}
