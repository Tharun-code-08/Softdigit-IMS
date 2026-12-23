import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type LedgerHealthRun, useAccountingStatus, useRunLedgerHealth } from '@/hooks/accounting/use-accounting-status';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import {
  DOCUMENT_LABEL,
  downloadHealthCsv,
  issuesOf,
  REPOST_TYPES,
  type RepostLine,
  type RepostTarget,
  type RepostType,
  useLedgerHealthHistory,
  useMissingVouchers,
  useRepost,
  useRepostHistory,
  useRepostPreview,
  useRetryStockRepost,
  useRunStockReposts,
  useStockReposts,
} from '@/hooks/accounting/use-ledger-health';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day } from './banking-format';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const HISTORY = 30;
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * The ledger health monitor (accounting roadmap 8.2a): every run of the nightly check (the ledger balances; stock,
 * debtors and creditors agree with the documents; every posted document has its voucher), each with the differences
 * it found, and the documents missing a voucher now.
 */
export function LedgerHealthPage() {
  const user = useAuthStore((s) => s.user);
  const canRun = hasPermission(user, 'accounting:close');
  const canReport = hasPermission(user, 'accounting:report');
  const { data: status } = useAccountingStatus();
  const { data: runs = [], isLoading, isError, error, refetch } = useLedgerHealthHistory(HISTORY);
  const runNow = useRunLedgerHealth();
  const [selected, setSelected] = useState<string | null>(null);
  const [picked, setPicked] = useState<RepostTarget | null>(null);
  const run = runs.find((r) => r.id === selected) ?? runs[0] ?? null;

  const onRun = () =>
    runNow.mutate(undefined, {
      onSuccess: (made) => {
        setSelected(made.id);
        if (made.status === 'OK') toast.success('The books agree with stock, invoices and bills');
        else toast.warning('The health check found differences');
      },
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not run the health check')),
    });

  if (status && status.books !== 'ACTIVE') {
    return (
      <div className="space-y-6">
        <PageHeader title="Ledger health" description="Whether the books agree with stock, invoices and bills" />
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          <p>The health check runs once the books are active.</p>
          <p className="mt-1">
            <Link to="/accounting/setup" className="font-medium text-primary underline-offset-4 hover:underline">
              {status.books === 'NOT_SET_UP' ? 'Set up the books' : 'Finish setting up the books'}
            </Link>{' '}
            to start the nightly check.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Ledger health" description="Whether the books agree with stock, invoices and bills, checked every night">
        {canRun ? (
          <Button onClick={onRun} disabled={runNow.isPending}>
            {runNow.isPending ? 'Checking…' : 'Run now'}
          </Button>
        ) : null}
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <section className={section} aria-labelledby="runs-heading">
          <h2 id="runs-heading" className="font-semibold">
            Runs
          </h2>
          {isError ? (
            <QueryErrorLine error={error} what="runs" onRetry={() => void refetch()} />
          ) : isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : runs.length ? (
            <ul className="space-y-1" data-testid="health-runs">
              {runs.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    aria-current={run?.id === r.id}
                    onClick={() => setSelected(r.id)}
                    className={cn('w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent', run?.id === r.id && 'bg-accent')}
                  >
                    <span className={cn('mr-2 font-medium', r.status === 'OK' ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive')}>{r.status === 'OK' ? 'All passed' : `${issuesOf(r)} with differences`}</span>
                    <span className="block text-xs text-muted-foreground">
                      {when(r.ranAt)} · {r.trigger === 'SCHEDULED' ? 'nightly' : 'by hand'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Not checked yet. It runs every night; run it now to see where the books stand.</p>
          )}
        </section>

        {/* min-w-0: the column may shrink below its tables' width, which then scroll inside their own boxes. */}
        <div className="min-w-0 space-y-6">
          {run ? <RunDetail run={run} canReport={canReport} /> : null}
          <MissingVouchers canRepost={canRun} onPost={setPicked} />
          <RepostPanel canRepost={canRun} picked={picked} onPicked={setPicked} />
          <StockReposts canRun={canRun} />
        </div>
      </div>
    </div>
  );
}

function RunDetail({ run, canReport }: { run: LedgerHealthRun; canReport: boolean }) {
  const [busy, setBusy] = useState(false);
  const onCsv = async () => {
    setBusy(true);
    try {
      await downloadHealthCsv(run.id, `ledger-health-${run.ranAt.slice(0, 10)}.csv`);
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not download the run'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={section} aria-labelledby="run-heading" data-testid="health-run">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="run-heading" className="font-semibold">
            {run.status === 'OK' ? 'All checks passed' : 'Differences found'}
          </h2>
          <p className="text-xs text-muted-foreground">
            {run.trigger === 'SCHEDULED' ? 'Nightly check' : 'Run by hand'}, {when(run.ranAt)}
          </p>
        </div>
        {canReport ? (
          <Button size="sm" variant="outline" onClick={onCsv} disabled={busy}>
            {busy ? 'Downloading…' : 'Download CSV'}
          </Button>
        ) : null}
      </div>
      <ul className="space-y-4">
        {run.checks.map((check) => (
          <li key={check.key} data-testid={`check-${check.key}`}>
            <p className="text-sm">
              <span className={cn('mr-2 font-semibold', check.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive')}>{check.ok ? 'Passed' : 'Differences'}</span>
              <span className="font-medium">{check.title}</span>
            </p>
            <p className="text-xs text-muted-foreground">{check.detail}</p>
            {check.differences.length ? (
              <div className="mt-1 overflow-x-auto">
                <table className="w-full min-w-[32rem] text-xs">
                  <thead className="text-left text-muted-foreground">
                    <tr>
                      <th className={th}>Where</th>
                      <th className={cn(th, 'text-right')}>Ledger</th>
                      <th className={cn(th, 'text-right')}>Documents</th>
                      <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Difference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.differences.map((d, i) => (
                      <tr key={`${d.label}-${i}`} className="border-t border-border/60">
                        <td className={td}>{d.label}</td>
                        <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(d.ledger)}</td>
                        <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(d.documents)}</td>
                        <td className={cn(td, 'text-right tabular-nums text-destructive')}>{formatAmount(d.difference)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {check.differences.length >= 20 ? <p className="mt-1 text-xs text-muted-foreground">The 20 largest are shown; the CSV has the same.</p> : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

const STOCK_REPOST_STATUS = { PENDING: 'Waiting', DONE: 'Done', FAILED: 'Failed' } as const;

/** B3.6: stock revalued after a movement dated before later ones (queued automatically, run every 15 minutes). */
function StockReposts({ canRun }: { canRun: boolean }) {
  const { data = [], isLoading, isError, error, refetch } = useStockReposts();
  const runNow = useRunStockReposts();
  const retry = useRetryStockRepost();
  const waiting = data.filter((r) => r.status === 'PENDING').length;
  const onRun = () =>
    runNow.mutate(undefined, {
      onSuccess: (r) => {
        if (r.failed) toast.warning(`${r.done} revalued, ${r.failed} failed`);
        else toast.success(r.done ? `${r.done} revalued${r.revalued < r.done ? ` (${r.done - r.revalued} with no change)` : ''}` : 'Nothing was waiting');
      },
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not revalue the stock')),
    });
  return (
    <section className={section} aria-labelledby="stock-reposts-heading">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="stock-reposts-heading" className="font-semibold">
            Stock revaluations
          </h2>
          <p className="text-xs text-muted-foreground">
            When stock is received or issued with a date before later movements, the later issues are costed again in date order. The difference is posted today to Stock In Hand and the accounts the issues were charged to; earlier entries are never changed.
          </p>
        </div>
        {canRun && waiting ? (
          <Button size="sm" variant="outline" onClick={onRun} disabled={runNow.isPending}>
            {runNow.isPending ? 'Revaluing…' : `Revalue now (${waiting})`}
          </Button>
        ) : null}
      </div>
      {isError ? (
        <QueryErrorLine error={error} what="stock reposts" onRetry={() => void refetch()} />
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm" data-testid="stock-reposts">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Product</th>
                <th className={th}>Shop</th>
                <th className={th}>From</th>
                <th className={th}>Status</th>
                <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Difference</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id} className="border-b border-border/60 last:border-0">
                  <td className={td}>
                    <span className="font-mono text-xs">{r.product.productCode}</span> {r.product.description}
                  </td>
                  <td className={td}>{r.shop.shopName}</td>
                  <td className={td}>{day(r.fromDate)}</td>
                  <td className={cn(td, r.status === 'FAILED' && 'text-destructive')} title={r.error ?? undefined}>
                    {STOCK_REPOST_STATUS[r.status]}
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>{r.difference === null ? '—' : formatAmount(r.difference)}</td>
                  <td className={cn(td, 'text-right')}>
                    {canRun && r.status === 'FAILED' ? (
                      <Button size="sm" variant="ghost" disabled={retry.isPending} onClick={() => retry.mutate(r.id, { onError: (e) => toast.error(getApiErrorMessage(e, 'Could not retry it')) })}>
                        Retry
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">None yet: no stock has been posted with an earlier date than later movements.</p>
      )}
    </section>
  );
}

/** The documents missing a voucher now (not as of a run). */
function MissingVouchers({ canRepost, onPost }: { canRepost: boolean; onPost: (t: RepostTarget) => void }) {
  const { data = [], isLoading, isError, error, refetch } = useMissingVouchers();
  return (
    <section className={section} aria-labelledby="missing-heading">
      <div>
        <h2 id="missing-heading" className="font-semibold">
          Documents without a voucher
        </h2>
        <p className="text-xs text-muted-foreground">
          Posted documents dated in the books that changed nothing in the ledger, as of now. Documents from before the books were activated, worth nothing, or settled through a payment entry are not expected to have one.
        </p>
      </div>
      {isError ? (
        <QueryErrorLine error={error} what="missing numbers" onRetry={() => void refetch()} />
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm" data-testid="missing-vouchers">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Document</th>
                <th data-mobile-cell="title" className={th}>Number</th>
                <th className={th}>Date</th>
                <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Amount</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {data.map((m) => (
                <tr key={`${m.documentType}:${m.documentId}`} className="border-b border-border/60 last:border-0">
                  <td className={td}>{DOCUMENT_LABEL[m.documentType] ?? m.documentType}</td>
                  <td className={td}>{m.number}</td>
                  <td className={td}>{day(m.date)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(m.amount)}</td>
                  <td className={cn(td, 'text-right')}>
                    {canRepost && m.documentType !== 'GOODS_RECEIPT' ? (
                      <Button size="sm" variant="ghost" onClick={() => onPost({ documentType: m.documentType as RepostType, documentId: m.documentId })}>
                        Post its voucher
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-emerald-700 dark:text-emerald-300">None: every posted document dated in the books has its voucher.</p>
      )}
    </section>
  );
}

const REPOST_KIND = { POSTED_MISSING: 'Missing voucher posted', REPOSTED: 'Reposted' } as const;

/**
 * Reposting (8.2b): a document's voucher posted again with the books' current accounts, its old one reversed, both on
 * the document's date; or a missing voucher posted. A preview first shows what changes.
 */
function RepostPanel({ canRepost, picked, onPicked }: { canRepost: boolean; picked: RepostTarget | null; onPicked: (t: RepostTarget | null) => void }) {
  const [type, setType] = useState<RepostType>('INVOICE');
  const [number, setNumber] = useState('');
  const [reason, setReason] = useState('');
  const { data: preview, isFetching, isError, error } = useRepostPreview(picked);
  const historyQuery = useRepostHistory();
  const history = historyQuery.data ?? [];
  const repost = useRepost();
  const onRepost = () =>
    picked &&
    repost.mutate(
      { ...picked, reason: reason.trim() },
      {
        onSuccess: (done) => {
          toast.success(`${done.documentNumber}: ${done.kind === 'POSTED_MISSING' ? 'its voucher is posted' : 'reposted'}`);
          setReason('');
          onPicked(null);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not repost it')),
      },
    );
  return (
    <section className={section} aria-labelledby="repost-heading">
      <div>
        <h2 id="repost-heading" className="font-semibold">
          Repost a document
        </h2>
        <p className="text-xs text-muted-foreground">
          Posts a document's voucher again with the books' accounts as they are now (a mode of payment pointed at another bank, a tax template's accounts changed): the voucher that stands is reversed and a new one posted, both on the document's
          date. Invoices, receipts, supplier bills and payments, and credit notes, in rupees.
        </p>
      </div>
      <div className="m-fields flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">Document</span>
          <ChoiceSelect
            aria-label="Document type"
            className="w-44"
            value={type}
            onValueChange={(next) => setType(next as RepostType)}
            options={REPOST_TYPES.map((t) => ({ value: t, label: DOCUMENT_LABEL[t] }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-xs font-medium text-muted-foreground">Number</span>
          <Input aria-label="Document number" className="w-44" value={number} maxLength={60} placeholder="INV-00042" onChange={(e) => setNumber(e.target.value)} />
        </label>
        <Button size="sm" variant="outline" disabled={!number.trim()} onClick={() => onPicked({ documentType: type, number: number.trim() })}>
          Preview
        </Button>
      </div>
      {!picked ? null : isFetching ? (
        <p className="text-sm text-muted-foreground">Working it out…</p>
      ) : isError ? (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(error, 'Could not find that document')}
        </p>
      ) : preview ? (
        <div className="space-y-3 rounded-lg border border-border/60 p-3" data-testid="repost-preview">
          <p className="text-sm font-medium">
            {preview.document.description}, {day(preview.document.date)}
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <VoucherTable title={preview.kind === 'POSTED_MISSING' ? 'Now: no voucher' : 'Now'} lines={preview.current} testId="repost-current" />
            <VoucherTable title="Posted afresh" lines={preview.proposed} testId="repost-proposed" />
          </div>
          {preview.canRepost ? (
            canRepost ? (
              <div className="flex flex-wrap items-center gap-2">
                <Input aria-label="Why it is reposted" className="h-8 w-full text-sm sm:w-72" placeholder="Why (kept with the repost)" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                <Button size="sm" disabled={reason.trim().length < 3 || repost.isPending} onClick={onRepost}>
                  {preview.kind === 'POSTED_MISSING' ? 'Post its voucher' : 'Repost'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onPicked(null)}>
                  Close
                </Button>
              </div>
            ) : null
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="repost-problem">
              It cannot be reposted: {preview.problem}.
            </p>
          )}
        </div>
      ) : null}
      {historyQuery.isError ? <QueryErrorLine error={historyQuery.error} what="repost history" onRetry={() => void historyQuery.refetch()} /> : null}
      {history.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-xs" data-testid="repost-history">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className={th}>When</th>
                <th data-mobile-cell="title" className={th}>What</th>
                <th className={th}>Document</th>
                <th className={th}>Why</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id} className="border-t border-border/60">
                  <td className={cn(td, 'whitespace-nowrap')}>{when(h.at)}</td>
                  <td className={td}>{REPOST_KIND[h.kind]}</td>
                  <td className={td}>
                    {DOCUMENT_LABEL[h.documentType] ?? h.documentType} {h.documentNumber}, {day(h.documentDate)}
                  </td>
                  <td className={td}>{h.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function VoucherTable({ title, lines, testId }: { title: string; lines: RepostLine[]; testId: string }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      {lines.length ? (
        <table className="mt-1 w-full text-xs" data-testid={testId}>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="border-t border-border/60">
                <td className={td}>
                  {l.account.code} {l.account.name}
                  {l.party ? <span className="text-muted-foreground"> · {l.party}</span> : null}
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>{Number(l.debit) ? formatAmount(l.debit) : ''}</td>
                <td className={cn(td, 'text-right tabular-nums')}>{Number(l.credit) ? formatAmount(l.credit) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">—</p>
      )}
    </div>
  );
}

export default LedgerHealthPage;
