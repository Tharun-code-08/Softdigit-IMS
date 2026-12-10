import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { GstCategoryDialog } from '@/components/products/GstCategoryDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tags } from '@/components/ui/icons';
import { ALLOWED_GST_RATES } from '@/hooks/compliance/use-gst';
import { useProductTax, useUpdateProductTax, type GstRateSource, type ProductTaxChange, type ProductTaxRow, type TaxPreference } from '@/hooks/compliance/use-product-tax';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/**
 * Product tax: every product's HSN code, its own GST rate and whether it is taxable, in one place for whoever does the
 * tax work. They can also be set when a product is created or edited (the product form), so nothing has to be done here.
 * A product made without an HSN code is listed under "No HSN code": e-invoices and e-way bills refuse lines without one.
 */

const selectClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

const SOURCE_LABELS: Record<GstRateSource, string> = {
  LINE: 'Set on the line',
  HSN: 'HSN rate in GST setup',
  PRODUCT: "Product's own rate",
  NONE: 'No rate',
};

const HSN_PATTERN = /^\d{4}(\d{2}){0,2}$/;

function ProductTaxLine({ row, canEdit }: { row: ProductTaxRow; canEdit: boolean }) {
  const update = useUpdateProductTax();
  const [hsn, setHsn] = useState(row.hsnCode ?? '');
  const [rate, setRate] = useState(String(row.gstRate));
  const [preference, setPreference] = useState<TaxPreference>(row.taxPreference);

  // A saved row (or a refetch) starts the line again from what is stored.
  useEffect(() => {
    setHsn(row.hsnCode ?? '');
    setRate(String(row.gstRate));
    setPreference(row.taxPreference);
  }, [row.hsnCode, row.gstRate, row.taxPreference]);

  const hsnTrimmed = hsn.trim();
  const hsnInvalid = hsnTrimmed !== '' && !HSN_PATTERN.test(hsnTrimmed);
  const change: ProductTaxChange = {};
  if (hsnTrimmed !== (row.hsnCode ?? '')) change.hsnCode = hsnTrimmed === '' ? null : hsnTrimmed;
  if (Number(rate) !== row.gstRate) change.gstRate = Number(rate);
  if (preference !== row.taxPreference) change.taxPreference = preference;
  const dirty = Object.keys(change).length > 0;

  const save = () =>
    update.mutate(
      { id: row.id, change },
      {
        onSuccess: () => toast.success(`Tax details saved for ${row.productCode}`),
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save the tax details')),
      },
    );

  return (
    <tr className="border-b border-border/60 align-top last:border-0">
      <td className="px-3 py-2">
        <span className="font-medium">{row.productCode}</span>
        <span className="block max-w-xs truncate text-xs text-muted-foreground">{row.description}</span>
      </td>
      <td className="px-3 py-2">
        <Input
          aria-label={`HSN code for ${row.productCode}`}
          className="h-9 w-28 font-mono"
          inputMode="numeric"
          maxLength={8}
          placeholder="None"
          value={hsn}
          readOnly={!canEdit}
          aria-invalid={hsnInvalid || undefined}
          onChange={(e) => setHsn(e.target.value)}
        />
        {hsnInvalid ? <span className="block text-xs text-destructive">4, 6 or 8 digits</span> : null}
      </td>
      <td className="px-3 py-2">
        <select aria-label={`GST rate for ${row.productCode}`} className={selectClass} value={rate} disabled={!canEdit} onChange={(e) => setRate(e.target.value)}>
          {[...new Set([...ALLOWED_GST_RATES, row.gstRate])].sort((a, b) => a - b).map((r) => (
            <option key={r} value={String(r)}>{r}%</option>
          ))}
        </select>
      </td>
      <td className="px-3 py-2">
        <select aria-label={`Tax preference for ${row.productCode}`} className={selectClass} value={preference} disabled={!canEdit} onChange={(e) => setPreference(e.target.value as TaxPreference)}>
          <option value="TAXABLE">Taxable</option>
          <option value="NON_TAXABLE">Non-taxable</option>
        </select>
      </td>
      <td className="px-3 py-2 text-xs">
        <span className="font-medium tabular-nums">{Number(row.effectiveGstRate)}%</span>
        <span className="block text-muted-foreground">{SOURCE_LABELS[row.gstRateSource]}</span>
      </td>
      <td className="px-3 py-2 text-right">
        {canEdit ? (
          <Button size="sm" variant={dirty ? 'default' : 'outline'} disabled={!dirty || hsnInvalid || update.isPending} onClick={save} aria-label={`Save ${row.productCode}`}>
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        ) : null}
      </td>
    </tr>
  );
}

export function ProductTaxPage() {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasPermission(user, 'compliance:write');
  const canApplyCategoryRules = hasPermission(user, 'product:write');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [missingHsn, setMissingHsn] = useState(false);
  const [page, setPage] = useState(1);
  const [gstDialogOpen, setGstDialogOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(typed); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const list = useProductTax({ search, missingHsn, page });
  const data = list.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Product tax"
        description="Each product's HSN code, GST rate and whether it is taxable, all in one list. You can also set them when you create or edit a product."
      >
        {canApplyCategoryRules ? (
          <Button type="button" variant="outline" onClick={() => setGstDialogOpen(true)}>
            <Tags className="mr-2 h-4 w-4" />
            GST by category
          </Button>
        ) : null}
      </PageHeader>
      {canApplyCategoryRules ? <GstCategoryDialog open={gstDialogOpen} onOpenChange={setGstDialogOpen} /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Search products" className="h-9 w-64" placeholder="Search code, name or HSN" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Button type="button" size="sm" variant={missingHsn ? 'default' : 'outline'} aria-pressed={missingHsn} onClick={() => { setMissingHsn((v) => !v); setPage(1); }}>
          No HSN code
          {data ? <Badge variant="secondary" className="ml-2" data-testid="missing-hsn-count">{data.summary.missingHsn}</Badge> : null}
        </Button>
      </div>

      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : list.error ? (
        <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(list.error, 'Could not load the products')}</p>
      ) : !data?.items.length ? (
        <p className="text-sm text-muted-foreground">
          {missingHsn ? 'Every product has an HSN code.' : search.trim() ? 'No product matches this search.' : 'No products yet.'}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full min-w-[56rem] text-sm" data-testid="product-tax">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Product</th>
                  <th className="px-3 py-2 font-medium">HSN code</th>
                  <th className="px-3 py-2 font-medium">Own GST rate</th>
                  <th className="px-3 py-2 font-medium">Tax preference</th>
                  <th className="px-3 py-2 font-medium">Charged on documents</th>
                  <th className="px-3 py-2"><span className="sr-only">Save</span></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => <ProductTaxLine key={row.id} row={row} canEdit={canEdit} />)}
              </tbody>
            </table>
          </div>
          {data.meta.totalPages > 1 ? (
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>Page {data.meta.page} of {data.meta.totalPages} · {data.meta.total} products</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                <Button size="sm" variant="outline" disabled={page >= data.meta.totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </span>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export default ProductTaxPage;
