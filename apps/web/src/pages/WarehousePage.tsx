import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Download,
  PackageCheck,
  TrendingDown,
  Upload,
} from '@/components/ui/icons';

import { formatRegionalDate } from '@/lib/format-money';
import { getRegionalFormat } from '@/lib/regional-format';
import { AppLayout } from '@/components/AppLayout';
import { ColumnFilter } from '@/components/shared/column-filter';
import { PageHeader } from '@/components/shared/page-header';
import { DataTablePagination } from '@/components/shared/data-table-pagination';
import { StockBillsDownload } from '@/components/stock/StockBillsDownload';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useRunAlertChecks } from '@/hooks/use-alerts';
import {
  useBulkInventoryUpload,
  useProducts,
  type BulkInventoryRow,
  type Product,
} from '@/hooks/use-products';
import { useGoodsReceipts } from '@/hooks/use-goods-receipts';
import { useShops } from '@/hooks/use-shops';
import { useModuleUsable } from '@/hooks/use-module-config';
import { hasPermission } from '@/lib/permissions';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { buildWarehouseExpiryMap, useWarehouseInventory } from '@/hooks/use-warehouse-inventory';
import { downloadCsv, parseCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { isAdminUser, isShopOnlyUser, productListShopId } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { useIsPhoneScreen } from '@/hooks/use-is-phone-screen';
import { checkExportAllowed } from '@/lib/export-gate';
import { rowOpenProps } from '@/lib/row-open';



const TEMPLATE_HEADERS = [
  'product_code',
  'shop_number',
  'storage_location_code',
  'min_stock',
  'max_stock',
  'reorder_qty',
];

/** Expiry is a calendar date: format it in UTC so no time zone shifts the day. */
function formatExpiryDate(value: string | null | undefined): string {
  const datePart = value ? String(value).split('T')[0] : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return value || '—';
  return formatRegionalDate(`${datePart}T00:00:00Z`, { locale: getRegionalFormat().locale, timeZone: 'UTC', dateStyle: 'medium' });
}

const DEFAULT_LOCATION_FILTER = '__default__';

type StockRow = {
  key: string;
  productId: string;
  sku: string;
  productName: string;
  shopId: string;
  storageLocationId: string;
  plant: string;
  location: string;
  currentStock: number;
  minStock: number;
  maxStock: number | null;
  /** False for a store assignment that was switched off (kept for history). */
  active: boolean;
};

export type StockOverviewCounts = {
  totalProducts: number;
  productsInStock: number;
  productsAtZero: number;
  totalUnits: number;
  lowStock: number;
};

/**
 * Tile numbers for the rows in view (all plants, one plant, or one location). Products are
 * counted once however many stores hold them: a product is in stock when the stores in view
 * hold some of it. Low stock counts each product-store pair at or below that store's own
 * minimum, the same rule as the Products page.
 */
export function stockOverviewCounts(rows: Array<Pick<StockRow, 'productId' | 'shopId' | 'currentStock' | 'minStock' | 'active'>>): StockOverviewCounts {
  // One entry per product and store: a store can list a product under several locations.
  const slots = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const key = `${row.productId}:${row.shopId}`;
    const seen = slots.get(key);
    if (!seen || (!seen.active && row.active)) slots.set(key, row);
  }
  const unitsByProduct = new Map<string, number>();
  let totalUnits = 0;
  let lowStock = 0;
  for (const slot of slots.values()) {
    const units = Math.max(0, slot.currentStock);
    unitsByProduct.set(slot.productId, (unitsByProduct.get(slot.productId) ?? 0) + units);
    totalUnits += units;
    if (slot.active && slot.minStock > 0 && slot.currentStock <= slot.minStock) lowStock += 1;
  }
  const inStock = [...unitsByProduct.values()].filter((units) => units > 0).length;
  return {
    totalProducts: unitsByProduct.size,
    productsInStock: inStock,
    productsAtZero: unitsByProduct.size - inStock,
    totalUnits,
    lowStock,
  };
}

function flattenStockRows(
  products: Product[],
  shopNameById: Map<string, string>,
): StockRow[] {
  const rows: StockRow[] = [];
  for (const product of products) {
    const seenShopIds = new Set<string>();

    if (!product.plants?.length) {
      const stockByShop = product.stockByShop ?? {};
      const shopIds = Object.keys(stockByShop);
      if (shopIds.length === 0) {
        rows.push({
          key: `${product.id}-none`,
          productId: product.id,
          sku: product.productCode,
          productName: product.description,
          shopId: '',
          storageLocationId: '',
          plant: '-',
          location: 'DEFAULT',
          currentStock: Number(product.currentStock ?? product.totalStock ?? 0),
          minStock: 0,
          maxStock: null,
          active: true,
        });
        continue;
      }
      for (const shopId of shopIds) {
        seenShopIds.add(shopId);
        rows.push({
          key: `${product.id}-${shopId}-ledger`,
          productId: product.id,
          sku: product.productCode,
          productName: product.description,
          shopId,
          storageLocationId: '',
          plant: shopNameById.get(shopId) ?? '-',
          location: 'DEFAULT',
          currentStock: Number(stockByShop[shopId] ?? 0),
          minStock: 0,
          maxStock: null,
          active: true,
        });
      }
      continue;
    }

    for (const plant of product.plants) {
      seenShopIds.add(plant.shopId);
      const currentStock = Number(product.stockByShop?.[plant.shopId] ?? 0);
      rows.push({
        key: `${product.id}-${plant.shopId}-${plant.id ?? plant.storageLocationId ?? 'x'}`,
        productId: product.id,
        sku: product.productCode,
        productName: product.description,
        shopId: plant.shopId,
        storageLocationId: plant.storageLocationId ?? '',
        plant: shopNameById.get(plant.shopId) ?? '-',
        location: plant.storageLocation?.name || plant.storageLocation?.code || 'DEFAULT',
        currentStock,
        minStock: Number(plant.minStockLevel ?? 0),
        maxStock: plant.maxStockLevel == null ? null : Number(plant.maxStockLevel),
        active: plant.isActive !== false,
      });
    }

    for (const [shopId, qty] of Object.entries(product.stockByShop ?? {})) {
      if (seenShopIds.has(shopId)) continue;
      rows.push({
        key: `${product.id}-${shopId}-ledger`,
        productId: product.id,
        sku: product.productCode,
        productName: product.description,
        shopId,
        storageLocationId: '',
        plant: shopNameById.get(shopId) ?? '-',
        location: 'DEFAULT',
        currentStock: Number(qty ?? 0),
        minStock: 0,
        maxStock: null,
        active: true,
      });
    }
  }
  return rows;
}

function stockBadgeVariant(row: StockRow): {
  variant: 'destructive' | 'warning' | 'secondary';
  label: string;
} {
  if (row.currentStock <= 0) return { variant: 'destructive', label: String(row.currentStock) };
  if (row.minStock > 0 && row.currentStock < row.minStock) {
    return { variant: 'warning', label: String(row.currentStock) };
  }
  return { variant: 'secondary', label: String(row.currentStock) };
}

/** A summary tile in the same style and size as the Products page's. */
function KpiCard({
  title,
  value,
  hint,
  accent,
  icon: Icon,
  onClick,
  selected,
}: {
  title: string;
  value: string | number;
  hint?: string;
  accent: 'blue' | 'green' | 'amber';
  icon: React.ElementType;
  onClick?: () => void;
  /** The table is showing this tile's rows. */
  selected?: boolean;
}) {
  const clickable = onClick
    ? {
        role: 'button',
        tabIndex: 0,
        'aria-pressed': selected ?? false,
        onClick,
        onKeyDown: (event: React.KeyboardEvent) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onClick();
          }
        },
      }
    : {};
  const bar = { blue: 'bg-primary', green: 'bg-emerald-500', amber: 'bg-orange-500' }[accent];
  const iconColor = {
    blue: 'text-primary',
    green: 'text-emerald-600 dark:text-emerald-400',
    amber: 'text-orange-600 dark:text-orange-400',
  }[accent];
  return (
    // Same height as the Products tiles: the hint shows on hover.
    <Card
      interactive
      title={hint}
      {...clickable}
      className={`m-kpi group overflow-hidden border-border bg-card shadow-xs transition-shadow duration-300 hover:shadow-lg${onClick ? ' cursor-pointer' : ''}${selected ? ' ring-2 ring-emerald-500/60' : ''}`}
    >
      <CardContent className="flex items-center gap-2.5 p-2.5 sm:gap-3.5 sm:p-4">
        <span className={`h-8 w-1.5 shrink-0 rounded-full sm:h-11 ${bar}`} aria-hidden />
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted ring-1 ring-border transition-transform duration-300 group-hover:scale-105 sm:h-11 sm:w-11 sm:rounded-xl">
          <Icon className={`h-4 w-4 sm:h-5 sm:w-5 ${iconColor}`} />
        </span>
        <div className="min-w-0">
          <p className="text-lg font-bold tabular-nums leading-tight tracking-tight text-foreground sm:text-2xl">{value}</p>
          <p className="mt-0.5 truncate text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground sm:text-[11px]">{title}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function extractProductRows(raw: unknown): Product[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as Product[];
  if (typeof raw === 'object') {
    const source = raw as { items?: Product[]; data?: Product[]; rows?: Product[] };
    if (Array.isArray(source.items)) return source.items;
    if (Array.isArray(source.data)) return source.data;
    if (Array.isArray(source.rows)) return source.rows;
  }
  return [];
}

function rowMatchesLocationFilter(row: StockRow, locationFilter: string): boolean {
  if (locationFilter === 'all') return true;
  if (locationFilter === DEFAULT_LOCATION_FILTER) {
    return !row.storageLocationId;
  }
  return row.storageLocationId === locationFilter;
}

export function WarehousePage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const isAdmin = isAdminUser(user);
  const shopLocked = isShopOnlyUser(user);
  const runChecks = useRunAlertChecks();
  const [plantFilter, setPlantFilter] = useState(
    shopLocked && user?.shopId ? user.shopId : 'all',
  );
  const [locationFilter, setLocationFilter] = useState('all');

  useEffect(() => {
    if (shopLocked && user?.shopId) {
      setPlantFilter(user.shopId);
    }
  }, [shopLocked, user?.shopId]);
  const listShopId = productListShopId(user, plantFilter);
  const productsQuery = useProducts({
    companyCatalog: true,
    isActive: true,
    limit: 500,
    page: 1,
    shopId: listShopId,
  });
  const postedGrQuery = useGoodsReceipts({
    status: 'POSTED',
    shopId: listShopId,
    limit: 200,
    page: 1,
  });
  const { data: shops = [] } = useShops();
  const selectedPlantId = plantFilter === 'all' ? undefined : plantFilter;
  const { data: storageLocations = [] } = useStorageLocations(selectedPlantId);
  const { data: warehouseInventory = [] } = useWarehouseInventory(listShopId);
  const warehouseExpiryMaps = useMemo(
    () => buildWarehouseExpiryMap(warehouseInventory),
    [warehouseInventory],
  );
  const products = useMemo(() => extractProductRows(productsQuery.data), [productsQuery.data]);
  const shopNameById = useMemo(
    () => new Map(shops.map((s) => [s.id, `${s.shopName}`])),
    [shops],
  );
  const shopNumberById = useMemo(
    () => new Map(shops.map((s) => [s.id, s.shopNumber])),
    [shops],
  );

  const stockRows = useMemo(
    () => flattenStockRows(products, shopNameById),
    [products, shopNameById],
  );

  /** Latest batch per product+plant from posted goods receipts (newest GR first). */
  const batchByProductShop = useMemo(() => {
    const map = new Map<string, string>();
    for (const gr of postedGrQuery.data?.items ?? []) {
      if (!gr.shopId) continue;
      for (const item of gr.items ?? []) {
        const batch = item.batchNumber?.trim();
        if (!batch) continue;
        const key = `${item.productId}:${gr.shopId}`;
        if (!map.has(key)) map.set(key, batch);
      }
    }
    return map;
  }, [postedGrQuery.data?.items]);

  const [search, setSearch] = useState('');
  // The "Products in stock" tile lists, in this table, only the rows that hold stock.
  const [inStockOnly, setInStockOnly] = useState(false);

  const locationFilterOptions = useMemo(() => {
    if (selectedPlantId) {
      return storageLocations
        .filter((loc) => loc.isActive)
        .map((loc) => ({
          id: loc.id,
          label: loc.name || loc.code,
        }));
    }
    const seen = new Map<string, string>();
    for (const row of stockRows) {
      if (row.storageLocationId) {
        seen.set(row.storageLocationId, row.location);
      }
    }
    return Array.from(seen.entries()).map(([id, label]) => ({ id, label }));
  }, [selectedPlantId, storageLocations, stockRows]);

  const hasDefaultLocationRows = useMemo(
    () => stockRows.some((row) => !row.storageLocationId),
    [stockRows],
  );

  const plantFilteredRows = useMemo(() => {
    if (plantFilter === 'all') return stockRows;
    return stockRows.filter((row) => row.shopId === plantFilter);
  }, [stockRows, plantFilter]);

  const scopeFilteredRows = useMemo(() => {
    return plantFilteredRows.filter((row) => rowMatchesLocationFilter(row, locationFilter));
  }, [plantFilteredRows, locationFilter]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const stocked = inStockOnly ? scopeFilteredRows.filter((row) => row.currentStock > 0) : scopeFilteredRows;
    if (!q) return stocked;
    return stocked.filter((row) => {
      const locationKey = row.storageLocationId || 'default';
      const batchKey = row.shopId ? `${row.productId}:${row.shopId}:${locationKey}` : '';
      const batch =
        (batchKey ? warehouseExpiryMaps.batch.get(batchKey) : undefined) ??
        (row.shopId ? batchByProductShop.get(`${row.productId}:${row.shopId}`) : '') ??
        '';
      return (
        row.sku.toLowerCase().includes(q) ||
        row.productName.toLowerCase().includes(q) ||
        row.plant.toLowerCase().includes(q) ||
        row.location.toLowerCase().includes(q) ||
        batch.toLowerCase().includes(q)
      );
    });
  }, [scopeFilteredRows, search, inStockOnly, batchByProductShop, warehouseExpiryMaps.batch]);

  // Follows the plant and location filters, so each plant shows its own numbers.
  const counts = useMemo(() => stockOverviewCounts(scopeFilteredRows), [scopeFilteredRows]);


  const onExport = () => {
    if (!checkExportAllowed()) return;
    const columns: CsvColumn<StockRow>[] = [
      { header: 'SKU', value: (r) => r.sku },
      { header: 'Product', value: (r) => r.productName },
      { header: 'Plant', value: (r) => r.plant },
      { header: 'Location', value: (r) => r.location },
      {
        header: 'Batch',
        value: (r) => {
          if (!r.shopId) return '';
          const locationKey = r.storageLocationId || 'default';
          const detailedKey = `${r.productId}:${r.shopId}:${locationKey}`;
          return (
            warehouseExpiryMaps.batch.get(detailedKey) ??
            batchByProductShop.get(`${r.productId}:${r.shopId}`) ??
            ''
          );
        },
      },
      {
        header: 'Expiry',
        value: (r) => {
          const locationKey = r.storageLocationId || 'default';
          const key = r.shopId ? `${r.productId}:${r.shopId}:${locationKey}` : '';
          return key ? warehouseExpiryMaps.expiry.get(key) ?? '' : '';
        },
      },
      { header: 'Current Stock', value: (r) => r.currentStock },
      { header: 'Min Stock', value: (r) => r.minStock },
      { header: 'Max Stock', value: (r) => (r.maxStock == null ? '' : r.maxStock) },
    ];
    downloadCsv('inventory.csv', toCsv(filteredRows, columns));
    toast.success(`Exported ${filteredRows.length} row(s)`);
  };

  return (
    <AppLayout active="Warehouse">
      <div className="space-y-5">
        <PageHeader
          title="Warehouse"
          description="Stock overview and bulk inventory tools."
        >
          <Button onClick={() => runChecks.mutate()} disabled={runChecks.isPending}>
            {runChecks.isPending ? 'Checking...' : 'Run Automation Checks'}
          </Button>
        </PageHeader>

        {/* Laid out like the Products page: summary tiles, then the stock table in one card. */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              <KpiCard
                title="Total Products"
                value={counts.totalProducts}
                hint="Show every product"
                accent="blue"
                icon={PackageCheck}
                onClick={() => setInStockOnly(false)}
                selected={!inStockOnly}
              />
              <KpiCard
                title="Products in Stock"
                value={counts.productsInStock}
                hint={`${counts.totalUnits.toLocaleString()} units on hand. Click to list only these.`}
                accent="green"
                icon={PackageCheck}
                onClick={() => setInStockOnly((on) => !on)}
                selected={inStockOnly}
              />
              <KpiCard
                title="Low Stock Items"
                value={counts.lowStock}
                hint="Items at or below their minimum in a store. Click to list them."
                accent="amber"
                icon={TrendingDown}
                onClick={() => navigate('/products?filter=low-stock')}
              />
            </div>

            {counts.lowStock > 0 && (
              <div className="flex flex-col gap-2 rounded-md border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:text-amber-300">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
                  <div>
                    <p className="font-semibold">Low Stock Alert</p>
                    <p className="text-sm">
                      {counts.lowStock} item(s) are at or below their minimum stock level.
                    </p>
                  </div>
                </div>
                <Button
                  variant="link"
                  className="self-start text-amber-900 sm:self-auto dark:text-amber-300"
                  onClick={() => navigate('/notifications')}
                >
                  View All →
                </Button>
              </div>
            )}

            <Card className="border-border/90 shadow-xs">
              <CardContent className="space-y-4 p-4 pt-4">
            <StockTableSection
              rows={filteredRows}
              totalCount={scopeFilteredRows.length}
              inStockOnly={inStockOnly}
              onShowAll={() => setInStockOnly(false)}
              search={search}
              onSearch={setSearch}
              onExport={onExport}
              shopNumberById={shopNumberById}
              batchByProductShop={batchByProductShop}
              batchByProductShopLocation={warehouseExpiryMaps.batch}
              expiryByProductShopLocation={warehouseExpiryMaps.expiry}
              shops={shops}
              showPlantFilter={isAdmin && shops.length > 0}
              plantFilter={plantFilter}
              onPlantFilterChange={(value) => {
                setPlantFilter(value);
                setLocationFilter('all');
              }}
              locationFilter={locationFilter}
              onLocationFilterChange={setLocationFilter}
              locationOptions={locationFilterOptions}
              hasDefaultLocationRows={hasDefaultLocationRows}
            />
              </CardContent>
            </Card>
      </div>
    </AppLayout>
  );
}

/** Rows per page in the Stock overview table. */
const STOCK_PAGE_SIZE = 10;

function StockTableSection({
  rows,
  totalCount,
  inStockOnly,
  onShowAll,
  search,
  onSearch,
  onExport,
  shopNumberById,
  batchByProductShop,
  batchByProductShopLocation,
  expiryByProductShopLocation,
  shops,
  showPlantFilter,
  plantFilter,
  onPlantFilterChange,
  locationFilter,
  onLocationFilterChange,
  locationOptions,
  hasDefaultLocationRows,
}: {
  rows: StockRow[];
  totalCount: number;
  inStockOnly: boolean;
  onShowAll: () => void;
  search: string;
  onSearch: (next: string) => void;
  onExport: () => void;
  shopNumberById: Map<string, string>;
  batchByProductShop: Map<string, string>;
  batchByProductShopLocation: Map<string, string>;
  expiryByProductShopLocation: Map<string, string>;
  shops: Array<{ id: string; shopName: string; shopNumber: string }>;
  showPlantFilter: boolean;
  plantFilter: string;
  onPlantFilterChange: (value: string) => void;
  locationFilter: string;
  onLocationFilterChange: (value: string) => void;
  locationOptions: Array<{ id: string; label: string }>;
  hasDefaultLocationRows: boolean;
}) {
  const [uploadOpen, setUploadOpen] = useState(false);
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const moduleUsable = useModuleUsable();
  // Stock can be seen without access to Products; then there is nothing to open.
  const canViewProduct = hasPermission(user, 'product:read') && moduleUsable('products');
  /** A stock line is a product in one place: clicking it shows that product, on its own page. */
  const viewProduct = (productId: string) => navigate(`/products?record=${encodeURIComponent(productId)}`);
  // Stock overview shows 10 rows a page; a new search or filter starts again at page 1.
  const [page, setPage] = useState(1);
  const isPhoneScreen = useIsPhoneScreen();
  const totalPages = Math.max(1, Math.ceil(rows.length / STOCK_PAGE_SIZE));
  useEffect(() => { setPage(1); }, [search, plantFilter, locationFilter, inStockOnly]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const pageRows = rows.slice((page - 1) * STOCK_PAGE_SIZE, page * STOCK_PAGE_SIZE);

  const plantOptions = useMemo(
    () => shops.map((s) => ({ value: s.id, label: s.shopName })),
    [shops],
  );

  const storageOptions = useMemo(() => {
    const opts = locationOptions.map((loc) => ({ value: loc.id, label: loc.label }));
    if (hasDefaultLocationRows) {
      opts.unshift({ value: DEFAULT_LOCATION_FILTER, label: 'Default / unassigned' });
    }
    return opts;
  }, [hasDefaultLocationRows, locationOptions]);

  return (
    <div className="space-y-3">
      {inStockOnly ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" data-testid="stock-filter-note">
          In stock only · {rows.length} of {totalCount}
          <button type="button" className="font-medium text-primary hover:underline" onClick={onShowAll}>
            Show all
          </button>
        </p>
      ) : null}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-row items-center gap-2 overflow-x-auto pb-1 max-md:flex-wrap max-md:pb-0 sm:flex-row sm:flex-wrap sm:overflow-x-visible sm:items-center sm:gap-3">
          <Input
            aria-label="Search by product name or SKU"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Search by product name or SKU..."
            className="h-9 w-full min-w-[200px] shrink-0 sm:max-w-xs"
          />
          <div className="flex shrink-0 items-center gap-1">
            {showPlantFilter ? (
              <ColumnFilter
                label="SHOP"
                filterLabel="Filter by plant"
                value={plantFilter}
                onChange={onPlantFilterChange}
                options={plantOptions}
                allValue="all"
                allLabel="All plants"
              />
            ) : null}
            <ColumnFilter
              label="STORAGE"
              filterLabel="Filter by storage location"
              value={locationFilter}
              onChange={onLocationFilterChange}
              options={storageOptions}
              allValue="all"
              allLabel="All locations"
            />
          </div>
        </div>
        <div className="m-chip-row flex flex-col gap-2 max-md:flex-row sm:flex-row sm:items-center">
          <Button variant="outline" onClick={() => setUploadOpen(true)}>
            <Upload className="mr-2 h-4 w-4" /> Upload Inventory
          </Button>
          <Button variant="outline" onClick={onExport}>
            <Download className="mr-2 h-4 w-4" /> Export CSV
          </Button>
          <StockBillsDownload shopId={plantFilter !== 'all' ? plantFilter : undefined} />
        </div>
      </div>

      <div className="m-flat rounded-md border lg:overflow-x-auto">
        <Table className="hidden lg:table">
          <TableHeader>
            <TableRow>
              <TableHead>SKU</TableHead>
              <TableHead>Product</TableHead>
              <TableHead>Plant</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Batch</TableHead>
              <TableHead>Expiry</TableHead>
              <TableHead className="text-right">Current Stock</TableHead>
              <TableHead className="text-right">Min Stock</TableHead>
              <TableHead className="text-right">Max Stock</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-sm text-muted-foreground">
                  {inStockOnly ? 'Nothing in stock here.' : 'No inventory rows found.'}
                </TableCell>
              </TableRow>
            ) : (
              pageRows.map((row) => {
                const stock = stockBadgeVariant(row);
                const belowMin = row.minStock > 0 && row.currentStock < row.minStock;
                const locationKey = row.storageLocationId || 'default';
                const inventoryKey = row.shopId
                  ? `${row.productId}:${row.shopId}:${locationKey}`
                  : '';
                const batch = inventoryKey
                  ? (batchByProductShopLocation.get(inventoryKey) ??
                    (row.shopId
                      ? batchByProductShop.get(`${row.productId}:${row.shopId}`)
                      : undefined))
                  : undefined;
                const expiry = inventoryKey
                  ? expiryByProductShopLocation.get(inventoryKey)
                  : undefined;
                return (
                  <TableRow key={row.key} onOpen={canViewProduct ? () => viewProduct(row.productId) : undefined}>
                    <TableCell className="whitespace-nowrap font-medium text-primary">{row.sku}</TableCell>
                    <TableCell className="min-w-[160px]">{row.productName}</TableCell>
                    <TableCell>{row.plant}</TableCell>
                    <TableCell>
                      {row.location === 'DEFAULT' ? <span className="text-muted-foreground">Unassigned</span> : row.location}
                    </TableCell>
                    <TableCell>{batch ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatExpiryDate(expiry)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Badge variant={stock.variant}>{stock.label}</Badge>
                    </TableCell>
                    <TableCell
                      className={`text-right ${belowMin ? 'text-amber-700 dark:text-amber-400 font-medium' : ''}`}
                    >
                      {row.minStock || '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.maxStock == null ? '—' : row.maxStock}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        {/* Phone view: one card per stock row, nothing to drag sideways. */}
        <ul className="divide-y lg:hidden" data-testid="stock-mobile-list">
          {isPhoneScreen && rows.length === 0 ? (
            <li className="py-6 text-center text-sm text-muted-foreground">
              {inStockOnly ? 'Nothing in stock here.' : 'No inventory rows found.'}
            </li>
          ) : null}
          {isPhoneScreen && pageRows.map((row) => {
            const stock = stockBadgeVariant(row);
            const locationKey = row.storageLocationId || 'default';
            const inventoryKey = row.shopId
              ? `${row.productId}:${row.shopId}:${locationKey}`
              : '';
            const batch = inventoryKey
              ? (batchByProductShopLocation.get(inventoryKey) ??
                (row.shopId ? batchByProductShop.get(`${row.productId}:${row.shopId}`) : undefined))
              : undefined;
            const expiry = inventoryKey
              ? expiryByProductShopLocation.get(inventoryKey)
              : undefined;
            return (
              <li key={row.key} className="space-y-1.5 px-3 py-3 max-md:px-0" {...rowOpenProps(canViewProduct && (() => viewProduct(row.productId)))}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium leading-snug text-foreground max-md:whitespace-normal max-md:wrap-anywhere" title={row.productName}>{row.productName}</p>
                    <p className="truncate text-xs text-muted-foreground">{row.sku} · {row.plant} · {row.location === 'DEFAULT' ? 'Unassigned' : row.location}</p>
                  </div>
                  <Badge variant={stock.variant}>{stock.label}</Badge>
                </div>
                <dl className="grid grid-cols-4 gap-2 text-sm">
                  <div>
                    <dd className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Stock</dd>
                    <dt className="font-medium tabular-nums text-foreground">{row.currentStock}</dt>
                  </div>
                  <div>
                    <dd className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Min</dd>
                    <dt className={`tabular-nums ${row.minStock > 0 && row.currentStock < row.minStock ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-foreground'}`}>{row.minStock || '—'}</dt>
                  </div>
                  <div>
                    <dd className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Max</dd>
                    <dt className="tabular-nums text-foreground">{row.maxStock == null ? '—' : row.maxStock}</dt>
                  </div>
                  <div>
                    <dd className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Expiry</dd>
                    <dt className="truncate text-xs text-muted-foreground">{formatExpiryDate(expiry)}</dt>
                  </div>
                </dl>
                {batch ? <p className="text-xs text-muted-foreground">Batch: {batch}</p> : null}
              </li>
            );
          })}
        </ul>
        {rows.length > STOCK_PAGE_SIZE && (
          <DataTablePagination
            page={page}
            totalPages={totalPages}
            total={rows.length}
            limit={STOCK_PAGE_SIZE}
            onPageChange={setPage}
          />
        )}
      </div>

      <UploadInventoryDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        rows={rows}
        shopNumberById={shopNumberById}
      />
    </div>
  );
}

function UploadInventoryDialog({
  open,
  onOpenChange,
  rows,
  shopNumberById,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  rows: StockRow[];
  shopNumberById: Map<string, string>;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [parsedRows, setParsedRows] = useState<BulkInventoryRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const upload = useBulkInventoryUpload();

  useEffect(() => {
    if (!open) {
      setFile(null);
      setParsedRows([]);
      setParseError(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, [open]);

  const downloadTemplate = () => {
    const headerLine = TEMPLATE_HEADERS.join(',');
    const sampleRow = rows.slice(0, 1).map((row) => {
      return [
        row.sku,
        shopNumberById.get(row.shopId) ?? '',
        row.location === 'DEFAULT' ? '' : row.location,
        row.minStock,
        row.maxStock ?? '',
        '',
      ].join(',');
    });
    const csv = sampleRow.length ? `${headerLine}\r\n${sampleRow.join('\r\n')}` : headerLine;
    downloadCsv('inventory-template.csv', csv);
  };

  const onFileSelected = async (selected: File | null) => {
    setFile(selected);
    setParseError(null);
    setParsedRows([]);
    if (!selected) return;
    try {
      const text = await selected.text();
      const parsed = parseCsv(text);
      if (parsed.length === 0) {
        setParseError('CSV is empty or missing data rows.');
        return;
      }
      const mapped: BulkInventoryRow[] = parsed.map((record, idx) => {
        const productCode = (record.product_code ?? record.productCode ?? '').trim();
        const shopNumber = (record.shop_number ?? record.shopNumber ?? '').trim();
        if (!productCode || !shopNumber) {
          throw new Error(
            `Row ${idx + 2}: product_code and shop_number are required`,
          );
        }
        const toOptionalNumber = (raw: string | undefined) => {
          if (raw === undefined || raw.trim() === '') return undefined;
          const n = Number(raw);
          if (!Number.isFinite(n)) {
            throw new Error(`Row ${idx + 2}: invalid number "${raw}"`);
          }
          return n;
        };
        return {
          productCode,
          shopNumber,
          storageLocationCode:
            (record.storage_location_code ?? record.storageLocationCode ?? '').trim() || undefined,
          minStock: toOptionalNumber(record.min_stock ?? record.minStock),
          maxStock: toOptionalNumber(record.max_stock ?? record.maxStock),
          reorderQty: toOptionalNumber(record.reorder_qty ?? record.reorderQty),
        };
      });
      setParsedRows(mapped);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to read CSV';
      setParseError(message);
    }
  };

  const onUpload = async () => {
    if (parsedRows.length === 0) return;
    try {
      const result = await upload.mutateAsync(parsedRows);
      if (result.errors.length > 0) {
        toast.warning(
          `Updated ${result.updated} of ${result.total}. ${result.errors.length} row(s) failed.`,
        );
        console.warn('Bulk inventory errors', result.errors);
      } else {
        toast.success(`Updated ${result.updated} row(s)`);
      }
      onOpenChange(false);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error
          ?.message ?? 'Failed to upload inventory';
      toast.error(msg);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Upload Inventory (CSV)</DialogTitle>
          <DialogDescription>
            Fill in the template and upload below. Existing records will be updated by key
            (product_code + shop_number + storage_location_code).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <Button variant="outline" onClick={downloadTemplate}>
            <Download className="mr-2 h-4 w-4" /> Download Template
          </Button>

          <label
            htmlFor="inventory-csv-file"
            className="relative flex h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border text-sm text-muted-foreground transition hover:border-primary hover:text-primary focus-within:border-primary focus-within:ring-2 focus-within:ring-ring"
          >
            <Upload className="h-6 w-6" aria-hidden />
            <span>
              {file ? file.name : 'Click to select CSV file'}
            </span>
            <input
              ref={fileInputRef}
              id="inventory-csv-file"
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => onFileSelected(e.target.files?.[0] ?? null)}
            />
          </label>

          {parseError && (
            <p className="rounded-md border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              {parseError}
            </p>
          )}

          {parsedRows.length > 0 && !parseError && (
            <p className="text-xs text-muted-foreground">
              Parsed {parsedRows.length} row(s) — click Upload to apply.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={upload.isPending}>
            Close
          </Button>
          <Button
            onClick={onUpload}
            disabled={parsedRows.length === 0 || !!parseError || upload.isPending}
          >
            {upload.isPending ? 'Uploading...' : 'Upload'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
