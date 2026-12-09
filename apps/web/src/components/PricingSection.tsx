import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, X } from '@/components/ui/icons';
import { toast } from 'sonner';
import { cn } from '@/lib/cn';
import { Reveal } from '@/components/motion';
import {
  ENTERPRISE_PLAN,
  PLAN_CATALOG,
  UPGRADE_HIGHLIGHTS,
  planPrice,
  yearlySavingsLabel,
  subscriptionPlanTier,
  type BillingInterval,
  type PlanId,
} from '@/lib/plans';
import { useRazorpayCheckout } from '@/hooks/use-razorpay-checkout';
import { useCouponQuotes } from '@/hooks/use-coupon-quotes';
import { CouponBox, formatPaise } from '@/components/billing/CouponBox';
import { trackEvent } from '@/lib/analytics';
import { resolveAuthHref } from '@/lib/marketing-links';
import { useLandingSession } from '@/hooks/use-landing-session';
import { TalkToUsButton } from '@/components/talk-to-us/TalkToUsButton';

type PricingSectionProps = {
  variant?: 'landing' | 'upgrade';
  currentPlan?: PlanId | 'TRIAL' | 'PRO' | 'PLUS';
  onPaidUpgrade?: (payload: {
    orderId: string;
    paymentId: string;
    signature: string;
    plan: Exclude<PlanId, 'trial'>;
    billing: BillingInterval;
  }) => void | Promise<void>;
};

function normalizePlan(plan?: PricingSectionProps['currentPlan']): PlanId | undefined {
  if (!plan) return undefined;
  if (plan === 'TRIAL') return 'trial';
  if (plan === 'PRO') return 'pro';
  if (plan === 'PLUS') return 'plus';
  return plan;
}

/** Not a plan to buy: the team quotes it, so its button opens the Talk to us form (never blocked by checkout state). */
function EnterpriseCard({ source }: { source: 'enterprise_card' | 'pricing_page' }) {
  return (
    <section aria-labelledby="enterprise-plan" className="flex flex-col gap-6 rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-[0_10px_26px_rgba(15,23,42,0.06)] md:flex-row md:items-center md:justify-between dark:border-border dark:bg-card dark:text-foreground">
      <div>
        <div className="flex items-center gap-2">
          <h3 id="enterprise-plan" className="text-xl font-semibold text-slate-900 dark:text-foreground">{ENTERPRISE_PLAN.name}</h3>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:bg-muted dark:text-slate-300">{ENTERPRISE_PLAN.badge}</span>
        </div>
        <p className="mt-3 text-2xl font-bold text-slate-900 dark:text-foreground">{ENTERPRISE_PLAN.price}</p>
        <ul className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-2">
          {ENTERPRISE_PLAN.features.map((feature) => (
            <li key={feature} className="flex items-start gap-2 text-sm text-slate-900 dark:text-foreground">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      </div>
      <TalkToUsButton
        source={source}
        unstyled
        className="motion-marketing-cta shrink-0 rounded-xl border border-slate-200 bg-white px-6 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 dark:border-border dark:bg-card dark:text-foreground dark:hover:bg-muted"
      >
        {ENTERPRISE_PLAN.cta}
      </TalkToUsButton>
    </section>
  );
}

export function PricingSection({ variant = 'landing', currentPlan, onPaidUpgrade }: PricingSectionProps) {
  const nav = useNavigate();
  const [billing, setBilling] = useState<BillingInterval>('monthly');
  const { checkout, loading } = useRazorpayCheckout();
  const active = normalizePlan(currentPlan);
  const activeTier = active ? subscriptionPlanTier(active) : null;
  const isUpgrade = variant === 'upgrade';
  const session = useLandingSession();
  const lightSurface = variant === 'landing' || isUpgrade;
  // Coupons apply to the signed-in upgrade only; the public pricing sends people to sign-up.
  const coupon = useCouponQuotes('/billing/coupon-quote', billing);
  const couponsOn = Boolean(onPaidUpgrade);

  async function handlePlanClick(plan: PlanId) {
    // Public (unauthenticated) flow: send users to signup with plan context.
    if (!onPaidUpgrade) {
      trackEvent('pricing_plan_click', {
        location: 'pricing',
        plan,
        billing: plan === 'trial' ? undefined : billing,
      });
      const params = new URLSearchParams({ plan });
      if (plan !== 'trial') params.set('billing', billing);
      // Every plan starts with Google on /signup; the plan step then shows this choice first.
      // On the marketing apex, /signup lives on the app subdomain (full nav);
      // elsewhere it's a same-origin SPA route.
      const target = resolveAuthHref(`/signup?${params.toString()}`);
      if (target.startsWith('/')) nav(target);
      else window.location.href = target;
      return;
    }

    // In-app upgrade: Razorpay checkout modal.
    if (plan === 'trial') return;

    try {
      // The order is bound to this organisation, so the plan is applied even if
      // the tab closes after paying.
      const couponCode = coupon.codeFor(plan);
      await checkout({
        plan,
        billing,
        orderEndpoint: '/billing/upgrade-order',
        orderBody: { plan, billing, ...(couponCode ? { couponCode } : {}) },
        onSuccess: async (response) => {
          await onPaidUpgrade({
            orderId: response.razorpay_order_id,
            paymentId: response.razorpay_payment_id,
            signature: response.razorpay_signature,
            plan,
            billing,
          });
          toast.success('Payment verified. Your plan is active.');
        },
        onDismiss: () => toast.message('Payment cancelled'),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Payment could not be completed';
      if (msg !== 'Payment cancelled') toast.error(msg);
    }
  }

  return (
    <section
      id="pricing"
      className={lightSurface ? 'border-y border-slate-200 bg-linear-to-b from-slate-50 via-white to-slate-50 dark:border-border dark:from-background dark:via-card dark:to-background' : 'bg-white dark:bg-card'}
    >
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
        <Reveal className="text-center">
          <h2
            className={
              lightSurface ? 'text-3xl font-semibold text-slate-900 sm:text-4xl dark:text-foreground' : 'text-3xl font-semibold text-slate-900 sm:text-4xl dark:text-foreground'
            }
          >
            Plans &amp; Pricing
          </h2>
          <p className={`mx-auto mt-3 max-w-2xl ${lightSurface ? 'text-slate-600 dark:text-slate-400' : 'text-slate-600 dark:text-slate-400'}`}>
            Flexible plans for warehouses of every size. No lock-in, cancel anytime.
          </p>
          <div
            role="group"
            aria-label="Billing period"
            className={
              lightSurface
                ? 'mt-8 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 p-1 shadow-xs dark:border-border dark:bg-muted/40'
                : 'mt-8 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 p-1 shadow-xs dark:border-border dark:bg-muted/40'
            }
          >
            <button
              type="button"
              aria-pressed={billing === 'monthly'}
              onClick={() => setBilling('monthly')}
              className={cn(
                'rounded-full px-4 py-2 text-sm font-medium transition',
                billing === 'monthly'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-card dark:text-foreground'
                  : lightSurface
                    ? 'text-slate-600 hover:text-slate-900 hover:bg-white dark:text-slate-400 dark:hover:bg-card dark:hover:text-foreground'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white dark:text-slate-400 dark:hover:bg-card dark:hover:text-foreground',
              )}
            >
              Monthly
            </button>
            <button
              type="button"
              aria-pressed={billing === 'yearly'}
              onClick={() => setBilling('yearly')}
              className={cn(
                'rounded-full px-4 py-2 text-sm font-medium transition',
                billing === 'yearly'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-card dark:text-foreground'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white dark:text-slate-400 dark:hover:bg-card dark:hover:text-foreground',
              )}
            >
              Yearly
              <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                {yearlySavingsLabel()}
              </span>
            </button>
          </div>
          {couponsOn ? (
            <div className="mt-4 flex justify-center">
              <CouponBox coupon={coupon} disabled={loading} className="text-left" />
            </div>
          ) : null}
        </Reveal>

        <div className="mt-10 grid gap-6 lg:grid-cols-3">
          {(['trial', 'pro', 'plus'] as PlanId[]).map((planId, index) => {
            const plan = PLAN_CATALOG[planId];
            const price =
              planId === 'trial'
                ? 0
                : planPrice(planId as Exclude<PlanId, 'trial'>, billing);
            const isCurrent = active === planId;
            const isDowngrade =
              activeTier != null && subscriptionPlanTier(planId) < activeTier;
            const cardBase = lightSurface
              ? 'flex flex-col rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xs dark:border-border dark:bg-card dark:text-foreground'
              : 'flex flex-col rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xs dark:border-border dark:bg-card dark:text-foreground';
            const borderClass =
              planId === 'pro'
                ? 'border-emerald-200 shadow-[0_12px_30px_rgba(16,185,129,0.12)] dark:border-emerald-500/30'
                : planId === 'plus'
                  ? 'border-violet-200 shadow-[0_12px_30px_rgba(139,92,246,0.12)] dark:border-violet-500/30'
                  : 'border-slate-200 shadow-[0_10px_26px_rgba(15,23,42,0.06)] dark:border-border';

            return (
              <Reveal key={planId} delay={80 + index * 70}>
              <div
                className={cn(
                  cardBase,
                  borderClass,
                  isCurrent && 'ring-2 ring-ring/30',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xl font-semibold text-slate-900 dark:text-foreground">
                    {plan.name}
                  </h3>
                  <span
                    className={cn(
                      'rounded-full px-2.5 py-1 text-xs font-semibold',
                      planId === 'pro' && 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400',
                      planId === 'plus' && 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-400',
                      planId === 'trial' && 'bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-400',
                    )}
                  >
                    {plan.badge}
                  </span>
                </div>

                <div className="mt-5">
                  {planId === 'trial' ? (
                    <p className="text-4xl font-bold text-slate-900 dark:text-foreground">
                      ₹0 <span className="text-lg font-medium text-slate-500 dark:text-slate-400">free</span>
                    </p>
                  ) : (
                    <p className="text-4xl font-bold text-slate-900 dark:text-foreground">
                      ₹{price}
                      {plan.originalMonthly && billing === 'monthly' ? (
                        <span className="ml-2 text-lg font-medium text-slate-500 line-through dark:text-slate-400">
                          ₹{plan.originalMonthly}
                        </span>
                      ) : null}
                    </p>
                  )}
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    {planId === 'trial'
                      ? 'No credit card required'
                      : billing === 'yearly'
                        ? '/month · billed yearly'
                        : '/month · billed monthly'}
                  </p>
                  {couponsOn && planId !== 'trial' && coupon.quotes[planId as 'pro' | 'plus'] ? (
                    <p className="mt-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                      {formatPaise(coupon.quotes[planId as 'pro' | 'plus']!.amountPaise)} today with {coupon.applied}{' '}
                      <span className="font-normal text-slate-500 line-through dark:text-slate-400">
                        {formatPaise(coupon.quotes[planId as 'pro' | 'plus']!.baseAmountPaise)}
                      </span>
                    </p>
                  ) : null}
                </div>

                <ul className="mt-6 flex-1 space-y-3">
                  {plan.features.map((feature) => (
                    <li
                      key={feature.label}
                      className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300"
                    >
                      {feature.included ? (
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <X className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      <span className={feature.included ? 'text-slate-900 dark:text-foreground' : 'text-slate-500 dark:text-slate-400'}>
                        {feature.label}
                      </span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  disabled={loading || isCurrent || isDowngrade}
                  onClick={() => void handlePlanClick(planId)}
                  className={cn(
                    'motion-marketing-cta mt-8 w-full rounded-xl px-4 py-3 text-sm font-semibold disabled:cursor-not-allowed',
                    isCurrent || isDowngrade
                      ? 'border border-border bg-muted text-muted-foreground'
                      : planId === 'pro'
                        ? 'border border-primary bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60'
                        : 'border border-slate-200 bg-white text-slate-900 hover:bg-slate-50 disabled:opacity-60 dark:border-border dark:bg-card dark:text-foreground dark:hover:bg-muted',
                  )}
                >
                  {isCurrent
                    ? 'Current plan'
                    : isDowngrade
                      ? 'Downgrade blocked'
                      : plan.cta}
                </button>
                {isDowngrade ? (
                  <p className="mt-2 text-center text-xs text-muted-foreground">
                    To move to a lower plan, contact support.
                  </p>
                ) : null}
              </div>
              </Reveal>
            );
          })}
        </div>

        <Reveal delay={220} className="mt-6">
          <EnterpriseCard source={isUpgrade ? 'pricing_page' : 'enterprise_card'} />
        </Reveal>

        {active && active !== 'trial' ? null : <Reveal delay={100} className="mt-14">
          <h3 className="text-center text-2xl font-semibold text-slate-900 dark:text-foreground">
            Why upgrade from Trial?
          </h3>
          <p className="mt-2 text-center text-slate-600 dark:text-slate-400">
            Key advantages of paid plans over the free trial
          </p>
          <div className="mt-8 grid gap-4 md:grid-cols-2">
            {UPGRADE_HIGHLIGHTS.map((item) => (
              <div
                key={item.title}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-border dark:bg-card"
              >
                <h4 className="font-semibold text-slate-900 dark:text-foreground">{item.title}</h4>
                <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                  {item.body}
                </p>
              </div>
            ))}
          </div>
        </Reveal>}

        {variant === 'landing' && !session.signedIn ? (
          <p className="mt-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Already have an account?{' '}
            {(() => {
              const signInHref = resolveAuthHref('/login');
              return signInHref.startsWith('/') ? (
                <Link to={signInHref} className="font-medium text-primary hover:underline">
                  Sign in
                </Link>
              ) : (
                <a href={signInHref} className="font-medium text-primary hover:underline">
                  Sign in
                </a>
              );
            })()}
          </p>
        ) : null}
      </div>
    </section>
  );
}
