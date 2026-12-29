import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUpdateBooksSettings } from '@/hooks/accounting/use-accounting-status';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { downloadForm26qCsv, fiscalYearOf, QUARTER_LABEL, quarterOf, useForm26q, useRecordForm16a, type Form16aRow } from '@/hooks/compliance/use-tds-challans';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from '../accounting/format-date';

/**
 * Form 26Q (accounting roadmap 2, slice 9.5): a quarter's TDS return data, from the deductions on supplier bills and
 * advances and the challans that paid them; the company's TAN; and the Form 16A certificates issued to suppliers.
 */

const today = () => new Date().toISOString().slice(0, 10);
const REASON: Record<string, string> = { A: 'A · lower deduction certificate', C: 'C · no PAN (higher rate)' };

/** This financial year and the two before it, newest first. */
export function fiscalYearChoices(day: string): string[] {
  const start = Number(fiscalYearOf(day).slice(0, 4));
  return [0, 1, 2].map((back) => `${start - back}-${String((start - back + 1) % 100).padStart(2, '0')}`);
}

function TanEditor({ tan }: { tan: string | null }) {
  const update = useUpdateBooksSettings();
  const [value, setValue] = useState(tan ?? '');
  const valid = /^[A-Za-z]{4}[0-9]{5}[A-Za-z]$/.test(value.trim());
  return (
    <div className="flex items-end gap-2">
      <div className="space-y-1">
        <Label htmlFor="company-tan">TAN</Label>
        <Input id="company-tan" className="w-40 uppercase" maxLength={10} placeholder="BLRA12345B" value={value} onChange={(e) => setValue(e.target.value)} />
      </div>
      <Button
        variant="outline"
        disabled={!valid || value.trim().toUpperCase() === (tan ?? '') || update.isPending}
        onClick={() => update.mutate({ tan: value.trim().toUpperCase() }, { onSuccess: () => toast.success('TAN saved'), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save the TAN')) })}
      >
        Save TAN
      </Button>
    </div>
  );
}

function Form16aRecord({ row, fiscalYear, quarter, onDone }: { row: Form16aRow; fiscalYear: string; quarter: number; onDone: () => void }) {
  const record = useRecordForm16a();
  const [certificateNumber, setCertificateNumber] = useState(row.certificate?.certificateNumber ?? '');
  const [issuedOn, setIssuedOn] = useState(row.certificate?.issuedOn ?? today());
  const [sentOn, setSentOn] = useState(row.certificate?.sentOn ?? '');
  const valid = /^[A-Za-z0-9]{1,20}$/.test(certificateNumber.trim()) && Boolean(issuedOn) && (!sentOn || sentOn >= issuedOn);
  return (
    <div className="m-fields flex flex-wrap items-end gap-2" data-testid={`form16a-record-${row.supplierId}`}>
      <div className="space-y-1">
        <Label htmlFor={`f16a-number-${row.supplierId}`}>Certificate number</Label>
        <Input id={`f16a-number-${row.supplierId}`} className="w-36 uppercase" maxLength={20} value={certificateNumber} onChange={(e) => setCertificateNumber(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`f16a-issued-${row.supplierId}`}>Issued on</Label>
        <Input id={`f16a-issued-${row.supplierId}`} type="date" max={today()} value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`f16a-sent-${row.supplierId}`}>Sent on</Label>
        <Input id={`f16a-sent-${row.supplierId}`} type="date" max={today()} value={sentOn} onChange={(e) => setSentOn(e.target.value)} />
      </div>
      <Button
        size="sm"
        disabled={!valid || record.isPending}
        onClick={() =>
          record.mutate(
            { supplierId: row.supplierId, fiscalYear, quarter, certificateNumber: certificateNumber.trim().toUpperCase(), issuedOn, sentOn: sentOn || null },
            { onSuccess: () => { toast.success(`Form 16A for ${row.supplierName} recorded`); onDone(); }, onError: (e) => toast.error(getApiErrorMessage(e, 'Could not record it')) },
          )
        }
      >
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={onDone}>
        Cancel
      </Button>
    </div>
  );
}

export function Form26qPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const canAct = hasPermission(user, 'compliance:write');
  // The TAN is one of the books' settings, which those who may close the books change.
  const canSetTan = hasPermission(user, 'accounting:close');
  const [fiscalYear, setFiscalYear] = useState(fiscalYearOf(today()));
  const [quarter, setQuarter] = useState<number>(quarterOf(today()));
  const [editing, setEditing] = useState<string | null>(null);
  const { data, isLoading, error } = useForm26q(fiscalYear, quarter);
  const download = () => downloadForm26qCsv(fiscalYear, quarter).catch((e) => toast.error(getApiErrorMessage(e, 'Could not download Form 26Q')));

  return (
    <div className="space-y-6">
      <PageHeader title="Form 26Q" description="The quarter's TDS return: who TDS was deducted from, on what, and the challans it was paid with; and the Form 16A certificates issued.">
        <Button variant="outline" asChild>
          <Link to="/compliance/tds/challans">TDS challans</Link>
        </Button>
      </PageHeader>

      <div className="m-filters flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">Financial year</span>
          <ChoiceSelect
            aria-label="Financial year"
            value={fiscalYear}
            onValueChange={(next) => setFiscalYear(next)}
            options={fiscalYearChoices(today()).map((fy) => ({ value: fy, label: fy }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">Quarter</span>
          <ChoiceSelect
            aria-label="Quarter"
            value={String(quarter)}
            onValueChange={(next) => setQuarter(Number(next))}
            options={[1, 2, 3, 4].map((q) => ({ value: String(q), label: QUARTER_LABEL[q] }))}
          />
        </label>
        <Button variant="outline" onClick={download} disabled={!data || data.deductees.length === 0}>
          Download CSV
        </Button>
      </div>

      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(error, 'Could not load Form 26Q')}</p> : null}
      {data ? (
        <div className="space-y-6">
          <section className="grid gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2" aria-label="Deductor" data-testid="form26q-deductor">
            <div className="space-y-1 text-sm">
              <p className="font-semibold">{data.deductor.name}</p>
              {data.deductor.address ? <p className="text-muted-foreground">{data.deductor.address}</p> : null}
              <p>
                TAN <span className="font-mono">{data.deductor.tan ?? 'not set'}</span> · PAN <span className="font-mono">{data.deductor.pan ?? 'not set'}</span>
              </p>
              <p className="text-muted-foreground">
                {formatDate(data.period.from)} to {formatDate(data.period.to)} · AY {data.assessmentYear}. Form 26Q is due by {formatDate(data.dueDate)}; Form 16A by {formatDate(data.form16aDueDate)}.
              </p>
            </div>
            {canSetTan ? (
              <TanEditor key={data.deductor.tan ?? 'none'} tan={data.deductor.tan} />
            ) : !data.deductor.tan ? (
              <p className="text-sm text-muted-foreground" data-testid="form26q-tan-hint">
                The TAN is set by someone who manages the books&apos; settings.
              </p>
            ) : null}
          </section>

          {data.warnings.length ? (
            <ul className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-100" aria-label="To look at before filing" data-testid="form26q-warnings">
              {data.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}

          <section className="space-y-2" aria-labelledby="form26q-challans">
            <h2 id="form26q-challans" className="font-semibold">
              Challans
            </h2>
            {data.challans.length ? (
              <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
                <table className="w-full min-w-[48rem] text-sm" data-testid="form26q-challan-list">
                  <thead className="border-b border-border text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Challan</th>
                      <th className="px-3 py-2 font-medium">Section</th>
                      <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">TDS</th>
                      <th className="px-3 py-2 text-right font-medium">Interest</th>
                      <th className="px-3 py-2 text-right font-medium">Fee</th>
                      <th className="px-3 py-2 text-right font-medium">Paid</th>
                      <th className="px-3 py-2 text-right font-medium">Not matched</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.challans.map((c) => (
                      <tr key={c.id} className="border-b border-border/60 last:border-0" {...rowOpenProps(() => navigate(`/compliance/tds/challans?challan=${c.id}`))}>
                        <td className="px-3 py-2">
                          <Link to={`/compliance/tds/challans?challan=${c.id}`} className="font-medium text-primary hover:underline">
                            {c.bsrCode} / {c.challanSerial}
                          </Link>
                          <span className="block text-xs text-muted-foreground">
                            {formatDate(c.depositDate)} · {c.deductions} deduction{c.deductions === 1 ? '' : 's'}
                          </span>
                        </td>
                        <td className="px-3 py-2">{c.sectionCode}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(c.tds)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(c.interest, true)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(c.fee, true)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(c.total)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(c.unallocated, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState compact title="No challans for this quarter yet." />
            )}
          </section>

          <section className="space-y-2" aria-labelledby="form26q-deductees">
            <h2 id="form26q-deductees" className="font-semibold">
              Deductions <span className="font-normal text-muted-foreground">· {data.totals.deductions}, TDS ₹{formatAmount(data.totals.tds)}, paid ₹{formatAmount(data.totals.deposited)}</span>
            </h2>
            {data.deductees.length ? (
              <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
                <table className="w-full min-w-[60rem] text-sm" data-testid="form26q-deductee-list">
                  <thead className="border-b border-border text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Deductee</th>
                      <th className="px-3 py-2 font-medium">Section</th>
                      <th className="px-3 py-2 font-medium">Paid or credited</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                      <th className="px-3 py-2 text-right font-medium">Rate</th>
                      <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">TDS</th>
                      <th className="px-3 py-2 font-medium">Challan</th>
                      <th data-mobile-cell="status" className="px-3 py-2 font-medium">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.deductees.map((d) => (
                      <tr key={d.documentId} className="border-b border-border/60 last:border-0" data-testid={`form26q-deductee-${d.documentNumber}`}>
                        <td className="px-3 py-2">
                          {d.supplierName}
                          <span className="block font-mono text-xs text-muted-foreground">{d.pan ?? 'PANNOTAVBL'}</span>
                        </td>
                        <td className="px-3 py-2">{d.sectionCode}</td>
                        <td className="px-3 py-2">
                          {formatDate(d.date)}
                          <span className="block text-xs text-muted-foreground">{d.documentType === 'BILL' ? `Bill ${d.documentNumber}` : `Advance ${d.documentNumber}`}</span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(d.amount)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{Number(d.rate)}%</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(d.tds)}</td>
                        <td className="px-3 py-2">
                          {d.challan ? (
                            <>
                              {d.challan.bsrCode} / {d.challan.challanSerial}
                              <span className="block text-xs text-muted-foreground">{formatDate(d.challan.depositDate)}</span>
                            </>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-300">not paid</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {d.reason ? REASON[d.reason] : '—'}
                          {d.certificateNumber ? <span className="block text-xs text-muted-foreground">{d.certificateNumber}</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState compact title="No TDS was deducted this quarter." />
            )}
          </section>

          <section className="space-y-2" aria-labelledby="form16a-heading">
            <h2 id="form16a-heading" className="font-semibold">
              Form 16A
            </h2>
            <p className="text-sm text-muted-foreground">Once Form 26Q is filed, download each supplier&apos;s Form 16A from TRACES and give it to them; record its certificate number here.</p>
            {data.form16a.length ? (
              <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
                <table className="w-full min-w-[44rem] text-sm" data-testid="form16a-list">
                  <thead className="border-b border-border text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Supplier</th>
                      <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">TDS</th>
                      <th className="px-3 py-2 font-medium">Form 16A</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.form16a.map((row) => (
                      <tr key={row.supplierId} className="border-b border-border/60 align-top last:border-0">
                        <td className="px-3 py-2">
                          {row.supplierName}
                          <span className="block font-mono text-xs text-muted-foreground">{row.pan ?? 'no PAN'}</span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatAmount(row.tds)}</td>
                        <td className="px-3 py-2">
                          {editing === row.supplierId ? (
                            <Form16aRecord row={row} fiscalYear={fiscalYear} quarter={quarter} onDone={() => setEditing(null)} />
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              {row.certificate ? (
                                <span>
                                  {row.certificate.certificateNumber} · issued {formatDate(row.certificate.issuedOn)}
                                  {row.certificate.sentOn ? ` · sent ${formatDate(row.certificate.sentOn)}` : ' · not sent yet'}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">Not issued yet</span>
                              )}
                              {canAct ? (
                                <Button size="sm" variant="outline" onClick={() => setEditing(row.supplierId)}>
                                  {row.certificate ? 'Change' : 'Record'}
                                </Button>
                              ) : null}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState compact title="No supplier had TDS deducted this quarter." />
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}

export default Form26qPage;
