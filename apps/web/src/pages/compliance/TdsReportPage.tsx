import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Fragment, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { downloadTdsReportCsv, type TdsPanKind, useTdsOverview, useTdsReport } from '@/hooks/compliance/use-tds';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from '../accounting/format-date';
import { StatementFilterBar, StatementState } from '../accounting/StatementTable';

const cell = 'px-3 py-1.5 text-right tabular-nums';
const head = 'px-3 py-2 font-medium';
const PAN_KIND: Record<TdsPanKind, string> = { INDIVIDUAL: 'Individual/HUF', OTHER: 'Other', NO_PAN: 'No PAN' };

/**
 * TDS computation: the bills and advances under each TDS section in a period (by default the fiscal year to date),
 * what each paid or credited, what its TDS was worked out on and the TDS, totalled per section and supplier; and the
 * TDS Payable account, to see what is still to be paid over to the government.
 */
export function TdsReportPage() {
  const navigate = useNavigate();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const filters = { from, to, sectionId, supplierId };
  const { data, isLoading, isError, error, refetch } = useTdsReport(filters);
  const { data: setup } = useTdsOverview({ quiet: true });
  const { data: suppliers } = useSuppliers(undefined, undefined, { fetchAll: true });

  const download = () => downloadTdsReportCsv(filters).catch((e) => toast.error(getApiErrorMessage(e, 'Could not download the report')));

  return (
    <div>
      <PageHeader title="TDS computation" description="TDS deducted on supplier bills and advances under each section, per supplier, and what is still to be paid over">
        <Button variant="outline" asChild>
          <Link to="/compliance/tds">TDS sections</Link>
        </Button>
      </PageHeader>
      <StatementFilterBar from={from} to={to} onFrom={setFrom} onTo={setTo} range={data?.period}>
        <label className="w-full space-y-1 text-sm sm:w-auto">
          <span className="block text-xs font-medium text-muted-foreground">Section</span>
          <ChoiceSelect
            aria-label="Section"
            className="sm:w-56"
            emptyLabel="All sections"
            value={sectionId}
            onValueChange={(next) => setSectionId(next)}
            options={(setup?.sections ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </label>
        <label className="w-full space-y-1 text-sm sm:w-auto">
          <span className="block text-xs font-medium text-muted-foreground">Supplier</span>
          <ChoiceSelect
            aria-label="Supplier"
            className="sm:w-56"
            emptyLabel="All suppliers"
            value={supplierId}
            onValueChange={(next) => setSupplierId(next)}
            options={(suppliers ?? []).map((s) => ({ value: s.id, label: s.supplierName }))}
          />
        </label>
        <Button variant="outline" onClick={download} disabled={!data || data.rows.length === 0}>
          Download CSV
        </Button>
      </StatementFilterBar>

      {isError || isLoading || !data ? (
        <StatementState isError={isError} error={error} onRetry={() => void refetch()} isLoading={isLoading || !data} what="TDS report" />
      ) : (
        <div className="space-y-6">
          <dl className="m-kpi-grid grid gap-3 sm:grid-cols-4" data-testid="tds-payable">
            {[
              ['TDS Payable at the start', data.payable.opening],
              ['Deducted (credits)', data.payable.credited],
              ['Paid over or reversed (debits)', data.payable.debited],
              ['Still to pay over', data.payable.closing],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-border bg-card p-3">
                <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 font-semibold tabular-nums">{formatAmount(value)}</dd>
              </div>
            ))}
          </dl>

          {data.rows.length === 0 ? (
            <EmptyState compact className="rounded-xl border border-dashed border-border" title="No bills or advances under a TDS section in this range." />
          ) : (
            <>
              <section aria-labelledby="tds-sections-heading">
                <h2 id="tds-sections-heading" className="mb-2 font-semibold">
                  By section and supplier
                </h2>
                <div className="overflow-x-auto rounded-xl border border-border bg-card">
                  <table className="w-full min-w-[44rem] text-sm" data-testid="tds-report-sections">
                    <thead className="border-b border-border text-xs text-muted-foreground">
                      <tr>
                        <th className={`${head} text-left`}>Section / supplier</th>
                        <th className={`${head} text-left`}>PAN</th>
                        <th className={`${head} text-right`}>Documents</th>
                        <th className={`${head} text-right`}>Taxable</th>
                        <th data-mobile-cell="amount" className={`${head} text-right`}>TDS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.sections.map((section) => (
                        <Fragment key={section.sectionId}>
                          <tr className="border-b border-border/60 bg-muted/30 font-semibold">
                            <td className="px-3 py-1.5" colSpan={2}>
                              {section.sectionCode} · {section.sectionName}
                            </td>
                            <td className={cell}>{section.documents}</td>
                            <td className={cell}>{formatAmount(section.taxable)}</td>
                            <td className={cell}>{formatAmount(section.tds)}</td>
                          </tr>
                          {section.suppliers.map((s) => (
                            <tr key={`${section.sectionId}:${s.supplierId}`} className="border-b border-border/60 last:border-0">
                              <td className="px-3 py-1.5 pl-6">{s.supplierName}</td>
                              <td className="px-3 py-1.5">
                                {s.pan ?? '—'} <span className="text-xs text-muted-foreground">({PAN_KIND[s.panKind]})</span>
                              </td>
                              <td className={cell}>{s.documents}</td>
                              <td className={cell}>{formatAmount(s.taxable)}</td>
                              <td className={cell}>{formatAmount(s.tds)}</td>
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                    </tbody>
                    <tfoot className="border-t border-border bg-muted/30 font-semibold">
                      <tr>
                        <td className="px-3 py-2" colSpan={2}>
                          Total
                        </td>
                        <td className={cell}>{data.totals.documents}</td>
                        <td className={cell}>{formatAmount(data.totals.taxable)}</td>
                        <td className={cell}>{formatAmount(data.totals.tds)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>

              <section aria-labelledby="tds-documents-heading">
                <h2 id="tds-documents-heading" className="mb-2 font-semibold">
                  Bills and advances
                </h2>
                <div className="overflow-x-auto rounded-xl border border-border bg-card">
                  <table className="w-full min-w-[56rem] text-sm" data-testid="tds-report-rows">
                    <thead className="border-b border-border text-xs text-muted-foreground">
                      <tr>
                        <th className={`${head} text-left`}>Date</th>
                        <th data-mobile-cell="title" className={`${head} text-left`}>Document</th>
                        <th data-mobile-cell="wide" className={`${head} text-left`}>Supplier</th>
                        <th className={`${head} text-left`}>Section</th>
                        <th className={`${head} text-right`}>Amount</th>
                        <th className={`${head} text-right`}>Taxed on advance</th>
                        <th className={`${head} text-right`}>Taxable</th>
                        <th className={`${head} text-right`}>Rate</th>
                        <th data-mobile-cell="amount" className={`${head} text-right`}>TDS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((row) => (
                        <tr key={`${row.documentType}:${row.documentId}`} className="border-b border-border/60 last:border-0" {...rowOpenProps(row.documentType === 'ADVANCE' && (() => navigate(`/accounting/payment-entries/${row.documentId}`)))}>
                          <td className="px-3 py-1.5">{formatDate(row.date)}</td>
                          <td className="px-3 py-1.5">
                            {row.documentType === 'ADVANCE' ? (
                              <Link to={`/accounting/payment-entries/${row.documentId}`} className="hover:underline">
                                {row.documentNumber} <span className="text-xs text-muted-foreground">(advance)</span>
                              </Link>
                            ) : (
                              <>
                                {row.documentNumber}
                                {row.reference ? <span className="text-xs text-muted-foreground"> · {row.reference}</span> : null}
                              </>
                            )}
                            {row.certificateNumber ? <span className="block text-xs text-muted-foreground">Certificate {row.certificateNumber}</span> : null}
                          </td>
                          <td className="px-3 py-1.5">{row.supplierName}</td>
                          <td className="px-3 py-1.5">{row.sectionCode}</td>
                          <td className={cell}>{formatAmount(row.amount)}</td>
                          <td className={cell}>{formatAmount(row.taxedOnAdvance, true)}</td>
                          <td className={cell}>{formatAmount(row.taxable)}</td>
                          <td className={cell}>{Number(row.rate)}%</td>
                          <td className={`${cell} font-medium`}>{formatAmount(row.tds)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default TdsReportPage;
