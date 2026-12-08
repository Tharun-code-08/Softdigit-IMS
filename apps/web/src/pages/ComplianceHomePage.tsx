import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CheckCircle2, AlertCircle } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { ComplianceSummaryCards } from './compliance/ComplianceSummaryCards';
import { apiData } from '@/lib/api-data';

/**
 * Compliance home: e-way bills in force or expiring, this month's GST returns and
 * e-invoices waiting for an IRN (apps plan S7), and the company's tax identity with
 * where to fix what is missing (B1.1). The audit log is an Admin page; people who may
 * read it get a link here, since an auditor starts from Compliance.
 */

export type TaxIdentityItem = { key: 'gstin' | 'pan' | 'legal_name' | 'address'; ok: boolean; title: string; detail: string };
/** `einvoicingAvailable`: GST & TDS is on. `booksAvailable`: Accounting is on (absent from older APIs, where the two went together). */
export type TaxIdentity = { applies: boolean; ready: boolean; items: TaxIdentityItem[]; gstins: string[]; einvoicingAvailable: boolean; booksAvailable?: boolean };

const body = <T,>(res: { data: unknown }) => apiData<T>(res);
/** A title mid-sentence: "Legal name" -> "legal name", but acronyms (GSTIN, PAN) stay as they are. */
const inSentence = (title: string) => (/^[A-Z0-9]{2,}\b/.test(title) ? title : title.charAt(0).toLowerCase() + title.slice(1));
const linkClass = 'inline-flex min-h-6 items-center text-sm font-medium text-primary underline-offset-4 hover:underline';

/**
 * Where each item is fixed. The PAN is one of the books' settings when Accounting is on, else part of the business
 * profile. The rest is in GST setup when GST & TDS is on, otherwise on the company and shop pages.
 */
export function fixPath(key: TaxIdentityItem['key'], gstOn: boolean, booksOn = gstOn): { to: string; label: string } {
  if (key === 'pan') return booksOn ? { to: '/accounting/setup', label: 'Books setup' } : { to: '/onboarding', label: 'Business profile' };
  if (gstOn) return { to: '/compliance/gst', label: 'GST setup' };
  if (key === 'gstin') return { to: '/plants', label: 'Locations' };
  return { to: '/onboarding', label: 'Business profile' };
}

export function ComplianceHomePage() {
  const identity = useQuery({ queryKey: ['compliance', 'tax-identity'], queryFn: async () => body<TaxIdentity>(await api.get('/compliance/tax-identity')), retry: false });
  const data = identity.data;
  const missing = data?.items.filter((i) => !i.ok) ?? [];
  const canReadAudit = hasPermission(useAuthStore((s) => s.user), 'audit_log:read');

  return (
    <AppLayout active="Compliance">
      <PageHeader title="Compliance" description="GST, TDS, e-invoicing and e-way bills">
        {canReadAudit ? (
          <Button variant="outline" asChild>
            <Link to="/settings/audit">Audit log</Link>
          </Button>
        ) : null}
      </PageHeader>
      {identity.isError ? <p role="alert" className="mb-4 text-sm text-destructive">{getApiErrorMessage(identity.error, 'Could not load the tax identity.')}</p> : null}
      {data && data.applies && missing.length > 0 ? (
        // Not a Card: the card surface style would override the warning colours.
        <div role="status" className="mb-4 rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200" data-testid="tax-identity-warning">
          <strong>Tax identity incomplete.</strong> E-way bills or e-invoices may be rejected until you add: {missing.map((i) => inSentence(i.title)).join(', ')}.
        </div>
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
                const fix = fixPath(item.key, data.einvoicingAvailable, data.booksAvailable);
                return (
                  <li key={item.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-3">
                    {item.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />}
                    {/* On a phone the fix link wraps under the text instead of squeezing it into a narrow column. */}
                    <div className="min-w-0 flex-1 basis-48">
                      <div className="font-medium">{item.title}<span className="sr-only">{item.ok ? ': set' : ': missing'}</span></div>
                      <div className="break-words text-muted-foreground">{item.detail}</div>
                    </div>
                    {item.ok ? null : (
                      <Link to={fix.to} className={`${linkClass} -mt-0.5 ml-7 shrink-0 sm:ml-0`}>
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
