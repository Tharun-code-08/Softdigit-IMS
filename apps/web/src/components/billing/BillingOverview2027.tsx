import { CalendarClock } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useOrderQuote } from '@/hooks/use-order-quote';
import { usePlanUsage } from '@/hooks/use-plan-usage';
import { formatRupees } from '@/lib/plan-catalogue';
import { formatRegionalDate } from '@/lib/format-money';
import { hasRunningPaidPeriod } from '@/lib/plan-change';
import { cn } from '@/lib/cn';
import type { SubscriptionSnapshot } from '@/lib/plans';

function UsageRow({ label, used, limit }: { label: string; used: number | null; limit: number | null | undefined }) {
  if (used == null) return null;
  const over = limit != null && used > limit;
  return (
    <li className="space-y-1" data-testid={`usage-${label.toLowerCase()}`}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className={cn('tabular-nums', over && 'font-semibold text-destructive')}>
          {used.toLocaleString('en-IN')}{limit != null ? ` of ${limit.toLocaleString('en-IN')}` : ''}
        </span>
      </div>
      {limit != null ? (
        <progress aria-label={`${label} in use`} className="h-1.5 w-full accent-primary" max={Math.max(1, limit)} value={Math.min(used, Math.max(1, limit))} />
      ) : null}
      {over ? <p className="text-xs text-destructive">Over the limit of your plan. What you have stays; you cannot add more until you are within it or on a larger plan.</p> : null}
    </li>
  );
}

/** "Half price on your first yearly payment: ₹15,000 + GST", the figure from the server's quote. */
function RenewalDiscountBanner({ percent, subscription }: { percent: number; subscription: SubscriptionSnapshot }) {
  const plan = subscription.plan === 'PLUS' ? 'plus' : 'pro';
  const { quote } = useOrderQuote({ plan, billing: 'yearly' });
  const offer = percent === 50 ? 'Half price' : `${percent}% off`;
  return (
    <div role="status" className="rounded-xl border border-emerald-300/60 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
      <p className="font-medium">
        {offer} on your first yearly payment{quote && quote.promotion === 'renewal_discount' ? `: ${formatRupees(quote.netPaise)} + GST` : ' on the new plans'}
      </p>
      <p className="mt-0.5 text-xs">For workspaces that paid the earlier prices. It cannot be combined with a coupon.</p>
    </div>
  );
}

/**
 * The 2027 billing page above the plans: the limits in use against the plan, when it ends, Renew, and the renewal
 * discount while it is waiting.
 */
export function BillingOverview2027({ subscription, onRenew }: { subscription: SubscriptionSnapshot; onRenew: () => void }) {
  const usage = usePlanUsage();
  const percent = subscription.pricing?.renewalDiscountPercent ?? null;
  const paid = subscription.plan !== 'TRIAL';
  const ends = subscription.subscriptionEndsAt ? new Date(subscription.subscriptionEndsAt) : null;
  const noEnd = ends != null && ends.getFullYear() >= 2099;
  const running = hasRunningPaidPeriod(subscription);
  return (
    <div className="space-y-4">
      {percent ? <RenewalDiscountBanner percent={percent} subscription={subscription} /> : null}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">In use on your plan</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="grid gap-4 sm:grid-cols-3">
            <UsageRow label="Users" used={usage.users} limit={subscription.limits.maxUsers} />
            <UsageRow label="Shops" used={usage.shops} limit={subscription.limits.maxWarehouses} />
            <UsageRow label="Integrations" used={usage.integrations} limit={subscription.limits.maxIntegrations} />
          </ul>
          {paid ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm">
              <p className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-muted-foreground" />
                {noEnd ? 'Your plan has no end date.' : ends ? `${running ? 'Your plan ends on' : 'Your plan ended on'} ${formatRegionalDate(ends)}.` : 'Your plan has no end date recorded.'}
              </p>
              <Button type="button" onClick={onRenew}>Renew</Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
