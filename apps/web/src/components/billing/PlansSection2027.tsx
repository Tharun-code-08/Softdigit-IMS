import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, X } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { Reveal } from '@/components/motion';
import { BillingOverview2027 } from '@/components/billing/BillingOverview2027';
import { EnterpriseCard } from '@/components/billing/EnterpriseCard';
import { PlanChangePanel, type PaidPayload } from '@/components/billing/PlanChangePanel';
import { trackEvent } from '@/lib/analytics';
import { resolveAuthHref } from '@/lib/marketing-links';
import {
  formatRupees,
  supportLines,
  upgradeHighlights,
  yearlyLine,
  type Catalogue,
  type CataloguePlan,
} from '@/lib/plan-catalogue';
import { planChangeKind, hasRunningPaidPeriod } from '@/lib/plan-change';
import type { SubscriptionSnapshot } from '@/lib/plans';

const ACCENT: Record<CataloguePlan['id'], string> = {
  TRIAL: 'border-slate-200 shadow-[0_10px_26px_rgba(15,23,42,0.06)] dark:border-border',
  PRO: 'border-emerald-200 shadow-[0_12px_30px_rgba(16,185,129,0.12)] dark:border-emerald-500/30',
  PLUS: 'border-violet-200 shadow-[0_12px_30px_rgba(139,92,246,0.12)] dark:border-violet-500/30',
};
const BADGE: Record<CataloguePlan['id'], string> = {
  TRIAL: 'bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-400',
  PRO: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400',
  PLUS: 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-400',
};

type Props = {
  variant: 'landing' | 'upgrade';
  catalogue: Catalogue;
  /** The signed-in workspace; its plan decides the buttons. */
  subscription?: SubscriptionSnapshot | null;
  onPaidUpgrade?: (payload: PaidPayload) => void | Promise<void>;
};

/**
 * The plans under the 2027 pricing: Trial, Starter and Growth as the catalogue says (names, prices, limits, what is
 * included and the support promises), billed yearly only, with the Enterprise card. On the signed-in page it also shows
 * what is in use and lets the owner renew, upgrade or move down through the server's quote.
 */
export function PlansSection2027({ variant, catalogue, subscription, onPaidUpgrade }: Props) {
  const nav = useNavigate();
  const [selected, setSelected] = useState<'PRO' | 'PLUS' | null>(null);
  const signedIn = Boolean(onPaidUpgrade && subscription);
  const isUpgrade = variant === 'upgrade';
  const running = subscription ? hasRunningPaidPeriod(subscription) : false;

  function choose(plan: CataloguePlan) {
    if (!signedIn) {
      // Public flow: send people to sign-up with the plan context (every plan starts with Google on /signup).
      trackEvent('pricing_plan_click', { location: 'pricing', plan: plan.id.toLowerCase(), billing: plan.id === 'TRIAL' ? undefined : 'yearly' });
      const params = new URLSearchParams({ plan: plan.id.toLowerCase() });
      if (plan.id !== 'TRIAL') params.set('billing', 'yearly');
      const target = resolveAuthHref(`/signup?${params.toString()}`);
      if (target.startsWith('/')) nav(target);
      else window.location.href = target;
      return;
    }
    if (plan.id !== 'TRIAL') setSelected(plan.id);
  }

  function buttonFor(plan: CataloguePlan): { label: string; disabled: boolean } {
    if (!signedIn || !subscription) return { label: plan.id === 'TRIAL' ? 'Try now for Free' : `Get ${plan.name}`, disabled: false };
    if (plan.id === 'TRIAL') return { label: subscription.plan === 'TRIAL' ? 'Current plan' : 'Free trial', disabled: true };
    const kind = planChangeKind(subscription, plan.id);
    if (subscription.plan === plan.id && running) return { label: 'Current plan', disabled: true };
    if (kind === 'upgrade') return { label: `Upgrade to ${plan.name}`, disabled: false };
    if (kind === 'downgrade') return { label: `Move to ${plan.name} at renewal`, disabled: false };
    return { label: `Get ${plan.name}`, disabled: false };
  }

  const highlights = upgradeHighlights(catalogue);
  const onTrial = !subscription || subscription.plan === 'TRIAL';

  return (
    <section id="pricing" className="border-y border-slate-200 bg-linear-to-b from-slate-50 via-white to-slate-50 dark:border-border dark:from-background dark:via-card dark:to-background">
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-14 sm:px-6 sm:py-16">
        {isUpgrade && signedIn && subscription ? (
          <BillingOverview2027 subscription={subscription} onRenew={() => subscription.plan !== 'TRIAL' && setSelected(subscription.plan)} />
        ) : null}

        {selected && subscription && onPaidUpgrade ? (
          <PlanChangePanel key={selected} plan={selected} subscription={subscription} catalogue={catalogue} onClose={() => setSelected(null)} onPaid={onPaidUpgrade} />
        ) : null}

        <Reveal className="text-center">
          <h2 className="text-3xl font-semibold text-slate-900 sm:text-4xl dark:text-foreground">Plans &amp; Pricing</h2>
          <p className="mx-auto mt-3 max-w-2xl text-slate-600 dark:text-slate-400">
            Yearly plans for businesses of every size. GST is added at checkout.
          </p>
        </Reveal>

        <div className="grid gap-6 lg:grid-cols-3">
          {catalogue.plans.map((plan, index) => {
            const button = buttonFor(plan);
            const yearly = yearlyLine(plan);
            const support = supportLines(plan.support);
            return (
              <Reveal key={plan.id} delay={80 + index * 70}>
                <article
                  aria-label={plan.name}
                  className={cn('flex h-full flex-col rounded-2xl border bg-white p-6 text-slate-900 shadow-xs dark:bg-card dark:text-foreground', ACCENT[plan.id], subscription?.plan === plan.id && running && 'ring-2 ring-ring/30')}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xl font-semibold">{plan.name}</h3>
                    {plan.badge ? <span className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', BADGE[plan.id])}>{plan.badge}</span> : null}
                  </div>

                  <div className="mt-5">
                    {plan.id === 'TRIAL' ? (
                      <p className="text-4xl font-bold">₹0 <span className="text-lg font-medium text-slate-500 dark:text-slate-400">free for {catalogue.trialDays} days</span></p>
                    ) : (
                      <>
                        <p className="text-4xl font-bold">
                          {formatRupees((plan.perMonthRupees ?? 0) * 100)}{' '}
                          <span className="ml-2 text-base font-medium text-slate-600 dark:text-slate-400">a month, billed annually</span>
                        </p>
                        <p className="mt-1 text-sm font-medium text-slate-700 dark:text-slate-300">{yearly}</p>
                      </>
                    )}
                  </div>

                  <ul className="mt-6 space-y-3">
                    {plan.included.map((line) => (
                      <li key={line} className="flex items-start gap-2 text-sm text-slate-900 dark:text-foreground">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <span>{line}</span>
                      </li>
                    ))}
                    {plan.notIncluded.map((line) => (
                      <li key={line} className="flex items-start gap-2 text-sm text-slate-500 dark:text-slate-400">
                        <X className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>

                  {support.length > 0 ? (
                    <div className="mt-5 border-t border-slate-200 pt-4 dark:border-border">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Support</h4>
                      <ul className="mt-2 space-y-2">
                        {support.map((line) => (
                          <li key={line} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
                            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <div className="flex-1" />
                  <button
                    type="button"
                    disabled={button.disabled}
                    onClick={() => choose(plan)}
                    className={cn(
                      'motion-marketing-cta mt-8 w-full rounded-xl px-4 py-3 text-sm font-semibold disabled:cursor-not-allowed',
                      button.disabled
                        ? 'border border-border bg-muted text-muted-foreground'
                        : plan.id === 'PRO'
                          ? 'border border-primary bg-primary text-primary-foreground hover:bg-primary/90'
                          : 'border border-slate-200 bg-white text-slate-900 hover:bg-slate-50 dark:border-border dark:bg-card dark:text-foreground dark:hover:bg-muted',
                    )}
                  >
                    {button.label}
                  </button>
                </article>
              </Reveal>
            );
          })}
        </div>

        <Reveal delay={220}>
          <EnterpriseCard source={isUpgrade ? 'pricing_page' : 'enterprise_card'} />
        </Reveal>

        {onTrial ? (
          <Reveal delay={100} className="pt-8">
            <h3 className="text-center text-2xl font-semibold text-slate-900 dark:text-foreground">Why move on from the trial?</h3>
            <p className="mt-2 text-center text-slate-600 dark:text-slate-400">What the paid plans add to the free trial</p>
            <div className="mt-8 grid gap-4 md:grid-cols-2">
              {highlights.map((item) => (
                <div key={item.title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-border dark:bg-card">
                  <h4 className="font-semibold text-slate-900 dark:text-foreground">{item.title}</h4>
                  <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">{item.body}</p>
                </div>
              ))}
            </div>
          </Reveal>
        ) : null}
      </div>
    </section>
  );
}
