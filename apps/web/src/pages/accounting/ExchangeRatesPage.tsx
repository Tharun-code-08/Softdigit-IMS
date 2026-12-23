import { Plus } from '@/components/ui/icons';
import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryState } from '@/components/shared/query-state';
import { useConfirm } from '@/hooks/use-confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUpdateBooksSettings } from '@/hooks/accounting/use-accounting-status';
import { parseRateLines, useBulkRates, useCurrencies, useDeleteRate, useEnterRate, useExchangeRates } from '@/hooks/accounting/use-exchange-rates';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day } from './banking-format';
import { FxRevaluationSection } from './FxRevaluationSection';

const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const age = (days: number) => (days === 0 ? 'today' : days === 1 ? '1 day old' : `${days} days old`);

/**
 * Exchange rates (accounting roadmap 6.1a): what one unit of each foreign currency is worth in the base currency, by
 * date, entered one at a time or pasted from a bank's rate sheet. A document uses the latest rate on or before its
 * date; a rate older than the stale-rate days is refused unless stale rates are allowed.
 */
export function ExchangeRatesPage() {
  const user = useAuthStore((s) => s.user);
  const canEnter = hasPermission(user, 'accounting:post');
  const canSettle = hasPermission(user, 'accounting:close');
  const [currency, setCurrency] = useState('');
  const [entering, setEntering] = useState(false);
  const ratesQuery = useExchangeRates(currency || undefined);
  return (
    <div className="space-y-6">
      <PageHeader title="Exchange rates" description="What each foreign currency is worth in the base currency, by date">
        {canEnter ? (
          <Button onClick={() => setEntering(true)} disabled={entering}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Enter a rate
          </Button>
        ) : null}
      </PageHeader>
      <QueryState query={ratesQuery} what="exchange rates" isEmpty={() => false}>
        {(data) => (
        <>
          <section className={section} aria-labelledby="latest-rates-heading">
            <h2 id="latest-rates-heading" className="font-semibold">
              Latest rates
            </h2>
            {data.latest.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-sm" data-testid="latest-rates">
                  <thead className="border-b border-border text-left text-xs text-muted-foreground">
                    <tr>
                      <th data-mobile-cell="title" className={th}>Currency</th>
                      <th data-mobile-cell="amount" className={th}>Rate</th>
                      <th className={th}>Of</th>
                      <th className={th}>Age</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.latest.map((l) => (
                      <tr key={l.currency} className="border-b border-border/60 last:border-0">
                        <td className={cn(td, 'font-medium')}>{l.currency}</td>
                        <td className={cn(td, 'tabular-nums')}>
                          1 {l.currency} = {data.baseCurrency} {l.rate}
                        </td>
                        <td className={td}>{day(l.rateDate)}</td>
                        <td className={cn(td, 'text-xs', l.stale ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground')}>
                          {age(l.ageDays)}
                          {l.stale ? ' · stale' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState compact title="No rates yet. Enter one for each foreign currency your documents use." />
            )}
            <p className="text-xs text-muted-foreground">
              A rate older than {data.staleRateDays} day{data.staleRateDays === 1 ? '' : 's'} on a document's date is stale; {data.allowStaleRates ? 'stale rates may still be used.' : 'a fresher rate must be entered first.'}
            </p>
          </section>
          {canSettle ? <StaleSettings staleRateDays={data.staleRateDays} allowStaleRates={data.allowStaleRates} /> : null}
          {canEnter && entering ? <EnterRates baseCurrency={data.baseCurrency} asOf={data.asOf} onClose={() => setEntering(false)} /> : null}
          <section className={section} aria-labelledby="rate-history-heading">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h2 id="rate-history-heading" className="font-semibold">
                Rates entered
              </h2>
              <label className="space-y-1 text-sm">
                <span className={caption}>Currency</span>
                <ChoiceSelect
                  aria-label="Show currency"
                  className="w-36"
                  emptyLabel="All"
                  value={currency}
                  onValueChange={(next) => setCurrency(next)}
                  options={data.latest.map((l) => ({ value: l.currency, label: l.currency }))}
                />
              </label>
            </div>
            <History rows={data.rows} baseCurrency={data.baseCurrency} canDelete={canEnter} />
          </section>
          <FxRevaluationSection asOf={data.asOf} canClose={canSettle} />
        </>
        )}
      </QueryState>
    </div>
  );
}

function StaleSettings({ staleRateDays, allowStaleRates }: { staleRateDays: number; allowStaleRates: boolean }) {
  const update = useUpdateBooksSettings();
  const [days, setDays] = useState(String(staleRateDays));
  const [allow, setAllow] = useState(allowStaleRates);
  const changed = Number(days) !== staleRateDays || allow !== allowStaleRates;
  const onSave = () =>
    update.mutate({ staleRateDays: Number(days), allowStaleRates: allow }, { onSuccess: () => toast.success('Stale-rate settings saved'), onError: fail('Could not save the settings') });
  return (
    <section className={section} aria-labelledby="stale-heading" data-testid="stale-settings">
      <h2 id="stale-heading" className="font-semibold">
        Stale rates
      </h2>
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>A rate is stale after (days)</span>
          <Input aria-label="Stale after days" type="number" min={0} max={365} className="w-28" value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
        <label className="inline-flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} />
          Allow stale rates
        </label>
        <Button variant="outline" onClick={onSave} disabled={!changed || !(Number(days) >= 0) || update.isPending}>
          Save
        </Button>
      </div>
    </section>
  );
}

function EnterRates({ baseCurrency, asOf, onClose }: { baseCurrency: string; asOf: string; onClose: () => void }) {
  const { data: currencies = [] } = useCurrencies();
  const enter = useEnterRate();
  const bulk = useBulkRates();
  const [form, setForm] = useState({ currency: '', rateDate: asOf, rate: '' });
  const [pasted, setPasted] = useState('');
  const foreign = currencies.filter((c) => c.code !== baseCurrency);
  const onEnter = () =>
    enter.mutate(
      { currency: form.currency, rateDate: form.rateDate, rate: Number(form.rate) },
      {
        onSuccess: (r) => {
          toast.success(`1 ${r.currency} = ${baseCurrency} ${r.rate} on ${day(r.rateDate)}`);
          setForm((f) => ({ ...f, rate: '' }));
        },
        onError: fail('Could not save the rate'),
      },
    );
  const parsed = parseRateLines(pasted);
  const onBulk = () =>
    bulk.mutate(parsed.rates, {
      onSuccess: (r) => {
        toast.success(`${r.saved} rate${r.saved === 1 ? '' : 's'} saved`);
        setPasted('');
      },
      onError: fail('No rates were saved'),
    });
  return (
    <section className={section} aria-labelledby="enter-rate-heading" data-testid="enter-rates">
      <h2 id="enter-rate-heading" className="font-semibold">
        Enter a rate
      </h2>
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Currency</span>
          <ChoiceSelect
            aria-label="Rate currency"
            className="w-56"
            emptyLabel="Choose…"
            value={form.currency}
            onValueChange={(next) => setForm((f) => ({ ...f, currency: next }))}
            options={foreign.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Date</span>
          <Input aria-label="Rate date" type="date" max={asOf} className="w-44" value={form.rateDate} onChange={(e) => setForm((f) => ({ ...f, rateDate: e.target.value }))} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>
            1 {form.currency || 'unit'} = {baseCurrency}
          </span>
          <Input aria-label="Rate" type="number" min={0} step="0.0001" className="w-36" value={form.rate} onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))} />
        </label>
        <Button onClick={onEnter} disabled={!form.currency || !form.rateDate || !(Number(form.rate) > 0) || enter.isPending}>
          Save rate
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Paste several rates</summary>
        <div className="mt-2 space-y-2">
          <textarea
            aria-label="Pasted rates"
            className="h-28 w-full max-w-xl rounded-md border border-border bg-background p-2 font-mono text-xs"
            placeholder={'USD 2026-11-15 83.25\nEUR 15/11/2026 90.10'}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
          {parsed.problems.length ? (
            <ul className="list-disc pl-5 text-xs text-red-700 dark:text-red-300">
              {parsed.problems.slice(0, 5).map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
          <Button variant="outline" onClick={onBulk} disabled={!parsed.rates.length || parsed.problems.length > 0 || bulk.isPending}>
            Save {parsed.rates.length || ''} rate{parsed.rates.length === 1 ? '' : 's'}
          </Button>
        </div>
      </details>
    </section>
  );
}

function History({ rows, baseCurrency, canDelete }: { rows: { id: string; currency: string; rateDate: string; rate: string; source: string }[]; baseCurrency: string; canDelete: boolean }) {
  const remove = useDeleteRate();
  const { confirm, confirmDialog } = useConfirm();
  if (!rows.length) return <EmptyState compact title="No rates entered." />;
  const onDelete = async (r: { id: string; currency: string; rateDate: string }) => {
    if (!(await confirm({ title: `Delete the ${r.currency} rate of ${day(r.rateDate)}?`, confirmLabel: 'Delete rate', variant: 'destructive' }))) return;
    void remove.mutateAsync({ id: r.id }).then(() => toast.success('Rate deleted'), fail('Could not delete the rate'));
  };
  return (
    <div className="overflow-x-auto">
      {confirmDialog}
      <table className="w-full min-w-[32rem] text-sm" data-testid="rate-history">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className={th}>Date</th>
            <th data-mobile-cell="title" className={th}>Currency</th>
            <th data-mobile-cell="amount" className={th}>Rate</th>
            <th className={th}>Entered</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-border/60 last:border-0">
              <td className={td}>{day(r.rateDate)}</td>
              <td className={td}>{r.currency}</td>
              <td className={cn(td, 'tabular-nums')}>
                {baseCurrency} {r.rate}
              </td>
              <td className={cn(td, 'text-xs text-muted-foreground')}>{r.source === 'IMPORT' ? 'Pasted' : 'By hand'}</td>
              <td className="py-1.5 text-right">
                {canDelete ? (
                  <Button aria-label={`Delete ${r.currency} rate of ${day(r.rateDate)}`} size="sm" variant="ghost" disabled={remove.isPending} onClick={() => void onDelete(r)}>
                    Delete
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default ExchangeRatesPage;
