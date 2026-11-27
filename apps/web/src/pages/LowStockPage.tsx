import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useBulkInventoryUpload, useProducts, type Product } from '@/hooks/use-products';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { isAdminUser, isShopOnlyUser, productListShopId } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';

export type LowStockRow = {
  key: string;
  productId: string;
  productCode: string;
  description: string;
  shopId: string;
  shopNumber: string;
  shopName: string;
  currentStock: number;
  minStock: number;
  reorderQty: number | null;
  maxStock: number | null;
};

/** At or below its minimum (a minimum must be set), the rule the dashboard counts as low stock. */
export function isLowStock(row: Pick<LowStockRow, 'currentStock' | 'minStock'>): boolean {
  return row.minStock > 0 && row.currentStock <= row.minStock;
}

/** One row per product and store the product is assigned to. */
export function lowStockRows(products: Product[], shops: Array<{ id: string; shopNumber?: string; shopName?: string; name?: string }>): LowStockRow[] {
  const shopById = new Map(shops.map((shop) => [shop.id, shop]));
  const rows: LowStockRow[] = [];
  for (const product of products) {
    const seen = new Set<string>();
    for (const plant of product.plants ?? []) {
      if (!plant.isActive || seen.has(plant.shopId)) continue;
      seen.add(plant.shopId);
      const shop = shopById.get(plant.shopId);
      rows.push({
        key: `${product.id}:${plant.shopId}`,
        productId: product.id,
        productCode: product.productCode,
        description: product.description,
        shopId: plant.shopId,
        shopNumber: shop?.shopNumber ?? '',
        shopName: shop?.shopName ?? shop?.name ?? shop?.shopNumber ?? '—',
        currentStock: Number(product.stockByShop?.[plant.shopId] ?? 0),
        minStock: Number(plant.minStockLevel ?? 0),
        reorderQty: plant.reorderQty == null ? null : Number(plant.reorderQty),
        maxStock: plant.maxStockLevel == null ? null : Number(plant.maxStockLevel),
      });
    }
  }
  // Furthest below the minimum first.
  return rows.sort((a, b) => a.currentStock - a.minStock - (b.currentStock - b.minStock) || a.productCode.localeCompare(b.productCode));
}

type Draft = { minStock: string; reorderQty: string; maxStock: string };

const toDraft = (row: LowStockRow): Draft => ({
  minStock: String(row.minStock),
  reorderQty: row.reorderQty == null ? '' : String(row.reorderQty),
  maxStock: row.maxStock == null ? '' : String(row.maxStock),
});

type ReorderSuggestion = { supplier: string | null; hasPriorOrder: boolean };

/**
 * Low stock: every product at or below its minimum in each store, furthest below first. The
 * minimum, reorder quantity and maximum can be changed in place (they decide when an item
 * counts as low), and Order starts a purchase order from the reorder suggestion.
 */
export function LowStockPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const canEdit = useAuthStore((s) => hasPermission(s.user, 'product:write'));
  const isAdmin = isAdminUser(user);
  const shopLocked = isShopOnlyUser(user);
  const [plantFilter, setPlantFilter] = useState<string>(shopLocked && user?.shopId ? user.shopId : 'all');
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const { data: shops = [] } = useShops();
  const productsQuery = useProducts({ companyCatalog: true, isActive: true, limit: 500, page: 1, shopId: productListShopId(user, plantFilter) });
  const saveLevels = useBulkInventoryUpload();

  const allRows = useMemo(
    () => lowStockRows(productsQuery.data?.items ?? [], shops as Array<{ id: string; shopNumber?: string; shopName?: string }>),
    [productsQuery.data?.items, shops],
  );
  const lowCount = useMemo(() => allRows.filter((row) => (plantFilter === 'all' || row.shopId === plantFilter) && isLowStock(row)).length, [allRows, plantFilter]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allRows.filter(
      (row) =>
        (plantFilter === 'all' || row.shopId === plantFilter) &&
        (showAll || isLowStock(row)) &&
        (!term || row.productCode.toLowerCase().includes(term) || row.description.toLowerCase().includes(term)),
    );
  }, [allRows, plantFilter, search, showAll]);

  const draftFor = (row: LowStockRow) => drafts[row.key] ?? toDraft(row);
  const isDirty = (row: LowStockRow) => {
    const draft = drafts[row.key];
    if (!draft) return false;
    const base = toDraft(row);
    return draft.minStock !== base.minStock || draft.reorderQty !== base.reorderQty || draft.maxStock !== base.maxStock;
  };
  const setField = (row: LowStockRow, field: keyof Draft, value: string) =>
    setDrafts((current) => ({ ...current, [row.key]: { ...draftFor(row), [field]: value } }));
  const discard = (row: LowStockRow) =>
    setDrafts((current) => {
      const next = { ...current };
      delete next[row.key];
      return next;
    });

  const save = async (row: LowStockRow) => {
    const draft = draftFor(row);
    const minStock = Number(draft.minStock);
    const reorderQty = draft.reorderQty.trim() === '' ? undefined : Number(draft.reorderQty);
    const maxStock = draft.maxStock.trim() === '' ? undefined : Number(draft.maxStock);
    if (!Number.isFinite(minStock) || minStock < 0 || [reorderQty, maxStock].some((v) => v !== undefined && (!Number.isFinite(v) || v < 0))) {
      toast.error('Enter zero or a positive number.');
      return;
    }
    if (maxStock !== undefined && maxStock < minStock) {
      toast.error('The maximum cannot be below the minimum.');
      return;
    }
    if (!row.shopNumber) {
      toast.error('This store has no number, so its levels cannot be saved here.');
      return;
    }
    setSavingKey(row.key);
    try {
      const result = await saveLevels.mutateAsync([{ productCode: row.productCode, shopNumber: row.shopNumber, minStock, reorderQty, maxStock }]);
      if (result.errors?.length) throw new Error(result.errors[0].message);
      toast.success(`Stock levels saved for ${row.productCode} at ${row.shopName}`);
      discard(row);
      await productsQuery.refetch();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not save the stock levels'));
    } finally {
      setSavingKey(null);
    }
  };

  const order = async (row: LowStockRow) => {
    try {
      const res = await api.get(`/products/${row.productId}/reorder-suggestion`, { params: { shop_id: row.shopId } });
      const suggestion = res.data?.data as ReorderSuggestion;
      navigate('/purchase-orders/new', { state: { poPrefill: suggestion } });
      if (suggestion?.hasPriorOrder && suggestion.supplier) toast.success(`Opening a purchase order with ${suggestion.supplier}`);
      else toast.message('No earlier order for this product: pick a supplier on the order form');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not load the reorder details'));
    }
  };

  const numberCell = (row: LowStockRow, field: keyof Draft, label: string, placeholder?: string) =>
    canEdit ? (
      <Input
        type="number"
        min="0"
        step="any"
        inputMode="decimal"
        aria-label={`${label}, ${row.productCode} at ${row.shopName}`}
        className="h-9 w-24 text-right"
        value={draftFor(row)[field]}
        placeholder={placeholder}
        onChange={(event) => setField(row, field, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && isDirty(row)) void save(row);
          if (event.key === 'Escape') discard(row);
        }}
      />
    ) : (
      <span className="tabular-nums">{draftFor(row)[field] || '—'}</span>
    );

  return (
    <AppLayout active="Warehouse">
      <div className="space-y-4">
        <PageHeader
          title="Low stock"
          description="Items at or below their minimum level in each store. Change the minimum, reorder quantity or maximum to decide when an item counts as low."
        />

        <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-border bg-card p-3">
          <Input
            aria-label="Search low stock"
            placeholder="Search by name or code"
            className="h-9 w-full sm:w-64"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {isAdmin && shops.length > 0 && (
            <Select value={plantFilter} onValueChange={setPlantFilter}>
              <SelectTrigger aria-label="Store" className="h-9 w-full sm:w-52">
                <SelectValue placeholder="All stores" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All stores</SelectItem>
                {shops.map((shop) => (
                  <SelectItem key={shop.id} value={shop.id}>
                    {(shop as { shopName?: string }).shopName ?? shop.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
            <Switch checked={showAll} onCheckedChange={setShowAll} aria-label="Show all items" />
            Show all items
          </label>
          <span className="text-sm text-muted-foreground" data-testid="low-stock-count">
            {lowCount} low
          </span>
        </div>

        <div className="overflow-x-auto rounded-[10px] border border-border bg-card">
          <Table aria-label="Low stock items">
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>Store</TableHead>
                <TableHead className="text-right">In stock</TableHead>
                <TableHead className="text-right">Minimum</TableHead>
                <TableHead className="text-right">Reorder qty</TableHead>
                <TableHead className="text-right">Maximum</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {productsQuery.isLoading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={8}>
                      <Skeleton className="h-8 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-10 text-center text-sm text-muted-foreground">
                    {showAll ? 'No products match.' : 'Nothing is low on stock. Turn on Show all items to set levels for any product.'}
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => {
                  const low = isLowStock(row);
                  const dirty = isDirty(row);
                  return (
                    <TableRow key={row.key} data-testid="low-stock-row">
                      <TableCell>
                        <span className="block font-medium text-foreground">{row.productCode}</span>
                        <span className="block max-w-[260px] truncate text-xs text-muted-foreground" title={row.description}>
                          {row.description}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{row.shopName}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{row.currentStock}</TableCell>
                      <TableCell className="text-right">{numberCell(row, 'minStock', 'Minimum')}</TableCell>
                      <TableCell className="text-right">{numberCell(row, 'reorderQty', 'Reorder quantity', 'None')}</TableCell>
                      <TableCell className="text-right">{numberCell(row, 'maxStock', 'Maximum', 'None')}</TableCell>
                      <TableCell>
                        {row.currentStock <= 0 ? (
                          <Badge variant="destructive">Out of stock</Badge>
                        ) : low ? (
                          <Badge variant="warning">Low</Badge>
                        ) : (
                          <Badge variant="secondary">OK</Badge>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        {dirty ? (
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="ghost" onClick={() => discard(row)} disabled={savingKey === row.key}>
                              Cancel
                            </Button>
                            <Button size="sm" onClick={() => void save(row)} disabled={savingKey === row.key}>
                              {savingKey === row.key ? 'Saving…' : 'Save'}
                            </Button>
                          </div>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => void order(row)}>
                            Order
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </AppLayout>
  );
}

export default LowStockPage;
