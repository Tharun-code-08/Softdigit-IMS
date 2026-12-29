import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCheckPartyGstins, usePartyGstins, type PartyGstinCheckResult, type PartyGstinFilter, type PartyGstinRow, type PartyGstinState } from '@/hooks/compliance/use-gst-portal';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from '../accounting/format-date';

/**
 * Party GSTINs (B5.3): every customer's and supplier's GSTIN with its status from the GST portal (the week's lookup
 * cache), so cancelled or suspended ones are seen before an invoice or a bill goes out to them. The portal is asked
 * nightly; "Check now" asks about those never checked or checked over a week ago.
 */

export const STATE_LABELS: Record<PartyGstinState, string> = {
  ACTIVE: 'Active',
  CANCELLED: 'Cancelled',
  SUSPENDED: 'Suspended',
  INACTIVE: 'Inactive',
  REFUSED: 'Not found on the portal',
  UNCHECKED: 'Not checked',
  INVALID: 'Not a valid GSTIN',
};

const STATE_VARIANT: Record<PartyGstinState, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  ACTIVE: 'secondary',
  CANCELLED: 'destructive',
  SUSPENDED: 'destructive',
  INACTIVE: 'destructive',
  REFUSED: 'destructive',
  UNCHECKED: 'outline',
  INVALID: 'outline',
};

const FILTERS: { value: PartyGstinFilter; label: string }[] = [
  { value: 'problems', label: 'Needs attention' },
  { value: 'unchecked', label: 'Due a check' },
  { value: 'all', label: 'All' },
];

/** What a finished check says, in a sentence. */
export function checkSummary(r: PartyGstinCheckResult): string {
  if (!r.due) return 'Every party GSTIN was checked within the last week.';
  const parts = [`${r.checked} checked`];
  if (r.refused) parts.push(`${r.refused} not found on the portal`);
  if (r.failed) parts.push(`${r.failed} could not be checked`);
  if (r.remaining) parts.push(`${r.remaining} still due`);
  return parts.join(', ') + '.';
}

/** A check's instant as a date in the viewer's time zone (a 03:15 IST check is that day, not the UTC day before). */
export function checkedDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function partyLink(row: PartyGstinRow) {
  return `${row.partyType === 'CUSTOMER' ? '/customers' : '/suppliers'}?record=${encodeURIComponent(row.partyId)}`;
}

function PartyTable({ rows }: { rows: PartyGstinRow[] }) {
  const navigate = useNavigate();
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full min-w-[48rem] text-sm" data-testid="party-gstins">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Party</th>
            <th className="px-3 py-2 font-medium">GSTIN</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Name on the portal</th>
            <th className="px-3 py-2 font-medium">Checked</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.partyType}-${r.partyId}`} className="border-b border-border/60 last:border-0" {...rowOpenProps(() => navigate(partyLink(r)))}>
              <td className="px-3 py-2">
                <Link className="font-medium text-primary hover:underline" to={partyLink(r)}>
                  {r.partyName}
                </Link>
                <span className="block text-xs text-muted-foreground">
                  {r.partyType === 'CUSTOMER' ? 'Customer' : 'Supplier'}
                  {r.partyCode ? ` · ${r.partyCode}` : ''}
                </span>
              </td>
              <td className="px-3 py-2 font-mono text-xs">{r.gstin}</td>
              <td className="px-3 py-2">
                <Badge variant={STATE_VARIANT[r.state]}>{STATE_LABELS[r.state]}</Badge>
                {r.cancelledOn ? <span className="block text-xs text-muted-foreground">since {formatDate(r.cancelledOn)}</span> : null}
                {r.error ? <span className="block max-w-xs text-xs text-muted-foreground">{r.error}</span> : null}
              </td>
              <td className="px-3 py-2">
                {r.legalName ?? '—'}
                {r.tradeName && r.tradeName !== r.legalName ? <span className="block text-xs text-muted-foreground">{r.tradeName}</span> : null}
              </td>
              <td className="px-3 py-2 text-xs text-muted-foreground">
                {r.checkedAt ? checkedDate(r.checkedAt) : '—'}
                {r.stale ? <span className="block">over a week ago</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PartyGstinsPage() {
  const user = useAuthStore((s) => s.user);
  const canCheck = hasPermission(user, 'compliance:write');
  const [filter, setFilter] = useState<PartyGstinFilter>('problems');
  const report = usePartyGstins(filter);
  const check = useCheckPartyGstins();
  const [last, setLast] = useState<PartyGstinCheckResult | null>(null);
  const s = report.data?.summary;

  const runCheck = () =>
    check.mutate(undefined, {
      onSuccess: (r) => {
        setLast(r);
        if (r.stopped) toast.error(r.stopped);
        else toast.success(checkSummary(r));
      },
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not check the GSTINs')),
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Party GSTINs"
        description="Your customers' and suppliers' GSTINs as the GST portal last reported them. They are checked every night; a check is good for a week."
      >
        {canCheck ? (
          <Button onClick={runCheck} disabled={check.isPending || !report.data?.canCheck || !s?.due} title={report.data && !report.data.canCheck ? 'Save and verify GST portal credentials first' : undefined}>
            {check.isPending ? 'Checking…' : `Check now${s?.due ? ` (${s.due} due)` : ''}`}
          </Button>
        ) : null}
      </PageHeader>

      {report.data && !report.data.canCheck ? (
        <p className="rounded-md border border-border bg-muted/40 p-3 text-sm" data-testid="no-credentials">
          GSTINs are checked on the GST portal through your own credentials. <Link className="text-primary hover:underline" to="/compliance/gst/einvoicing">Save and verify them</Link> first.
        </p>
      ) : null}

      {last ? (
        <div className="rounded-md border border-border p-3 text-sm" data-testid="check-result">
          <p>{checkSummary(last)}</p>
          {last.stopped ? <p className="text-destructive">{last.stopped}</p> : null}
          {last.failures.length ? (
            <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
              {last.failures.map((f) => (
                <li key={f.gstin}>
                  <span className="font-mono">{f.gstin}</span>: {f.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {s ? (
        <dl className="m-strip grid grid-cols-2 gap-3 max-md:[&>*]:basis-[36%]! sm:grid-cols-4 lg:grid-cols-8" data-testid="party-gstin-summary">
          {(['CANCELLED', 'SUSPENDED', 'INACTIVE', 'REFUSED', 'INVALID', 'UNCHECKED', 'ACTIVE'] as PartyGstinState[]).map((state) => (
            <div key={state} className="rounded-lg border border-border bg-card p-3">
              <dt className="text-xs text-muted-foreground">{STATE_LABELS[state]}</dt>
              <dd className={`text-lg font-semibold tabular-nums ${s[state] && STATE_VARIANT[state] === 'destructive' ? 'text-destructive' : ''}`}>{s[state]}</dd>
            </div>
          ))}
          <div className="rounded-lg border border-border bg-card p-3">
            <dt className="text-xs text-muted-foreground">Checked over a week ago</dt>
            <dd className="text-lg font-semibold tabular-nums">{s.stale}</dd>
          </div>
        </dl>
      ) : null}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <Button key={f.value} size="sm" variant={filter === f.value ? 'default' : 'outline'} aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label}
          </Button>
        ))}
      </div>

      {report.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : report.error ? (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(report.error, 'Could not load the party GSTINs')}
        </p>
      ) : !report.data?.rows.length ? (
        <p className="text-sm text-muted-foreground">
          {filter === 'problems' ? 'No cancelled, suspended, unknown or mistyped GSTINs among the ones checked.' : filter === 'unchecked' ? 'Every party GSTIN was checked within the last week.' : 'No customer or supplier has a GSTIN yet.'}
        </p>
      ) : (
        <PartyTable rows={report.data.rows} />
      )}
    </div>
  );
}

export default PartyGstinsPage;
