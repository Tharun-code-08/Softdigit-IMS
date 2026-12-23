import { useState } from 'react';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { useGspUsage } from '@/hooks/compliance/use-gst-portal';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '../accounting/format-date';
import { formatRegionalDateTime } from '@/lib/format-money';

/** GST portal usage (B5.3): the calls made to the GST portal provider (the gsp_requests log), by operation, day and GSTIN. */

export const OPERATION_LABELS: Record<string, string> = {
  AUTHENTICATE: 'Sign in',
  LOOKUP_GSTIN: 'GSTIN lookup',
  GENERATE_IRN: 'E-invoice (IRN)',
  CANCEL_IRN: 'Cancel IRN',
  GENERATE_EWB: 'E-way bill',
  CANCEL_EWB: 'Cancel e-way bill',
  UPDATE_EWB_VEHICLE: 'E-way bill vehicle',
  EXTEND_EWB: 'Extend e-way bill',
  UPDATE_EWB_TRANSPORTER: 'E-way bill transporter',
};

const operationLabel = (op: string) => OPERATION_LABELS[op] ?? op;
const pct = (v: number | null) => (v === null ? '—' : `${v}%`);
const ms = (v: number | null) => (v === null ? '—' : `${v} ms`);
const SPANS = [7, 30, 90];

export function GspUsagePage() {
  const [days, setDays] = useState(30);
  const usage = useGspUsage(days);
  const u = usage.data;
  const peak = Math.max(1, ...(u?.byDay.map((d) => d.calls) ?? [0]));

  return (
    <div className="space-y-6">
      <PageHeader title="GST portal usage" description="Every call made to the GST portal through your provider: sign-ins, GSTIN lookups, e-invoices and e-way bills.">
        <div className="flex gap-2" role="group" aria-label="Period">
          {SPANS.map((d) => (
            <Button key={d} size="sm" variant={days === d ? 'default' : 'outline'} aria-pressed={days === d} onClick={() => setDays(d)}>
              {d} days
            </Button>
          ))}
        </div>
      </PageHeader>

      {usage.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : usage.error ? (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(usage.error, 'Could not load GST portal usage')}
        </p>
      ) : u ? (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="gsp-usage-totals">
            <div className="rounded-lg border border-border bg-card p-3">
              <dt className="text-xs text-muted-foreground">Calls</dt>
              <dd className="text-lg font-semibold tabular-nums">{u.totals.calls}</dd>
            </div>
            <div className="rounded-lg border border-border bg-card p-3">
              <dt className="text-xs text-muted-foreground">Failed</dt>
              <dd className={`text-lg font-semibold tabular-nums ${u.totals.failed ? 'text-destructive' : ''}`}>{u.totals.failed}</dd>
            </div>
            <div className="rounded-lg border border-border bg-card p-3">
              <dt className="text-xs text-muted-foreground">Succeeded</dt>
              <dd className="text-lg font-semibold tabular-nums">{pct(u.totals.successRate)}</dd>
            </div>
            <div className="rounded-lg border border-border bg-card p-3">
              <dt className="text-xs text-muted-foreground">Average time</dt>
              <dd className="text-lg font-semibold tabular-nums">{ms(u.totals.avgMs)}</dd>
            </div>
          </dl>

          {!u.totals.calls ? (
            <p className="text-sm text-muted-foreground">No calls to the GST portal in the last {u.days} days.</p>
          ) : (
            <>
              <section className="space-y-2">
                <h2 className="text-sm font-semibold">By operation</h2>
                <div className="overflow-x-auto rounded-lg border border-border bg-card">
                  <table className="w-full min-w-[32rem] text-sm" data-testid="gsp-usage-operations">
                    <thead className="border-b border-border text-left text-xs text-muted-foreground">
                      <tr>
                        <th data-mobile-cell="title" className="px-3 py-2 font-medium">Operation</th>
                        <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">Calls</th>
                        <th className="px-3 py-2 text-right font-medium">Failed</th>
                        <th className="px-3 py-2 text-right font-medium">Succeeded</th>
                        <th className="px-3 py-2 text-right font-medium">Average time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {u.operations.map((o) => (
                        <tr key={o.operation} className="border-b border-border/60 last:border-0">
                          <td className="px-3 py-2">{operationLabel(o.operation)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{o.calls}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{o.failed}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{pct(o.successRate)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{ms(o.avgMs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="space-y-2">
                <h2 className="text-sm font-semibold">By day <span className="font-normal text-muted-foreground">({u.timeZone})</span></h2>
                <ul className="space-y-1" data-testid="gsp-usage-days">
                  {u.byDay.map((d) => (
                    <li key={d.day} className="flex items-center gap-3 text-xs">
                      <span className="w-24 shrink-0 text-muted-foreground">{formatDate(d.day)}</span>
                      <span className="h-2 rounded bg-primary/70" style={{ width: `${Math.max(2, (d.calls / peak) * 60)}%` }} aria-hidden />
                      <span className="tabular-nums">
                        {d.calls}
                        {d.failed ? <span className="text-destructive"> ({d.failed} failed)</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>

              {u.byRegistration.length > 1 ? (
                <section className="space-y-2">
                  <h2 className="text-sm font-semibold">By GSTIN</h2>
                  <ul className="text-sm">
                    {u.byRegistration.map((r) => (
                      <li key={r.registrationId ?? 'none'}>
                        <span className="font-mono text-xs">{r.gstin ?? 'No GSTIN'}</span>: {r.calls}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <section className="space-y-2">
                <h2 className="text-sm font-semibold">Latest failures</h2>
                {!u.recentFailures.length ? (
                  <p className="text-sm text-muted-foreground">None.</p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-border bg-card">
                    <table className="w-full min-w-[40rem] text-sm" data-testid="gsp-usage-failures">
                      <thead className="border-b border-border text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">When</th>
                          <th data-mobile-cell="title" className="px-3 py-2 font-medium">Operation</th>
                          <th className="px-3 py-2 font-medium">GSTIN</th>
                          <th data-mobile-cell="wide" className="px-3 py-2 font-medium">Error</th>
                        </tr>
                      </thead>
                      <tbody>
                        {u.recentFailures.map((f) => (
                          <tr key={f.id} className="border-b border-border/60 last:border-0">
                            <td className="px-3 py-2 text-xs text-muted-foreground">{formatRegionalDateTime(f.at)}</td>
                            <td className="px-3 py-2">{operationLabel(f.operation)}</td>
                            <td className="px-3 py-2 font-mono text-xs">{f.gstin ?? '—'}</td>
                            <td className="px-3 py-2 text-xs">
                              {f.errorMessage ?? '—'}
                              {f.errorCode ? <span className="text-muted-foreground"> ({f.errorCode})</span> : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

export default GspUsagePage;
