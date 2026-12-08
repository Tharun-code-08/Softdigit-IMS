import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type GlAccount, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import {
  type AssetCategory,
  ASSET_STATUS_LABEL,
  type AssetStatus,
  type DepreciationMethod,
  type DisposalKind,
  type FixedAsset,
  lifeLabel,
  LINE_STATUS_LABEL,
  METHOD_LABEL,
  useActivateAsset,
  useAddUsualCategories,
  useAsset,
  useAssetBillLines,
  useAssetCategories,
  useAssetReconciliation,
  useAssets,
  useCancelAsset,
  useDeleteAsset,
  useDisposeAsset,
  useRunDepreciation,
  useSaveAsset,
  useSaveAssetCategory,
} from '@/hooks/accounting/use-assets';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { useConfirm } from '@/hooks/use-confirm';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day, money } from './banking-format';
import { BooksNotSetUp, booksNotSetUp, selectClass } from './StatementTable';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const caption = 'block text-xs font-medium text-muted-foreground';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const STATUSES: AssetStatus[] = ['DRAFT', 'ACTIVE', 'FULLY_DEPRECIATED', 'DISPOSED', 'CANCELLED'];
const METHODS: DepreciationMethod[] = ['STRAIGHT_LINE', 'WRITTEN_DOWN_VALUE'];
const failed = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));

/**
 * Fixed assets (accounting roadmap 7.1a): the asset register and its categories. An asset's cost reaches the books
 * through its supplier bill or journal; once put into use it is depreciated month by month as the Companies Act has
 * it (useful life and residual value), posted every night as each month ends.
 */
export function FixedAssetsPage() {
  const user = useAuthStore((s) => s.user);
  const canPost = hasPermission(user, 'accounting:post');
  const canConfigure = hasPermission(user, 'accounting:close');
  const canReport = hasPermission(user, 'accounting:report');
  const categoriesQuery = useAssetCategories();
  const { data: categories = [] } = categoriesQuery;
  const [status, setStatus] = useState<AssetStatus | ''>('');
  const [categoryId, setCategoryId] = useState('');
  const assetsQuery = useAssets({ status: status || undefined, categoryId: categoryId || undefined });
  const { data: assets = [], isLoading, isError } = assetsQuery;
  const run = useRunDepreciation();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [showing, setShowing] = useState<string | null>(null);
  const totals = assets.filter((a) => a.status === 'ACTIVE' || a.status === 'FULLY_DEPRECIATED').reduce((t, a) => ({ cost: t.cost + Number(a.grossCost), depreciated: t.depreciated + Number(a.accumulatedDepreciation), book: t.book + Number(a.bookValue) }), { cost: 0, depreciated: 0, book: 0 });

  const onRun = () =>
    run.mutate(undefined, {
      onSuccess: (r) => {
        if (r.failed.length) toast.error(`${r.posted} month(s) posted; ${r.failed.length} could not post: ${r.failed[0].assetNumber}, ${r.failed[0].reason}`);
        else toast.success(r.posted ? `${r.posted} month(s) of depreciation posted: ${money(r.amount)}` : 'No month has ended yet');
      },
      onError: failed('Could not post the depreciation'),
    });

  return (
    <div className="space-y-6">
      <PageHeader title="Fixed assets" description="The asset register, depreciated month by month">
        <div className="flex flex-wrap gap-2">
          {canReport ? (
            <Button variant="outline" asChild>
              <Link to="/accounting/reports/income-tax-depreciation">Income Tax depreciation</Link>
            </Button>
          ) : null}
          {canPost ? (
            <>
              <Button variant="outline" onClick={onRun} disabled={run.isPending}>
                {run.isPending ? 'Posting…' : 'Post depreciation due'}
              </Button>
              <Button onClick={() => setEditing('new')} disabled={!categories.some((c) => c.isActive)}>
                New asset
              </Button>
            </>
          ) : null}
        </div>
      </PageHeader>

      {editing ? <AssetEditorLoader id={editing === 'new' ? null : editing} categories={categories} onDone={() => setEditing(null)} /> : null}

      <section className={section} aria-labelledby="assets-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="assets-heading" className="font-semibold">
              Register
            </h2>
            <p className="text-xs text-muted-foreground">
              Entering an asset posts nothing for its cost: charge its supplier bill (or a journal) to the category’s fixed asset account. Put a draft into use to start its depreciation; each month posts on its last day.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              <span className={caption}>Category</span>
              <select aria-label="Show category" className={cn(selectClass, 'w-52')} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">All</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Show</span>
              <select aria-label="Show assets" className={cn(selectClass, 'w-44')} value={status} onChange={(e) => setStatus(e.target.value as AssetStatus | '')}>
                <option value="">All</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {ASSET_STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        {isError ? (
          booksNotSetUp(assetsQuery.error) ? (
            <BooksNotSetUp />
          ) : (
            <FormErrorBanner message={getApiErrorMessage(assetsQuery.error, 'Could not load the register.')} onRetry={() => void assetsQuery.refetch()} />
          )
        ) : isLoading ? (
          <LoadingSkeleton rows={4} cols={6} />
        ) : assets.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[64rem] text-sm" data-testid="assets-table">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Asset</th>
                  <th className={th}>Bought</th>
                  <th className={cn(th, 'text-right')}>Cost</th>
                  <th className={cn(th, 'text-right')}>Depreciated</th>
                  <th className={cn(th, 'text-right')}>Book value</th>
                  <th className={th}>Next month</th>
                  <th className={th}>Status</th>
                  <th className={th} />
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <AssetRow key={a.id} asset={a} canPost={canPost} showing={showing === a.id} onShow={() => setShowing(showing === a.id ? null : a.id)} onEdit={() => setEditing(a.id)} />
                ))}
              </tbody>
              <tfoot className="border-t border-border text-sm font-medium">
                <tr>
                  <td className={td} colSpan={2}>
                    In use
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>{money(totals.cost)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{money(totals.depreciated)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{money(totals.book)}</td>
                  <td className={td} colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{categories.length ? 'No assets here yet.' : 'Add categories below first, then enter assets.'}</p>
        )}
        {showing ? <AssetSchedule id={showing} /> : null}
      </section>

      <ReconciliationSection />
      {categoriesQuery.isError ? (
        <QueryErrorLine error={categoriesQuery.error} what="asset categories" onRetry={() => void categoriesQuery.refetch()} />
      ) : (
        <CategoriesSection categories={categories} canConfigure={canConfigure} />
      )}
    </div>
  );
}

function AssetRow({ asset: a, canPost, showing, onShow, onEdit }: { asset: FixedAsset; canPost: boolean; showing: boolean; onShow: () => void; onEdit: () => void }) {
  const activate = useActivateAsset();
  const cancel = useCancelAsset();
  const remove = useDeleteAsset();
  const { confirm, confirmDialog } = useConfirm();
  const onDelete = async () => {
    if (!(await confirm({ title: `Delete the draft ${a.assetNumber}?`, description: `${a.name} is removed from the register.`, confirmLabel: 'Delete draft', variant: 'destructive' }))) return;
    remove.mutate(a.id, { onSuccess: () => toast.success('Draft deleted'), onError: failed('Could not delete the draft') });
  };
  const [cancelling, setCancelling] = useState(false);
  const [disposing, setDisposing] = useState(false);
  const [reason, setReason] = useState('');
  const inUse = a.status === 'ACTIVE' || a.status === 'FULLY_DEPRECIATED';
  return (
    <>
    <tr className={cn('border-b border-border/60 align-top last:border-0', (a.status === 'CANCELLED' || a.status === 'DISPOSED') && 'text-muted-foreground')}>
      <td className={td}>
        <span className="font-medium">
          {a.assetNumber} {a.name}
        </span>
        <p className="text-xs text-muted-foreground">
          {a.category.name} · {a.shop.shopName} · {METHOD_LABEL[a.method]}
          {a.wdvRatePercent ? ` ${a.wdvRatePercent}% a year` : ''}, {lifeLabel(a.usefulLifeMonths)}
          {a.bill ? ` · bill ${a.bill.billNumber}` : ''}
        </p>
        {a.cancelReason ? <p className="text-xs">Cancelled: {a.cancelReason}</p> : null}
        {a.disposal ? (
          <p className="text-xs" data-testid={`disposal-${a.assetNumber}`}>
            {a.disposal.kind === 'SALE' ? `Sold on ${day(a.disposal.date)} for ${money(a.disposal.proceeds)}` : `Scrapped on ${day(a.disposal.date)}`}:{' '}
            {Number(a.disposal.gainLoss) === 0 ? 'at its book value' : Number(a.disposal.gainLoss) > 0 ? `a gain of ${money(a.disposal.gainLoss)}` : `a loss of ${money(Math.abs(Number(a.disposal.gainLoss)))}`}
            {a.disposal.remarks ? ` (${a.disposal.remarks})` : ''}
          </p>
        ) : null}
      </td>
      <td className={cn(td, 'whitespace-nowrap')}>{day(a.purchaseDate)}</td>
      <td className={cn(td, 'text-right tabular-nums')}>{money(a.grossCost)}</td>
      <td className={cn(td, 'text-right tabular-nums')}>{money(a.accumulatedDepreciation)}</td>
      <td className={cn(td, 'text-right tabular-nums')}>{money(a.bookValue)}</td>
      <td className={cn(td, 'text-xs')}>
        {a.next ? (
          <>
            {money(a.next.amount)} on {day(a.next.periodEnd)}
            {a.next.note ? <p className="text-destructive">{a.next.note}</p> : null}
          </>
        ) : (
          '—'
        )}
      </td>
      <td className={td}>{ASSET_STATUS_LABEL[a.status]}</td>
      <td className={cn(td, 'text-right')}>
        <div className="flex flex-wrap justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={onShow}>
            {showing ? 'Hide months' : 'Months'}
          </Button>
          {canPost && a.status === 'DRAFT' ? (
            <>
              <Button aria-label={`Edit ${a.assetNumber}`} size="sm" variant="ghost" onClick={onEdit}>
                Edit
              </Button>
              <Button aria-label={`Put into use: ${a.assetNumber}`} size="sm" disabled={activate.isPending} onClick={() => activate.mutate(a.id, { onSuccess: () => toast.success(`${a.assetNumber} is in use: its depreciation is scheduled`), onError: failed('Could not put the asset into use') })}>
                Put into use
              </Button>
              <Button aria-label={`Delete ${a.assetNumber}`} size="sm" variant="ghost" disabled={remove.isPending} onClick={() => void onDelete()}>
                Delete
              </Button>
              {confirmDialog}
            </>
          ) : null}
          {canPost && inUse && !cancelling && !disposing ? (
            <>
              <Button aria-label={`Dispose ${a.assetNumber}`} size="sm" variant="ghost" onClick={() => setDisposing(true)}>
                Dispose
              </Button>
              <Button aria-label={`Cancel ${a.assetNumber}`} size="sm" variant="ghost" onClick={() => setCancelling(true)}>
                Cancel
              </Button>
            </>
          ) : null}
        </div>
        {cancelling ? (
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            <Input aria-label="Why cancel" className="w-56" placeholder="Why it is cancelled" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            <Button
              size="sm"
              variant="destructive"
              disabled={!reason.trim() || cancel.isPending}
              onClick={() =>
                cancel.mutate(
                  { id: a.id, reason: reason.trim() },
                  {
                    onSuccess: () => {
                      toast.success(`${a.assetNumber} cancelled; its depreciation is reversed`);
                      setCancelling(false);
                    },
                    onError: failed('Could not cancel the asset'),
                  },
                )
              }
            >
              Cancel asset
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
          </div>
        ) : null}
      </td>
    </tr>
    {disposing ? (
      <tr className="border-b border-border/60 bg-muted/30">
        <td colSpan={8} className="p-3">
          <DisposeForm asset={a} onDone={() => setDisposing(false)} />
        </td>
      </tr>
    ) : null}
    </>
  );
}

/** Selling or scrapping an asset in use: the day, what it fetched and where the money came in. */
function DisposeForm({ asset: a, onDone }: { asset: FixedAsset; onDone: () => void }) {
  const dispose = useDisposeAsset();
  const { data: chart = [] } = useGlAccounts();
  const moneyAccounts = useMemo(() => chart.filter((x: GlAccount) => !x.isGroup && x.isActive && !x.isFrozen && (x.accountType === 'BANK' || x.accountType === 'CASH')).sort((x, y) => x.code.localeCompare(y.code)), [chart]);
  const [date, setDate] = useState(() => localDateString());
  const [kind, setKind] = useState<DisposalKind>('SALE');
  const [proceeds, setProceeds] = useState('');
  const [accountId, setAccountId] = useState('');
  const [remarks, setRemarks] = useState('');
  const sale = kind === 'SALE';
  const fetched = sale ? Number(proceeds) || 0 : 0;
  const valid = Boolean(date) && (!sale || (proceeds !== '' && (fetched === 0 || Boolean(accountId))));
  // Before the depreciation still to be charged up to the day, so a little high.
  const roughly = fetched - Number(a.bookValue);

  const onDispose = () =>
    dispose.mutate(
      { id: a.id, input: { disposalDate: date, kind, proceeds: sale ? fetched : undefined, accountId: sale && fetched > 0 ? accountId : undefined, remarks: remarks.trim() || undefined } },
      {
        onSuccess: (done) => {
          const gain = Number(done.disposal?.gainLoss ?? 0);
          toast.success(`${a.assetNumber} ${sale ? 'sold' : 'scrapped'}: ${gain === 0 ? 'at its book value' : gain > 0 ? `a gain of ${money(gain)}` : `a loss of ${money(Math.abs(gain))}`}`);
          onDone();
        },
        onError: failed('Could not dispose of the asset'),
      },
    );

  return (
    <div className="space-y-3" data-testid="dispose-form">
      <p className="text-sm font-medium">
        Dispose of {a.assetNumber} {a.name} (book value {money(a.bookValue)})
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>On</span>
          <Input aria-label="Disposal date" type="date" className="w-40" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>How</span>
          <select aria-label="Disposal kind" className={cn(selectClass, 'w-32')} value={kind} onChange={(e) => setKind(e.target.value as DisposalKind)}>
            <option value="SALE">Sold</option>
            <option value="SCRAP">Scrapped</option>
          </select>
        </label>
        {sale ? (
          <>
            <label className="space-y-1 text-sm">
              <span className={caption}>Sold for</span>
              <Input aria-label="Disposal proceeds" inputMode="decimal" className="w-36" value={proceeds} onChange={(e) => setProceeds(e.target.value.replace(/[^0-9.]/g, ''))} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Received into</span>
              <select aria-label="Received into" className={cn(selectClass, 'w-56')} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Choose cash or bank…</option>
                {moneyAccounts.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.code} {x.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
        <label className="space-y-1 text-sm">
          <span className={caption}>Remarks (optional)</span>
          <Input aria-label="Disposal remarks" className="w-56" value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>
      <p className="text-xs text-muted-foreground" data-testid="dispose-outcome">
        Depreciation is charged up to the day, then its cost and depreciation leave the books.{' '}
        {sale && proceeds === '' ? '' : roughly >= 0 ? `About ${money(roughly)} of gain, or a little more.` : `About ${money(Math.abs(roughly))} of loss, or a little less.`} This cannot be undone here.
      </p>
      <div className="flex gap-2">
        <Button size="sm" variant="destructive" disabled={!valid || dispose.isPending} onClick={onDispose}>
          {dispose.isPending ? 'Disposing…' : sale ? 'Sell asset' : 'Scrap asset'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Keep it
        </Button>
      </div>
    </div>
  );
}

/** An asset's depreciation month by month (for a draft, as it would be). */
function AssetSchedule({ id }: { id: string }) {
  const assetQuery = useAsset(id);
  const { data, isLoading } = assetQuery;
  if (assetQuery.isError) return <QueryErrorLine error={assetQuery.error} what="depreciation months" onRetry={() => void assetQuery.refetch()} />;
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Loading the months…</p>;
  let running = Number(data.openingAccumulatedDepreciation);
  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3" data-testid="asset-schedule">
      <p className="text-sm font-medium">
        {data.assetNumber} {data.name}: {money(data.grossCost)} down to {money(data.residualValue)} from {day(data.depreciationStartDate)} to {day(data.depreciationEndDate)}
        {data.status === 'DRAFT' ? ' (as it would be: not in use yet)' : ''}
      </p>
      {data.schedule.length ? (
        <div className="max-h-80 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-card text-left text-muted-foreground">
              <tr>
                <th className={th}>Month</th>
                <th className={cn(th, 'text-right')}>Depreciation</th>
                <th className={cn(th, 'text-right')}>Book value after</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.schedule.map((line) => {
                if (line.status === 'PENDING' || line.status === 'POSTED') running += Number(line.amount);
                return (
                  <tr key={line.periodStart} className="border-t border-border/60">
                    <td className={cn(td, 'whitespace-nowrap')}>
                      {day(line.periodStart)} – {day(line.periodEnd)}
                    </td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(line.amount)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(Number(data.grossCost) - running)}</td>
                    <td className={td}>
                      {LINE_STATUS_LABEL[line.status]}
                      {line.note ? <span className="ml-2 text-destructive">{line.note}</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Nothing to depreciate: it is carried at its residual value.</p>
      )}
    </div>
  );
}

function AssetEditorLoader({ id, categories, onDone }: { id: string | null; categories: AssetCategory[]; onDone: () => void }) {
  const assetQuery = useAsset(id);
  const { data, isLoading } = assetQuery;
  if (id && assetQuery.isError) return <QueryErrorLine error={assetQuery.error} what="asset" onRetry={() => void assetQuery.refetch()} />;
  if (id && (isLoading || !data)) return <p className="text-sm text-muted-foreground">Loading the asset…</p>;
  return <AssetEditor key={id ?? 'new'} asset={id ? (data ?? null) : null} categories={categories} onDone={onDone} />;
}

function AssetEditor({ asset, categories, onDone }: { asset: FixedAsset | null; categories: AssetCategory[]; onDone: () => void }) {
  const save = useSaveAsset();
  const { data: shops = [] } = useShops();
  const [name, setName] = useState(asset?.name ?? '');
  const [categoryId, setCategoryId] = useState(asset?.category.id ?? '');
  const [shopId, setShopId] = useState(asset?.shop.id ?? '');
  const [purchaseDate, setPurchaseDate] = useState(asset?.purchaseDate ?? '');
  const [grossCost, setGrossCost] = useState(asset ? String(Number(asset.grossCost)) : '');
  const [residualValue, setResidualValue] = useState(asset ? String(Number(asset.residualValue)) : '');
  const [method, setMethod] = useState<DepreciationMethod | ''>(asset?.method ?? '');
  const [lifeMonths, setLifeMonths] = useState(asset ? String(asset.usefulLifeMonths) : '');
  const [startDate, setStartDate] = useState(asset?.depreciationStartDate ?? '');
  const [opening, setOpening] = useState(asset && Number(asset.openingAccumulatedDepreciation) ? String(Number(asset.openingAccumulatedDepreciation)) : '');
  const [billItemId, setBillItemId] = useState(asset?.bill?.itemId ?? '');
  const [taxWdv, setTaxWdv] = useState(asset?.incomeTaxOpeningWdv ? String(Number(asset.incomeTaxOpeningWdv)) : '');
  const [remarks, setRemarks] = useState(asset?.remarks ?? '');
  const category = categories.find((c) => c.id === categoryId);
  const { data: billLines = [] } = useAssetBillLines(categoryId);
  const number = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value.replace(/[^0-9.]/g, ''));

  const problem = !name.trim()
    ? 'Give it a name.'
    : !categoryId
      ? 'Choose its category.'
      : !shopId
        ? 'Choose the shop that uses it.'
        : !purchaseDate
          ? 'Give the day it was bought.'
          : !(Number(grossCost) > 0)
            ? 'Give what it cost.'
            : startDate && startDate < purchaseDate
              ? 'It cannot be depreciated from before it was bought.'
              : null;

  const onPickBillLine = (id: string) => {
    setBillItemId(id);
    const line = billLines.find((l) => l.id === id);
    if (!line) return;
    // The bill line gives the cost, the day bought and the shop, unless already typed.
    if (!grossCost) setGrossCost(String(Number(line.cost)));
    if (!purchaseDate) setPurchaseDate(line.billDate);
    if (!shopId) setShopId(line.shopId);
    if (!name.trim() && line.description) setName(line.description);
  };

  const onSave = () =>
    save.mutate(
      {
        id: asset?.id,
        input: {
          name: name.trim(),
          categoryId,
          shopId,
          purchaseDate,
          grossCost: Number(grossCost),
          residualValue: residualValue === '' ? undefined : Number(residualValue),
          method: method || undefined,
          usefulLifeMonths: lifeMonths === '' ? undefined : Number(lifeMonths),
          depreciationStartDate: startDate || undefined,
          openingAccumulatedDepreciation: opening === '' ? undefined : Number(opening),
          supplierBillItemId: billItemId || null,
          incomeTaxOpeningWdv: taxWdv === '' ? null : Number(taxWdv),
          remarks: remarks.trim() || undefined,
        },
      },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.assetNumber} saved as a draft: put it into use to start its depreciation`);
          onDone();
        },
        onError: failed('Could not save the asset'),
      },
    );

  return (
    <section className={section} aria-label={asset ? `Edit ${asset.assetNumber}` : 'New asset'} data-testid="asset-editor">
      <h2 className="font-semibold">{asset ? `Edit ${asset.assetNumber}` : 'New asset'}</h2>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Name</span>
          <Input aria-label="Asset name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Category</span>
          <select aria-label="Asset category" className={cn(selectClass, 'w-full')} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Choose…</option>
            {categories
              .filter((c) => c.isActive || c.id === categoryId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Used by</span>
          <select aria-label="Asset shop" className={cn(selectClass, 'w-full')} value={shopId} onChange={(e) => setShopId(e.target.value)}>
            <option value="">Choose a shop…</option>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shopName}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Bought on bill (optional)</span>
          <select aria-label="Bill line" className={cn(selectClass, 'w-full')} value={billItemId} disabled={!categoryId} onChange={(e) => onPickBillLine(e.target.value)}>
            <option value="">{categoryId ? (billLines.length ? 'Not linked' : `No bill line is charged to ${category?.assetAccount.name ?? 'its account'}`) : 'Choose the category first'}</option>
            {billLines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.billNumber} · {l.supplierName} · {l.description ?? 'line'} · {money(l.cost)}
                {l.assets ? ` · ${l.assets} asset(s) already` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Bought on</span>
          <Input aria-label="Purchase date" type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Cost</span>
          <Input aria-label="Asset cost" inputMode="decimal" value={grossCost} onChange={number(setGrossCost)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Method</span>
          <select aria-label="Depreciation method" className={cn(selectClass, 'w-full')} value={method} onChange={(e) => setMethod(e.target.value as DepreciationMethod | '')}>
            <option value="">{category ? `As the category: ${METHOD_LABEL[category.method]}` : 'As the category'}</option>
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Useful life left, months</span>
          <Input aria-label="Useful life months" inputMode="numeric" value={lifeMonths} placeholder={category ? `${category.usefulLifeMonths} (${lifeLabel(category.usefulLifeMonths)})` : ''} onChange={(e) => setLifeMonths(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Residual value</span>
          <Input
            aria-label="Residual value"
            inputMode="decimal"
            value={residualValue}
            placeholder={category && Number(grossCost) > 0 ? `${money((Number(grossCost) * Number(category.residualPercent)) / 100)} (${Number(category.residualPercent)}%)` : ''}
            onChange={number(setResidualValue)}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Depreciate from</span>
          <Input aria-label="Depreciation start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Depreciation already charged</span>
          <Input aria-label="Depreciation already charged" inputMode="decimal" value={opening} placeholder="0.00" onChange={number(setOpening)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Income Tax value brought forward</span>
          <Input aria-label="Income Tax value brought forward" inputMode="decimal" value={taxWdv} placeholder="Its book value then" onChange={number(setTaxWdv)} />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Remarks (optional)</span>
          <Input aria-label="Asset remarks" value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        Left blank, it is depreciated from the day it was bought. For an asset older than the books, depreciate it from the day the books start, give the life it has left, and enter what was charged before as depreciation already charged. Its Income Tax value brought forward is only for the Income Tax depreciation report.
      </p>
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="asset-problem">
          {problem}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button onClick={onSave} disabled={problem !== null || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save draft'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </section>
  );
}

/** The register against the ledger, per account. */
function ReconciliationSection() {
  const reconQuery = useAssetReconciliation();
  const { data: rows = [] } = reconQuery;
  if (reconQuery.isError && !booksNotSetUp(reconQuery.error)) return <QueryErrorLine error={reconQuery.error} what="register-against-books check" onRetry={() => void reconQuery.refetch()} />;
  if (!rows.length) return null;
  const off = rows.filter((r) => Number(r.difference) !== 0).length;
  return (
    <section className={section} aria-labelledby="asset-recon-heading">
      <div>
        <h2 id="asset-recon-heading" className="font-semibold">
          Register against the books
        </h2>
        <p className={cn('text-xs', off ? 'text-destructive' : 'text-muted-foreground')}>
          {off
            ? `${off} account(s) differ: an asset’s cost may not be in the books yet (its bill, a journal, or an opening balance), or a cost was posted without its asset.`
            : 'The assets in use agree with the fixed asset and accumulated depreciation accounts.'}
        </p>
      </div>
      <table className="w-full max-w-3xl text-sm" data-testid="asset-reconciliation">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className={th}>Account</th>
            <th className={th}>What</th>
            <th className={cn(th, 'text-right')}>Register</th>
            <th className={cn(th, 'text-right')}>Books</th>
            <th className={cn(th, 'text-right')}>Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.kind}-${r.account.id}`} className={cn('border-b border-border/60 last:border-0', Number(r.difference) !== 0 && 'text-destructive')}>
              <td className={td}>
                {r.account.code} {r.account.name}
              </td>
              <td className={td}>{r.kind === 'COST' ? 'Cost' : 'Depreciation'}</td>
              <td className={cn(td, 'text-right tabular-nums')}>{money(r.register)}</td>
              <td className={cn(td, 'text-right tabular-nums')}>{money(r.ledger)}</td>
              <td className={cn(td, 'text-right tabular-nums')}>{money(r.difference)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function CategoriesSection({ categories, canConfigure }: { categories: AssetCategory[]; canConfigure: boolean }) {
  const addUsual = useAddUsualCategories();
  const [editing, setEditing] = useState<AssetCategory | 'new' | null>(null);
  return (
    <section className={section} aria-labelledby="asset-categories-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="asset-categories-heading" className="font-semibold">
            Categories
          </h2>
          <p className="text-xs text-muted-foreground">The accounts a kind of asset sits in and is depreciated through, and the method, life and residual value its assets start with.</p>
        </div>
        {canConfigure ? (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={addUsual.isPending}
              onClick={() => addUsual.mutate(undefined, { onSuccess: (r) => toast.success(r.added ? `Added ${r.added} categories` : 'You already have the usual categories'), onError: failed('Could not add the categories') })}
            >
              Add the usual categories
            </Button>
            <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
              New category
            </Button>
          </div>
        ) : null}
      </div>
      {editing ? <CategoryEditor category={editing === 'new' ? null : editing} onDone={() => setEditing(null)} /> : null}
      {categories.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-sm" data-testid="asset-categories-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Category</th>
                <th className={th}>Asset account</th>
                <th className={th}>Depreciation</th>
                <th className={th}>Method</th>
                <th className={th}>Life</th>
                <th className={cn(th, 'text-right')}>Residual</th>
                <th className={cn(th, 'text-right')}>Income Tax</th>
                <th className={cn(th, 'text-right')}>Assets</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => (
                <tr key={c.id} className={cn('border-b border-border/60 last:border-0', !c.isActive && 'text-muted-foreground')}>
                  <td className={cn(td, 'font-medium')}>
                    {c.name}
                    {!c.isActive ? <span className="ml-2 text-xs font-normal">(not in use)</span> : null}
                  </td>
                  <td className={td}>
                    {c.assetAccount.code} {c.assetAccount.name}
                  </td>
                  <td className={cn(td, 'text-xs')}>
                    {c.depreciationAccount.code} {c.depreciationAccount.name} / {c.accumulatedDepreciationAccount.code} {c.accumulatedDepreciationAccount.name}
                  </td>
                  <td className={td}>{METHOD_LABEL[c.method]}</td>
                  <td className={td}>{lifeLabel(c.usefulLifeMonths)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{Number(c.residualPercent)}%</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{c.incomeTaxRate ? `${Number(c.incomeTaxRate)}%` : '—'}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{c.assets}</td>
                  <td className={cn(td, 'text-right')}>
                    {canConfigure ? (
                      <Button aria-label={`Edit ${c.name}`} size="sm" variant="ghost" onClick={() => setEditing(c)}>
                        Edit
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No categories yet.</p>
      )}
    </section>
  );
}

function CategoryEditor({ category, onDone }: { category: AssetCategory | null; onDone: () => void }) {
  const save = useSaveAssetCategory();
  const { data: chart = [] } = useGlAccounts();
  const postable = useMemo(() => chart.filter((a: GlAccount) => !a.isGroup && a.isActive).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })), [chart]);
  const [name, setName] = useState(category?.name ?? '');
  const [assetAccountId, setAssetAccountId] = useState(category?.assetAccount.id ?? '');
  const [accumulatedId, setAccumulatedId] = useState(category?.accumulatedDepreciationAccount.id ?? postable.find((a) => a.accountType === 'ACCUMULATED_DEPRECIATION')?.id ?? '');
  const [expenseId, setExpenseId] = useState(category?.depreciationAccount.id ?? postable.find((a) => a.accountType === 'DEPRECIATION')?.id ?? '');
  const [method, setMethod] = useState<DepreciationMethod>(category?.method ?? 'STRAIGHT_LINE');
  const [lifeMonths, setLifeMonths] = useState(category ? String(category.usefulLifeMonths) : '');
  const [residualPercent, setResidualPercent] = useState(category ? String(Number(category.residualPercent)) : '5');
  const [taxRate, setTaxRate] = useState(category?.incomeTaxRate ? String(Number(category.incomeTaxRate)) : '');
  const [isActive, setIsActive] = useState(category?.isActive ?? true);
  const valid = name.trim().length > 0 && assetAccountId && accumulatedId && expenseId && Number(lifeMonths) >= 1 && residualPercent !== '';
  const options = (accounts: GlAccount[]) =>
    accounts.map((a) => (
      <option key={a.id} value={a.id}>
        {a.code} {a.name}
      </option>
    ));

  const onSave = () =>
    save.mutate(
      {
        id: category?.id,
        input: {
          name: name.trim(),
          assetAccountId,
          accumulatedDepreciationAccountId: accumulatedId,
          depreciationAccountId: expenseId,
          method,
          usefulLifeMonths: Number(lifeMonths),
          residualPercent: Number(residualPercent),
          incomeTaxRate: taxRate === '' ? null : Number(taxRate),
          isActive,
        },
      },
      {
        onSuccess: () => {
          toast.success(category ? 'Category saved' : 'Category added');
          onDone();
        },
        onError: failed('Could not save the category'),
      },
    );

  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3" data-testid="asset-category-editor">
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Category name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Fixed asset account</span>
          <select aria-label="Fixed asset account" className={cn(selectClass, 'w-full')} value={assetAccountId} onChange={(e) => setAssetAccountId(e.target.value)}>
            <option value="">Choose…</option>
            {options(postable.filter((a) => a.accountType === 'FIXED_ASSET'))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Accumulated depreciation</span>
          <select aria-label="Accumulated depreciation account" className={cn(selectClass, 'w-full')} value={accumulatedId} onChange={(e) => setAccumulatedId(e.target.value)}>
            <option value="">Choose…</option>
            {options(postable.filter((a) => a.accountType === 'ACCUMULATED_DEPRECIATION'))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Depreciation expense</span>
          <select aria-label="Depreciation expense account" className={cn(selectClass, 'w-full')} value={expenseId} onChange={(e) => setExpenseId(e.target.value)}>
            <option value="">Choose…</option>
            {options(postable.filter((a) => a.rootType === 'EXPENSE'))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Method</span>
          <select aria-label="Category method" className={cn(selectClass, 'w-full')} value={method} onChange={(e) => setMethod(e.target.value as DepreciationMethod)}>
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Useful life, months{Number(lifeMonths) >= 12 ? ` (${lifeLabel(Number(lifeMonths))})` : ''}</span>
          <Input aria-label="Category life months" inputMode="numeric" value={lifeMonths} onChange={(e) => setLifeMonths(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Residual value, % of cost</span>
          <Input aria-label="Category residual percent" inputMode="decimal" value={residualPercent} onChange={(e) => setResidualPercent(e.target.value.replace(/[^0-9.]/g, ''))} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Income Tax rate, % (report only)</span>
          <Input aria-label="Category Income Tax rate" inputMode="decimal" value={taxRate} onChange={(e) => setTaxRate(e.target.value.replace(/[^0-9.]/g, ''))} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
          In use
        </label>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={onSave} disabled={!valid || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save category'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}

export default FixedAssetsPage;
