import { useEffect } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { controlCenterUrl } from '@/lib/control-center';

/**
 * The old platform page. Renewals, failed payments, MRR and lifecycle emails now live on the Control Center's Revenue
 * page (with the paid MRR the rest of the Control Center uses), and notifications and health in its bell and System
 * health page. This route stays so old bookmarks land there: it redirects when the Control Center address is known.
 */
export function PlatformSubscriptionsPage() {
  const adminUrl = controlCenterUrl();
  const target = adminUrl ? `${adminUrl}/revenue` : null;

  useEffect(() => {
    if (target) window.location.replace(target);
  }, [target]);

  return (
    <AppLayout active="Platform Admin">
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold text-foreground">Platform subscriptions</h1>
        {target ? (
          <p role="status" className="text-sm text-muted-foreground">
            This page has moved to the Control Center. Opening <a className="font-medium text-primary underline" href={target}>Revenue</a>…
          </p>
        ) : (
          <p role="note" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground">
            Renewals, failed payments, MRR and lifecycle emails have moved to the SoftDigit Control Center (Revenue page). Set VITE_ADMIN_URL so this page can send you there.
          </p>
        )}
      </div>
    </AppLayout>
  );
}
