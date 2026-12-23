import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { useFiscalYears } from '@/hooks/accounting/use-accounting-status';
import { downloadIncomeTaxDepreciationCsv, useIncomeTaxDepreciation } from '@/hooks/accounting/use-assets';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { money } from './banking-format';
import { BooksNotSetUp, booksNotSetUp } from './StatementTable';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const num = cn(td, 'text-right tabular-nums');

/**
 * Income Tax depreciation (accounting roadmap 7.1b): each asset category as a block at its Income Tax rate, written
 * down on the block as a whole. A report for the tax computation only: the books carry depreciation as the Companies
 * Act has it, and nothing is posted from here.
 */
export function IncomeTaxDepreciationPage() {
  const { data: years = [] } = useFiscalYears();
  const [fiscalYearId, setFiscalYearId] = useState('');
  const { data, isLoading, isError, error } = useIncomeTaxDepreciation(fiscalYearId || undefined);
  const [downloading, setDownloading] = useState(false);
  const selected = fiscalYearId || years.find((y) => y.label === data?.year.label)?.id || '';

  const onDownload = async () => {
    if (!data) return;
    setDownloading(true);
    try {
      await downloadIncomeTaxDepreciationCsv(fiscalYearId || undefined, `income-tax-depreciation-${data.year.label}.csv`);
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not download the report'));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Income Tax depreciation" description="Blocks of assets written down at their Income Tax rates: a report only, nothing is posted">
        <Button variant="outline" asChild>
          <Link to="/accounting/assets">Fixed assets</Link>
        </Button>
      </PageHeader>

      <section className={section} aria-label="Report filters">
        <div className="m-filters flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className="block text-xs font-medium text-muted-foreground">Fiscal year</span>
            <ChoiceSelect
              aria-label="Fiscal year"
              className="w-36"
              disabled={!years.length}
              value={selected}
              onValueChange={(next) => setFiscalYearId(next)}
              options={years.map((y) => ({ value: y.id, label: y.label }))}
            />
          </label>
          <Button variant="outline" onClick={onDownload} disabled={!data || downloading}>
            {downloading ? 'Downloading…' : 'Download CSV'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Each category is a block at the Income Tax rate set on it. The block’s opening value, plus what was bought in the year, less what sales fetched, is written down at the rate; additions used for fewer than 180 days in the year get half the rate. Worked forward from{' '}
          {data?.firstYear ?? 'the year the books started'}: an asset older than that comes in at its Income Tax value brought forward (or its book value then).
        </p>
      </section>

      {isError && booksNotSetUp(error) ? (
        <BooksNotSetUp />
      ) : isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {getApiErrorMessage(error, 'Could not load the report. Set up the books first.')}
        </p>
      ) : isLoading || !data ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading the report" />
      ) : (
        <section className={section} aria-labelledby="it-dep-heading">
          <h2 id="it-dep-heading" className="font-semibold">
            {data.year.label}
          </h2>
          {data.withoutRate.length ? (
            <p role="status" className="rounded-md border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              Left out, with no Income Tax rate on the category: {data.withoutRate.map((c) => `${c.name} (${c.assets} asset${c.assets === 1 ? '' : 's'})`).join(', ')}. Set the rate on the{' '}
              <Link to="/accounting/assets" className="underline">
                Fixed assets
              </Link>{' '}
              page.
            </p>
          ) : null}
          {data.blocks.length ? (
            <div className="overflow-x-auto">
              <table data-mobile="scroll" className="w-full min-w-[60rem] text-sm" data-testid="income-tax-depreciation">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className={th}>Block</th>
                    <th className={cn(th, 'text-right')}>Rate</th>
                    <th className={cn(th, 'text-right')}>Opening value</th>
                    <th className={cn(th, 'text-right')}>Bought, 180 days or more</th>
                    <th className={cn(th, 'text-right')}>Bought, under 180 days</th>
                    <th className={cn(th, 'text-right')}>Sold for</th>
                    <th className={cn(th, 'text-right')}>Depreciation</th>
                    <th className={cn(th, 'text-right')}>Closing value</th>
                  </tr>
                </thead>
                <tbody>
                  {data.blocks.map((b) => (
                    <tr key={b.category.id} className="border-b border-border/60 align-top last:border-0">
                      <td className={cn(td, 'font-medium')}>
                        {b.category.name}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {b.assets} asset{b.assets === 1 ? '' : 's'}
                        </span>
                        {Number(b.capitalGain) > 0 ? <p className="text-xs font-normal text-muted-foreground">Sales fetched {money(b.capitalGain)} more than the block: a short-term capital gain.</p> : null}
                        {Number(b.capitalLoss) > 0 ? <p className="text-xs font-normal text-muted-foreground">Its last asset is gone with {money(b.capitalLoss)} left: a short-term capital loss.</p> : null}
                      </td>
                      <td className={num}>{Number(b.rate)}%</td>
                      <td className={num}>{money(b.opening)}</td>
                      <td className={num}>{money(b.additionsFull)}</td>
                      <td className={num}>{money(b.additionsHalf)}</td>
                      <td className={num}>{money(b.proceeds)}</td>
                      <td className={num}>{money(b.depreciation)}</td>
                      <td className={num}>{money(b.closing)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-border text-sm font-medium">
                  <tr>
                    <td className={td} colSpan={2}>
                      Total
                    </td>
                    <td className={num}>{money(data.totals.opening)}</td>
                    <td className={num}>{money(data.totals.additionsFull)}</td>
                    <td className={num}>{money(data.totals.additionsHalf)}</td>
                    <td className={num}>{money(data.totals.proceeds)}</td>
                    <td className={num}>{money(data.totals.depreciation)}</td>
                    <td className={num}>{money(data.totals.closing)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <EmptyState compact title="No assets in categories with an Income Tax rate yet." />
          )}
        </section>
      )}
    </div>
  );
}

export default IncomeTaxDepreciationPage;
