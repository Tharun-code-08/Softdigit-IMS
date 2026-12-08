import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { type GstinLookupResult, type GstinStatus, useGstinLookup } from '@/hooks/accounting/use-gst-portal';
import { useModuleUsable } from '@/hooks/use-module-config';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { GST_STATES } from '@/lib/gst-states';

/** A GSTIN's shape (the server checks the check character). */
const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const STATUS: Record<GstinStatus, { label: string; className: string }> = {
  ACTIVE: { label: 'Active', className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300' },
  CANCELLED: { label: 'Cancelled', className: 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300' },
  SUSPENDED: { label: 'Suspended', className: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' },
  INACTIVE: { label: 'Inactive', className: 'bg-muted text-muted-foreground' },
};

/** The state's name for a GST state code. */
export const gstStateNameOf = (code: string | null | undefined) => GST_STATES.find((s) => s.code === code)?.name ?? null;

/**
 * Checks a GSTIN on the GST portal, through the company's credentials (accounting roadmap 4.5c): who it belongs to,
 * whether it is still active, its registration and principal place, with an offer to fill the form from it. Shown
 * only to people who can use Compliance (GST & TDS), whose switch the portal routes follow.
 */
export function GstinCheck({ gstin, onUse }: { gstin: string; onUse?: (details: GstinLookupResult) => void }) {
  const usable = useModuleUsable();
  const lookup = useGstinLookup();
  const [result, setResult] = useState<GstinLookupResult | null>(null);
  const value = gstin.trim().toUpperCase();
  if (!usable('compliance')) return null;

  const check = (refresh = false) =>
    lookup.mutate({ gstin: value, refresh }, { onSuccess: setResult, onError: (e) => toast.error(getApiErrorMessage(e, 'Could not check the GSTIN on the GST portal')) });
  const shown = result && result.gstin === value ? result : null;
  const status = shown ? STATUS[shown.status] ?? STATUS.INACTIVE : null;

  return (
    <div className="space-y-2" data-testid="gstin-check">
      <Button type="button" size="sm" variant="outline" onClick={() => check()} disabled={!GSTIN_SHAPE.test(value) || lookup.isPending}>
        {lookup.isPending ? 'Checking…' : 'Check on the GST portal'}
      </Button>
      {shown && status ? (
        <div className="space-y-1 rounded-md border border-border p-2 text-xs" data-testid="gstin-check-result">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{shown.legalName}</span>
            <span className={cn('rounded-full px-2 py-0.5 font-medium', status.className)}>{status.label}</span>
          </div>
          {shown.tradeName && shown.tradeName !== shown.legalName ? <div>Trade name: {shown.tradeName}</div> : null}
          <div>{[shown.constitution, shown.registrationType].filter(Boolean).join(' · ')}</div>
          <div>{[shown.address, shown.city, gstStateNameOf(shown.stateCode), shown.pincode].filter(Boolean).join(', ')}</div>
          {shown.status !== 'ACTIVE' ? (
            <p className="text-red-700 dark:text-red-300">
              This GSTIN is not active{shown.cancelledOn ? ` (cancelled ${new Date(shown.cancelledOn).toLocaleDateString('en-IN')})` : ''}: B2B invoices and e-way bills to it would be refused.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span>
              Checked {new Date(shown.checkedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
              {shown.cached ? ' (the last check)' : ''}
            </span>
            {shown.cached ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => check(true)} disabled={lookup.isPending}>
                Check again
              </Button>
            ) : null}
            {onUse && shown.status === 'ACTIVE' ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => onUse(shown)}>
                Use these details
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
