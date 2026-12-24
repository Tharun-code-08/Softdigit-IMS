import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchMeConfig } from '@/api/me-config';
import Loading from '@/components/Loading';
import { Lock } from '@/components/ui/icons';
import { useMeConfig } from '@/hooks/use-me-config';
import { moduleKeyForPath } from '@/lib/module-routes';
import { dashboardHomePath, worksOnlyForHr } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { planDisplayName, subscriptionPricingVersion, type PricingVersion, type SubscriptionSnapshot } from '@/lib/plans';

export type TrialFeature =
  | 'purchaseOrders'
  | 'reports'
  | 'rfqs'
  | 'contracts'
  | 'salesOrders'
  | 'salesQuotations'
  | 'invoices'
  | 'payments'
  | 'supplierPortal'
  | 'accounting'
  | 'pos'
  | 'accountingStandard'
  | 'accountingAdvanced'
  | 'gstReturns'
  | 'einvoicing'
  | 'enterpriseReports'
  | 'customization'
  | 'reportExport';

/** Plan feature flag -> module registry key. */
const FEATURE_MODULE: Record<TrialFeature, string> = {
  purchaseOrders: 'purchase-orders',
  reports: 'reports',
  rfqs: 'rfqs',
  contracts: 'contracts',
  salesOrders: 'sales',
  salesQuotations: 'sales-quotations',
  invoices: 'invoices',
  payments: 'payments',
  supplierPortal: 'supplier-portal',
  accounting: 'accounting',
  // The point of sale has no module of its own: its pages belong to invoicing.
  pos: 'invoices',
  // Parts of the accounting module, by plan.
  accountingStandard: 'accounting',
  accountingAdvanced: 'accounting',
  gstReturns: 'compliance',
  einvoicing: 'compliance',
  enterpriseReports: 'reports',
  customization: 'settings',
  reportExport: 'reports',
};

/** Features only Plus includes; the rest of the gated features start at Pro. */
const PLUS_FEATURES: ReadonlySet<TrialFeature> = new Set(['einvoicing', 'enterpriseReports', 'customization']);

type Props = {
  subscription?: SubscriptionSnapshot | null;
  /** Plan feature to check, as before; also identifies the module. */
  feature?: TrialFeature;
  /** Module registry key, for modules without a plan feature. Given with a feature, it replaces the feature's own module. */
  module?: string | null;
  /** Further modules the page needs switched on (a TDS page belongs to Compliance and needs Accounting too). */
  alsoNeeds?: readonly string[];
  children: React.ReactNode;
};

/**
 * Whether the plan includes the feature. The API decides: its subscription snapshot carries one
 * flag per feature (false once a trial has ended). On a trial a missing flag means no; on a paid
 * plan it means yes, so a feature an older API does not report stays open there.
 */
export function planAllows(sub: SubscriptionSnapshot | null | undefined, feature: TrialFeature | undefined) {
  if (!feature || !sub) return true;
  const flag = (sub.features as Record<string, boolean | undefined> | undefined)?.[feature];
  if (sub.plan !== 'TRIAL') return flag ?? true;
  return Boolean(flag);
}

/**
 * Gates a module page. A plan that does not include the feature or module gets an upgrade
 * prompt naming the plan that does. A module the organisation's published config switched
 * off shows a "not enabled" message with no upgrade prompt, since paying would not help.
 * A page that needs several modules is refused by the first of them that is blocked.
 * Missing permissions are left to the existing route and API checks.
 */
export function FeatureGate({ subscription, feature, module, alsoNeeds, children }: Props) {
  const meConfig = useMeConfig();
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  const needed = [module ?? (feature ? FEATURE_MODULE[feature] : null), ...(alsoNeeds ?? [])].filter((k): k is string => Boolean(k));
  // The first module the page needs that the company's config or its plan blocks.
  const key = needed.find((k) => meConfig?.modules[k]?.blockedBy === 'config' || meConfig?.modules[k]?.blockedBy === 'plan') ?? null;
  const entry = key ? meConfig?.modules[key] : undefined;
  const disabled = entry?.blockedBy === 'config';
  const planBlocked = entry?.blockedBy === 'plan';
  const confirmed = useConfirmedConfig(disabled || planBlocked);
  if (!planAllows(subscription, feature)) {
    const required = feature && PLUS_FEATURES.has(feature) ? 'PLUS' : planBlocked ? entry?.requiredPlan : feature && subscription?.plan === 'TRIAL' ? undefined : 'PRO';
    return <UpgradeRequired trialEnded={Boolean(subscription?.isTrialExpired)} requiredPlan={required} version={subscriptionPricingVersion(subscription)} />;
  }

  if (key && (disabled || planBlocked)) {
    // The stored config may predate a publish that switched the module on, or an upgrade: check once before refusing.
    if (!confirmed) return <Loading />;
    if (hrAlone) return key === 'employees' ? <HrNotOpen /> : <ModuleDisabled moduleKey={key} label={meConfig!.modules[key].label} />;
    if (planBlocked) return <UpgradeRequired requiredPlan={entry?.requiredPlan} version={subscriptionPricingVersion(subscription)} />;
    return <ModuleDisabled moduleKey={key} label={meConfig!.modules[key].label} />;
  }
  return <>{children}</>;
}

/** Users whose /me/config this page load has already checked with the API (a reload starts again). */
const confirmedUsers = new Set<string>();

/** Forget which users were checked (tests). */
export function resetConfirmedConfig() {
  confirmedUsers.clear();
}

/**
 * The stored /me/config is persisted across reloads and is refreshed by the app layout, which a gated page that
 * refuses never mounts. So before showing "not enabled", check it once per page load (revalidated by ETag, so an
 * unchanged config costs a 304) and store the answer. True once checked; a failed check keeps the stored answer.
 */
function useConfirmedConfig(needed: boolean): boolean {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const [, setTick] = useState(0);
  const confirmed = !userId || confirmedUsers.has(userId);
  useEffect(() => {
    if (!needed || !userId || confirmedUsers.has(userId)) return;
    let live = true;
    void fetchMeConfig(userId, useAuthStore.getState().meConfig)
      .then((fresh) => {
        if (useAuthStore.getState().user?.id === userId) useAuthStore.getState().setMeConfig(fresh);
      })
      .catch(() => undefined)
      .finally(() => {
        confirmedUsers.add(userId);
        if (live) setTick((t) => t + 1);
      });
    return () => {
      live = false;
    };
  }, [needed, userId]);
  return confirmed;
}

function GateCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="max-w-lg rounded-2xl border border-border bg-card p-6 text-center shadow-xs">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-primary">
          <Lock className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** The subscribe prompt: for a trial that has ended, or for a feature the current plan does not include. `version` names the plans (today's Pro and Plus, or the 2027 Starter and Growth). */
export function UpgradeRequired({ trialEnded = false, requiredPlan, version = 'legacy' }: { trialEnded?: boolean; requiredPlan?: 'PRO' | 'PLUS'; version?: PricingVersion }) {
  const body = trialEnded
    ? 'Subscribe to keep using this feature, with all your existing data.'
    : requiredPlan === 'PLUS'
      ? `This feature is part of the ${planDisplayName('PLUS', version)} plan. Upgrade to unlock it and keep all your existing data.`
      : requiredPlan === 'PRO'
        ? `This feature starts at the ${planDisplayName('PRO', version)} plan. Subscribe to unlock it and keep all your existing data.`
        : 'This feature is not part of the trial. Subscribe to unlock it and keep all your existing data.';
  return (
    <GateCard title={trialEnded ? 'Your trial has ended' : 'Upgrade to access this feature'}>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
      <Link
        to="/upgrade"
        className="mt-4 inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
      >
        Go to Upgrade
      </Link>
    </GateCard>
  );
}

/** For somebody who works only for HR: the plan and the settings of the company are not theirs to change. */
function HrNotOpen() {
  return (
    <GateCard title="HR is not open at the moment">
      <p className="mt-2 text-sm text-muted-foreground">Ask the Owner of the company to open it again.</p>
      <Link
        to="/settings"
        className="mt-4 inline-flex items-center justify-center rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
      >
        Open your account
      </Link>
    </GateCard>
  );
}

function ModuleDisabled({ moduleKey, label }: { moduleKey: string; label: string }) {
  const role = useAuthStore((s) => s.user?.role);
  const home = dashboardHomePath(role);
  // A role whose home page is this very module would loop; send it to the tools hub.
  const target = moduleKeyForPath(home) === moduleKey ? '/tools' : home;
  return (
    <GateCard title="This module is not enabled for your organisation">
      <p className="mt-2 text-sm text-muted-foreground">
        {label} has been switched off in your organisation's configuration. Contact your administrator if you need it.
      </p>
      <Link
        to={target}
        className="mt-4 inline-flex items-center justify-center rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
      >
        Go to your home page
      </Link>
    </GateCard>
  );
}
