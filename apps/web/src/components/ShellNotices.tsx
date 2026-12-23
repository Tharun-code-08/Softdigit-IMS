import { useEffect, useState } from 'react';
import { api } from '@/api/client';
import { AccountSecurityBanner } from '@/components/AccountSecurityBanner';
import { planAllows } from '@/components/FeatureGate';
import { ServiceNoticeBanner } from '@/components/ServiceNoticeBanner';
import { TrialUpgradeBanner } from '@/components/TrialUpgradeBanner';
import { useSubscription } from '@/hooks/use-subscription';
import { setExportAllowed } from '@/lib/export-gate';
import { formatRegionalDateTime } from '@/lib/format-money';
import { subscriptionPricingVersion } from '@/lib/plans';
import { activeSupportSession, endSupportSession } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';

/** What every page frame must say above the page: support access, service, plan and security notices. */
export function ShellNotices() {
  const signedIn = useAuthStore((s) => Boolean(s.user));
  const [supportSession, setSupportSession] = useState(activeSupportSession());
  const { data: subscription } = useSubscription(signedIn);
  // Downloads follow the plan: report_export is on Pro and Plus, not the trial.
  useEffect(() => {
    setExportAllowed(planAllows(subscription, 'reportExport'), subscriptionPricingVersion(subscription));
  }, [subscription]);
  useEffect(() => {
    const update = () => setSupportSession(activeSupportSession());
    window.addEventListener('support-session-changed', update);
    return () => window.removeEventListener('support-session-changed', update);
  }, []);

  return (
    <>
      {supportSession && <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-amber-400/70 bg-amber-950/30 px-3 py-2 text-sm text-amber-950 dark:text-amber-100"><span><strong>Limited support access is active.</strong> {supportSession.tenantName && `Tenant: ${supportSession.tenantName}. `}{supportSession.operatorName && `Operator: ${supportSession.operatorName}. `}{supportSession.purpose && `Purpose: ${supportSession.purpose}. `}{supportSession.permissions?.length ? `Scope: ${supportSession.permissions.join(', ')}. ` : ''}{supportSession.expiresAt && `Expires: ${formatRegionalDateTime(supportSession.expiresAt)}. `}Every request is tenant-scoped and audited.</span><button type="button" className="font-medium underline" onClick={() => { void endSupportSession((url) => api.post(url)).finally(() => setSupportSession(null)); }}>End support session</button></div>}
      {/* Notices are for the screen: a printed page is the document only. */}
      <div className="contents print:hidden">
        <ServiceNoticeBanner />
        <TrialUpgradeBanner subscription={subscription} />
        <AccountSecurityBanner />
      </div>
    </>
  );
}
