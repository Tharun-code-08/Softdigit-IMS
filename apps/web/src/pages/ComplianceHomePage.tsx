import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CheckCircle2, AlertCircle } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { ComplianceSummaryCards } from './compliance/ComplianceSummaryCards';

/**
 * Compliance home: e-way bills in force or expiring, this month's GST returns and
 * e-invoices waiting for an IRN (apps plan S7), and the company's tax identity with
 * where to fix what is missing (B1.1).
 */

export type TaxIdentityItem = { key: 'gstin' | 'pan' | 'legal_name' | 'address'; ok: boolean; title: string; detail: string };
export type TaxIdentity = { applies: boolean; ready: boolean; items: TaxIdentityItem[]; gstins: string[]; einvoicingAvailable: boolean };

const body = <T,>(res: { data: unknown }) => ((res.data as { data?: T })?.data ?? res.data) as T;

/** Where each item is fixed: GST setup when accounting is on, otherwise the company and shop pages. */
export function fixPath(key: TaxIdentityItem['key'], einvoicingAvailable: boolean): { to: string; label: string } {
  if (einvoicingAvailable) {
    return key === 'pan' ? { to: '/accounting/setup', label: 'Books setup' } : { to: '/accounting/gst', label: 'GST setup' };
  }
  if (key === 'gstin') return { to: '/plants', label: 'Locations' };
  return { to: '/onboarding', label: 'Business profile' };
}

export function ComplianceHomePage() {
  const identity = useQuery({ queryKey: ['compliance', 'tax-identity'], queryFn: async () => body<TaxIdentity>(await api.get('/compliance/tax-identity')), retry: false });
  const data = identity.data;
  const missing = data?.items.filter((i) => !i.ok) ?? [];

  return (
    <AppLayout active="Compliance">
      <PageHeader title="Compliance" description="GST, TDS, e-invoicing and e-way bills" />
      {identity.isError ? <p role="alert" className="mb-4 text-sm text-destructive">{getApiErrorMessage(identity.error, 'Could not load the tax identity.')}</p> : null}
      {data && data.applies && missing.length > 0 ? (
        <Card className="mb-4 border-amber-300 bg-amber-50 dark:bg-amber-950/30" data-testid="tax-identity-warning">
          <CardContent className="py-3 text-sm">
            <strong>Tax identity incomplete.</strong> E-way bills or e-invoices may be rejected until you add: {missing.map((i) => i.title.toLowerCase()).join(', ')}.
          </CardContent>
        </Card>
      ) : null}
      <ComplianceSummaryCards />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Company tax identity</CardTitle>
        </CardHeader>
        <CardContent>
          {identity.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
          {data ? (
            <ul className="divide-y text-sm" aria-label="Tax identity">
              {data.items.map((item) => {
                const fix = fixPath(item.key, data.einvoicingAvailable);
                return (
                  <li key={item.key} className="flex items-start gap-3 py-3">
                    {item.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />}
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{item.title}<span className="sr-only">{item.ok ? ': set' : ': missing'}</span></div>
                      <div className="break-words text-muted-foreground">{item.detail}</div>
                    </div>
                    {item.ok ? null : (
                      <Link to={fix.to} className="shrink-0 text-sm font-medium text-primary underline-offset-4 hover:underline">
                        Fix in {fix.label}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {data?.ready ? <p className="mt-2 text-xs text-muted-foreground">Everything GST documents need is set.</p> : null}
        </CardContent>
      </Card>
    </AppLayout>
  );
}

export default ComplianceHomePage;
