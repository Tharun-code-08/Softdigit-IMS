import { useState, useEffect, useRef, useMemo, useCallback, type ChangeEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useForm, Controller, useFieldArray, useWatch, type Control } from 'react-hook-form';
import { formResolver } from '@/lib/form-resolver';
import { toast } from 'sonner';
// xlsx (about 400 KB) loads only when a spreadsheet is uploaded or the template downloaded.
type XlsxModule = typeof import('xlsx');
import {
  Plus,
  Pencil,
  Trash2,
  AlertTriangle,
  Package,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Download,
  Upload,
  Eye,
  BarChart3,
  CheckCircle2,
  Shapes,
  ShoppingCart,
  ChevronUp,
  ChevronDown,
  Tags,
} from '@/components/ui/icons';

import { cn } from '@/lib/cn';
import { ProductImageUpload } from '@/components/products/ProductImageUpload';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { CommentOnCreate } from '@/components/comments/CommentOnCreate';
import { useCommentOnCreate } from '@/hooks/use-comment-on-create';
import {
  EXPIRY_TRACKING_OPTIONS,
  emptyPlant,
  formShapeToProductFormValues,
  productFormDefaults,
  productSchema,
  productToFormValues,
  type ProductFormShape,
} from '@/components/products/product-form';
import { normalizeUom, uomOptionsFor } from '@/components/products/uom';
import {
  buildProductCategoryEntry,
  useProductCategories,
} from '@/hooks/use-product-categories';
import { useGstHsnSearch } from '@/hooks/use-gst-hsn-search';
import { useGstCategoryRules } from '@/hooks/use-gst-category-rules';
import { gstSuggestionHint, suggestGstRate } from '@/lib/gst-category';
import { GstCategoryDialog } from '@/components/products/GstCategoryDialog';
import { ProductSalesReport } from '@/components/products/ProductSalesReport';
import { resolveHsnSuggestion, type HsnSuggestion } from '@/lib/hsn-suggest';
import { useAuthStore } from '@/store/authStore';
import { ProductUnitsPanel } from '@/components/products/ProductUnitsPanel';
import { ProductVariantsPanel } from '@/components/products/ProductVariantsPanel';
import { hasPermission } from '@/lib/permissions';
import {
  useProducts,
  useProduct,
  useProductDeletionImpact,
  useCreateProduct,
  useUpdateProduct,
  useDeleteProduct,
  useBulkProductImport,
  type BulkProductImportResult,
  type BulkProductImportRow,
  type CreateProductPayload,
  type Product,
  type ProductFilters,
  type ProductSortField,
  TAX_PREFERENCE_OPTIONS,
  formatTaxPreference,
  fetchAllProducts,
} from '@/hooks/use-products';
import { useShops } from '@/hooks/use-shops';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { getApiErrorMessage } from '@/lib/api-error';
import { useMediaQuery } from '@/hooks/use-media-query';
import { uploadAssetUrl } from '@/lib/upload-url';
import { useModuleFields, useModuleUsable } from '@/hooks/use-module-config';
import { fieldLabel, missingFieldsMessage, visibleCsvColumns } from '@/lib/module-field-ui';
import { useIsGuestHouse } from '@/hooks/use-business-template';
import { useTableColumns } from '@/hooks/use-table-columns';
import { ColumnPicker } from '@/components/shared/column-picker';
import type { TableColumn } from '@/lib/table-columns';

const PRODUCT_FIELD_LABELS: Record<string, string> = {
  hsnCode: 'HSN Code',
  materialGroup: 'Material Group',
  drawingReference: 'Drawing Reference',
  brand: 'Brand',
};
import { mapProductFormToPayload } from '@/lib/payload-mappers';
import { isAdminUser, isShopOnlyUser, productListShopId } from '@/lib/shop-scope';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MoneyInput } from '@/components/ui/input-group';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import {
  Table,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { AppLayout } from '@/components/AppLayout';
import { CreatePageLayout, PageHeader, SearchInput, LoadingSkeleton, EmptyState, AnimatedTableBody, FormRows } from '@/components/shared';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useSuccessPulse } from '@/hooks/use-success-pulse';
import { showActionSuccess } from '@/lib/action-feedback';
import { Card, CardContent } from '@/components/ui/card';
import { CustomFieldFilters, customFieldFilterParam } from '@/components/shared/custom-field-filters';
import { CustomFieldsSection, CustomFieldValuesList } from '@/components/shared/custom-fields-section';
import { useCustomFieldForm, useCustomFields, withCustomFieldColumns } from '@/hooks/use-custom-fields';
import { useFormDraft } from '@/hooks/use-form-draft';
import { DraftNotice } from '@/components/shared/draft-notice';
import type { CustomFieldValues } from '@/lib/custom-fields';
import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';

/** Lets users clear a numeric field while typing; commits 0 on blur if left empty. */
function PlantNumericInput({
  value,
  onChange,
  min = 0,
  id,
  invalid,
  disabled,
}: {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(value ?? 0));

  useEffect(() => {
    setText(String(value ?? 0));
  }, [value]);

  return (
    <Input
      id={id}
      type="number"
      step="any"
      min={min}
      inputMode="decimal"
      aria-invalid={invalid || undefined}
      disabled={disabled}
      value={text}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        if (next !== '' && !Number.isNaN(Number(next))) {
          onChange(Number(next));
        }
      }}
      onBlur={() => {
        if (text === '' || Number.isNaN(Number(text))) {
          setText('0');
          onChange(0);
          return;
        }
        const n = Number(text);
        const clamped = n < min ? min : n;
        setText(String(clamped));
        onChange(clamped);
      }}
    />
  );
}

const PRODUCT_IMPORT_FIELD_ALIASES = {
  shop: ['Shop', 'Plant', 'Plant Number', 'Plant Name'],
  storageLocation: ['Storage Location Code', 'Storage Location', 'Location Code', 'Location Name'],
  productCode: ['Product Code', 'SKU', 'Product SKU', 'Item Code', 'Code'],
  description: ['Description', 'Product Name', 'Name', 'Item Name'],
  category: ['Category'],
  hsnCode: ['HSN Code', 'HSN'],
  materialGroup: ['Material Group'],
  drawingReference: ['Drawing Reference', 'Drawing Ref', 'Drawing'],
  brand: ['Brand'],
  taxPreference: ['Tax Preference', 'Tax Status'],
  purchasePrice: ['Purchase Price', 'Cost Price'],
  sellingPrice: ['Selling Price', 'Sale Price'],
  openingStock: ['Opening Stock', 'Stock', 'Opening Qty', 'Opening Quantity'],
  batchNumber: ['Batch Number', 'Batch', 'Batch No', 'Lot Number', 'Lot'],
  expiryDate: ['Expiry Date', 'Expiry', 'Exp Date', 'Best Before', 'Use By Date'],
  minStockLevel: ['Min Stock Level', 'Min Stock', 'Minimum Stock'],
  maxStockLevel: ['Max Stock Level', 'Max Stock', 'Maximum Stock'],
  reorderQty: ['Reorder Qty', 'Reorder Quantity', 'Reorder Level'],
  uom: ['Unit of Measure', 'Unit', 'UOM'],
  isActive: ['Active Status', 'Status', 'Is Active', 'Active'],
} as const;

const PAGE_SIZE = 25;
/** Table columns that can be sorted, and the list API field each sorts by. */
const SORTABLE_COLUMNS: Partial<Record<string, ProductSortField>> = {
  productCode: 'productCode',
  description: 'description',
  category: 'category',
  uom: 'uom',
  sellingPrice: 'sellingPrice',
  purchasePrice: 'purchasePrice',
  status: 'isActive',
};

/** Same order as the API's sort_by, for rows already in memory (the low-stock view). */
function sortProductsInMemory(
  rows: Product[],
  sort: { by: ProductSortField; dir: 'asc' | 'desc' } | null,
): Product[] {
  if (!sort) return rows;
  const direction = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = a[sort.by];
    const right = b[sort.by];
    if (typeof left === 'number' && typeof right === 'number') return (left - right) * direction;
    if (typeof left === 'boolean' && typeof right === 'boolean') {
      return (Number(left) - Number(right)) * direction;
    }
    return String(left ?? '').localeCompare(String(right ?? '')) * direction;
  });
}
const CREATE_CATEGORY_OPTION = '__create_category__';
/** API rejects limit > 100 (ListProductsDto @Max(100)). */
// KPIs, the low-stock view and SKU numbering read one page at the API maximum.
const STATS_FETCH_LIMIT = 500;

function normalizeProductCode(value: string): string {
  return value.trim().toUpperCase();
}

function parseProductCodeSequence(productCode: string, prefix: string): number | null {
  const normalizedCode = normalizeProductCode(productCode);
  const normalizedPrefix = normalizeProductCode(prefix);
  if (!normalizedCode.startsWith(normalizedPrefix)) return null;
  const suffix = normalizedCode.slice(normalizedPrefix.length);
  if (!/^\d+$/.test(suffix)) return null;
  return Number(suffix);
}

function nextProductCodeForPrefix(prefix: string, existingCodes: Iterable<string>): string {
  const normalizedPrefix = normalizeProductCode(prefix || 'PRD');
  const known = new Set(Array.from(existingCodes, (code) => normalizeProductCode(code)).filter(Boolean));
  let maxSequence = 0;
  for (const code of known) {
    const sequence = parseProductCodeSequence(code, normalizedPrefix);
    if (sequence != null) {
      maxSequence = Math.max(maxSequence, sequence);
    }
  }

  let candidate = maxSequence + 1;
  while (candidate < Number.MAX_SAFE_INTEGER) {
    const nextCode = `${normalizedPrefix}${String(candidate).padStart(Math.max(3, String(candidate).length), '0')}`;
    if (!known.has(nextCode)) {
      return nextCode;
    }
    candidate += 1;
  }

  return `${normalizedPrefix}${Date.now().toString().slice(-6)}`;
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    // Prices only: a guest house keeps four decimals of one (others two).
    maximumFractionDigits: 4,
  }).format(value);
}

function resolveProductStock(product: Product, shopId?: string): number {
  if (shopId) {
    return product.stockByShop?.[shopId] ?? 0;
  }
  return product.totalStock ?? product.currentStock ?? 0;
}

function resolveMinStock(product: Product, shopId?: string): number {
  if (shopId) {
    const plant = product.plants.find((p) => p.shopId === shopId);
    return plant?.minStockLevel ?? 0;
  }
  if (product.plants.length === 0) return 0;
  return Math.min(...product.plants.map((p) => Number(p.minStockLevel ?? 0)));
}

function isLowStock(stock: number, min: number): boolean {
  return min > 0 && stock <= min;
}

/**
 * How many of the product's stores are at or below that store's own minimum. Each store is
 * checked on its own, the same rule as the Stock overview, so a product
 * checked on its own, the same rule as the Stock overview and Low stock pages, so a product
 * running short in one store counts even when another store holds plenty.
 */
function lowStockPlantCount(product: Product, shopId?: string): number {
  const seen = new Set<string>();
  let count = 0;
  for (const plant of product.plants ?? []) {
    if (!plant.isActive || seen.has(plant.shopId) || (shopId && plant.shopId !== shopId)) continue;
    seen.add(plant.shopId);
    if (isLowStock(Number(product.stockByShop?.[plant.shopId] ?? 0), Number(plant.minStockLevel ?? 0))) count += 1;
  }
  return count;
}

function isOutOfStock(stock: number): boolean {
  return stock <= 0;
}

type KpiCardProps = {
  label: string;
  value: number;
  accent: string;
  icon: React.ReactNode;
  onClick?: () => void;
  title?: string;
};

function KpiCard({ label, value, accent, icon, onClick, title }: KpiCardProps) {
  const clickable = onClick
    ? {
        role: 'button',
        tabIndex: 0,
        title,
        onClick,
        onKeyDown: (event: React.KeyboardEvent) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onClick();
          }
        },
      }
    : {};
  return (
    <Card
      interactive
      {...clickable}
      className={cn('m-kpi group overflow-hidden border-border bg-card shadow-xs transition-shadow duration-300 hover:shadow-lg', onClick && 'cursor-pointer')}
    >
      <CardContent className="flex items-center gap-2.5 p-2.5 sm:gap-3.5 sm:p-4">
        <span className={cn('h-8 w-1.5 shrink-0 rounded-full sm:h-11', accent)} aria-hidden />
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted ring-1 ring-border transition-transform duration-300 group-hover:scale-105 sm:h-11 sm:w-11 sm:rounded-xl">
          {icon}
        </span>
        <div className="min-w-0">
          <p className="text-lg font-bold tabular-nums leading-tight tracking-tight text-foreground sm:text-2xl">{value}</p>
          <p className="mt-0.5 truncate text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground sm:text-[11px] sm:normal-case sm:tracking-[0.08em]">{label}</p>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * MRP includes every tax; the selling price may not. Selling a packed product above its MRP is
 * not allowed, so a selling price above it is flagged for a second look (not refused).
 */
function MrpHint({ mrp, sellingPrice }: { mrp: string; sellingPrice: number | string }) {
  const max = mrp?.trim() ? Number(mrp) : NaN;
  if (!Number.isFinite(max) || Number(sellingPrice) <= max) {
    return <p className="text-xs text-muted-foreground">Printed on labels. Leave blank if the product has none.</p>;
  }
  return <p className="text-xs text-amber-700 dark:text-amber-400">The selling price is above the MRP. Check it before you sell this product.</p>;
}

/** B3.5a: stock held for confirmed sales orders (dispatch module), when any is. */
function ReservedNote({ product }: { product: Product }) {
  if (!product.reservedStock) return null;
  return (
    <span className="ml-1.5 whitespace-nowrap text-xs text-amber-700 dark:text-amber-400" title={`${product.availableStock ?? 0} free to sell`}>
      ({product.reservedStock} reserved)
    </span>
  );
}

function StockCell({ stock, min }: { stock: number; min: number }) {
  if (isOutOfStock(stock)) {
    return (
      <span className="inline-flex min-w-9 justify-center rounded-md border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-2 py-0.5 text-sm font-medium tabular-nums text-red-700 dark:text-red-300">
        {stock}
      </span>
    );
  }
  if (isLowStock(stock, min)) {
    return (
      <span className="inline-flex min-w-9 justify-center rounded-md bg-orange-100 dark:bg-orange-500/15 px-2 py-0.5 text-sm font-medium tabular-nums text-orange-800 dark:text-orange-300">
        {stock}
      </span>
    );
  }
  return <span className="text-sm tabular-nums text-foreground">{stock}</span>;
}

function ProductStatusPill({ active }: { active: boolean }) {
  if (!active) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
        Inactive
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
      Active
    </span>
  );
}

type FormShape = ProductFormShape;
const defaultValues = productFormDefaults;

/**
 * One row of the Plant & Storage Location Assignment table. Lifted into its
 * own component so each row owns its `useStorageLocations(shopId)` query —
 * picking a plant in row N must only reload row N's location dropdown.
 *
 * The row exposes two distinct destructive actions:
 *   - Active toggle  -> per-plant soft-deactivate (assignment is preserved
 *     on the master record but rejected by transactions like new POs).
 *   - Trash button   -> remove the assignment from the form. On submit the
 *     API hard-deletes the row when no history exists, otherwise gracefully
 *     falls back to soft-deactivate.
 *
 * A saved assignment (it has an `id`) keeps its plant and opening stock: the
 * opening stock was posted to the ledger when the plant was added, and later
 * stock changes go through stock adjustments, not the product master.
 */
type PlantAssignmentRowProps = {
  control: Control<FormShape>;
  index: number;
  shopOptions: Array<{ id: string; shopName: string; shopNumber: string }>;
  takenShopIds: Set<string>;
  onRemove: () => void;
  removable: boolean;
  errors: Record<string, { message?: string } | undefined> | undefined;
};

function PlantAssignmentRow({
  control,
  index,
  shopOptions,
  takenShopIds,
  onRemove,
  removable,
  errors,
}: PlantAssignmentRowProps) {
  const watchedShopId = useWatch({ control, name: `plants.${index}.shopId` });
  const watchedActive = useWatch({ control, name: `plants.${index}.isActive` }) ?? true;
  const watchedLocationId = useWatch({ control, name: `plants.${index}.storageLocationId` });
  const isSaved = Boolean(useWatch({ control, name: `plants.${index}.id` }));
  const { data: locations = [], isLoading: isLoadingLocations } = useStorageLocations(
    watchedShopId || undefined,
  );
  // The assigned location stays listed even if it was deactivated since, so
  // the select still shows it and a save keeps it.
  const activeLocations = locations.filter((l) => l.isActive || l.id === watchedLocationId);

  const availableShops = shopOptions.filter(
    (s) => s.id === watchedShopId || !takenShopIds.has(s.id),
  );

  return (
    <div
      className={cn(
        'space-y-3 rounded-lg border border-border bg-muted/50 p-3 transition-opacity',
        !watchedActive && 'border-dashed bg-muted/70 opacity-70',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium text-foreground">Plant {index + 1}</span>
          {!watchedActive && (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 dark:border-amber-500/30">
              Inactive
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Label
              htmlFor={`plant-${index}-active`}
              className="cursor-pointer text-xs text-muted-foreground"
            >
              Active
            </Label>
            <Controller
              control={control}
              name={`plants.${index}.isActive`}
              render={({ field }) => (
                <Switch
                  id={`plant-${index}-active`}
                  checked={field.value ?? true}
                  onCheckedChange={field.onChange}
                />
              )}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-destructive hover:text-destructive disabled:opacity-30"
            onClick={onRemove}
            disabled={!removable}
            aria-label="Remove plant"
            title="Delete this plant assignment"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="form-rows">
        <div className="fr-md">
          <Label htmlFor={`plant-${index}-shop`} className="text-xs">Plant *</Label>
          <Controller
            control={control}
            name={`plants.${index}.shopId`}
            render={({ field }) => (
              <Select value={field.value || ''} onValueChange={field.onChange} disabled={isSaved}>
                <SelectTrigger id={`plant-${index}-shop`} aria-label={`Plant ${index + 1}`}>
                  <SelectValue placeholder="Select plant" />
                </SelectTrigger>
                <SelectContent>
                  {availableShops.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.shopName} ({s.shopNumber})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {errors?.shopId?.message && (
            <p className="text-xs text-destructive">{errors.shopId.message}</p>
          )}
        </div>

        <div className="fr-sm">
          <Label htmlFor={`plant-${index}-location`} className="text-xs">Storage Location</Label>
          <Controller
            control={control}
            name={`plants.${index}.storageLocationId`}
            render={({ field }) => (
              <Select
                value={field.value || ''}
                onValueChange={field.onChange}
                disabled={!watchedShopId || isLoadingLocations || activeLocations.length === 0}
              >
                <SelectTrigger id={`plant-${index}-location`}>
                  <SelectValue
                    placeholder={
                      !watchedShopId
                        ? 'Pick a plant first'
                        : isLoadingLocations
                          ? 'Loading…'
                          : activeLocations.length === 0
                            ? 'None available'
                            : 'Select location'
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {activeLocations.map((loc) => (
                    <SelectItem key={loc.id} value={loc.id}>
                      {loc.name} ({loc.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>

        <div className="fr-xs">
          <Label htmlFor={`plant-${index}-opening`} className="text-xs">Opening Stock</Label>
          <Controller
            control={control}
            name={`plants.${index}.openingStock`}
            render={({ field }) => (
              <PlantNumericInput
                id={`plant-${index}-opening`}
                invalid={!!errors?.openingStock?.message}
                value={field.value ?? 0}
                onChange={field.onChange}
                disabled={isSaved}
              />
            )}
          />
          {errors?.openingStock?.message && (
            <p className="text-xs text-destructive">{errors.openingStock.message}</p>
          )}
          {isSaved && (
            <p className="text-[11px] text-muted-foreground">Posted when the plant was added</p>
          )}
        </div>

        <div className="fr-sm">
          <Label htmlFor={`plant-${index}-batch`} className="text-xs">Batch No.</Label>
          <Controller
            control={control}
            name={`plants.${index}.batchNumber`}
            render={({ field }) => (
              <Input
                id={`plant-${index}-batch`}
                aria-invalid={!!errors?.batchNumber?.message || undefined}
                value={field.value ?? ''}
                onChange={field.onChange}
                placeholder={isSaved ? 'Optional' : 'Required if stock > 0'}
              />
            )}
          />
          {errors?.batchNumber?.message && (
            <p className="text-xs text-destructive">{errors.batchNumber.message}</p>
          )}
        </div>

        <div className="fr-sm">
          <Label htmlFor={`plant-${index}-expiry`} className="text-xs">Expiry Date</Label>
          <Controller
            control={control}
            name={`plants.${index}.expiryDate`}
            render={({ field }) => (
              <Input
                id={`plant-${index}-expiry`}
                type="date"
                aria-invalid={!!errors?.expiryDate?.message || undefined}
                value={field.value ?? ''}
                onChange={field.onChange}
              />
            )}
          />
          {errors?.expiryDate?.message && (
            <p className="text-xs text-destructive">{errors.expiryDate.message}</p>
          )}
        </div>

        <div className="fr-xs">
          <Label htmlFor={`plant-${index}-min`} className="text-xs">Min Stock</Label>
          <Controller
            control={control}
            name={`plants.${index}.minStockLevel`}
            render={({ field }) => (
              <PlantNumericInput
                id={`plant-${index}-min`}
                invalid={!!errors?.minStockLevel?.message}
                value={field.value ?? 0}
                onChange={field.onChange}
              />
            )}
          />
          {errors?.minStockLevel?.message && (
            <p className="text-xs text-destructive">{errors.minStockLevel.message}</p>
          )}
        </div>

        <div className="fr-xs">
          <Label htmlFor={`plant-${index}-max`} className="text-xs">Max Stock</Label>
          <Controller
            control={control}
            name={`plants.${index}.maxStockLevel`}
            render={({ field }) => (
              <Input
                id={`plant-${index}-max`}
                inputMode="decimal"
                aria-invalid={!!errors?.maxStockLevel?.message || undefined}
                type="number"
                step="any"
                min="0"
                value={field.value ?? ''}
                onChange={(e) => field.onChange(e.target.value === '' ? null : Number(e.target.value))}
              />
            )}
          />
          {errors?.maxStockLevel?.message && (
            <p className="text-xs text-destructive">{errors.maxStockLevel.message}</p>
          )}
        </div>

        <div className="fr-xs">
          <Label htmlFor={`plant-${index}-reorder`} className="text-xs">Reorder Qty</Label>
          <Controller
            control={control}
            name={`plants.${index}.reorderQty`}
            render={({ field }) => (
              <Input
                id={`plant-${index}-reorder`}
                type="number"
                step="any"
                min="0"
                value={field.value ?? ''}
                onChange={(e) => field.onChange(e.target.value === '' ? null : Number(e.target.value))}
                title="When stock here falls to the minimum level, a material request for this quantity is raised (nightly, or with Check reorder levels)"
              />
            )}
          />
          {errors?.reorderQty?.message && (
            <p className="text-xs text-destructive">{errors.reorderQty.message}</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function ProductsPage({ createOnly = false }: { createOnly?: boolean }) {
  // B3.7a: serial tracking fields, with the serials module on.
  const serialsOn = useModuleUsable()('serials');
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const lowStockFilter = searchParams.get('filter') === 'low-stock';
  const outOfStockFilter = searchParams.get('filter') === 'out-of-stock';
  const user = useAuthStore((s) => s.user);
  const isAdmin = isAdminUser(user);
  const shops = useShops();
  const shopList = shops.data ?? [];
  const { data: importStorageLocations = [] } = useStorageLocations(
    isShopOnlyUser(user) ? user!.shopId! : undefined,
  );
  const [listShopFilter, setListShopFilter] = useState<string>('all');
  const listShopId = productListShopId(user, listShopFilter);

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  useEffect(() => { setSearch(searchParams.get('search') ?? ''); setPage(1); }, [searchParams]);
  const debouncedSearch = useDebouncedValue(search, 300);
  // A link such as /products?category=Exide%20Eezy (the dashboard's category list) opens the list filtered.
  const [categoryFilter, setCategoryFilter] = useState<string>(() => searchParams.get('category') ?? 'all');
  useEffect(() => { const linked = searchParams.get('category'); if (linked) { setCategoryFilter(linked); setPage(1); } }, [searchParams]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sort, setSort] = useState<{ by: ProductSortField; dir: 'asc' | 'desc' } | null>(null);
  // Click cycles a column: ascending, descending, then back to newest first.
  const toggleSort = (by: ProductSortField) => {
    setSort((current) =>
      current?.by !== by ? { by, dir: 'asc' } : current.dir === 'asc' ? { by, dir: 'desc' } : null,
    );
    setPage(1);
  };

  const [sheetOpen, setSheetOpen] = useState(false);
  const comment = useCommentOnCreate('products', createOnly || sheetOpen);
  const [gstDialogOpen, setGstDialogOpen] = useState(false);
  // Set once the user types a GST % themselves; until then it follows the category suggestion.
  const [gstManual, setGstManual] = useState(false);
  const canEditProducts = hasPermission(user, 'product:write');
  // The phone layout leans on this: below 640px the list renders as cards.
  // Cards replace the table wherever the table is hidden (below lg), so tablets no longer get an empty list.
  const isCardScreen = useMediaQuery('(max-width: 1023px)');
  const [viewingProduct, setViewingProduct] = useState<Product | null>(null);
  // The product whose sales report is open (from its details or the row's chart button).
  const [salesProduct, setSalesProduct] = useState<Product | null>(null);
  const canSeeSales = hasPermission(user, 'report:view');
  const linkedProduct = useProduct(createOnly ? '' : searchParams.get('record') ?? '');
  useEffect(() => { if (linkedProduct.data) setViewingProduct(linkedProduct.data); }, [linkedProduct.data]);
  useEffect(() => { if (linkedProduct.isError) toast.error('This product is unavailable or you do not have access.'); }, [linkedProduct.isError]);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<Product | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  // Confirmation index for plant removal. Null means no dialog open.
  // We only prompt when the row corresponds to a plant that already exists
  // on the edited product, since dropping a fresh row before save is harmless.
  const [pendingPlantRemoval, setPendingPlantRemoval] = useState<{
    index: number;
    existingShopId: string | null;
  } | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importDryRun, setImportDryRun] = useState(false);
  const [lastImportReport, setLastImportReport] = useState<BulkProductImportResult | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const { pulseClass, triggerPulse } = useSuccessPulse();

  const customFields = useCustomFields('products');
  const [customFieldFilters, setCustomFieldFilters] = useState<CustomFieldValues>({});
  const changeCustomFieldFilter = useCallback((key: string, value: unknown) => {
    setCustomFieldFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }, []);

  const filters: ProductFilters = {
    page,
    limit: PAGE_SIZE,
    customFieldFilter: customFieldFilterParam(customFieldFilters),
    search: debouncedSearch || undefined,
    category: categoryFilter !== 'all' ? categoryFilter : undefined,
    isActive: statusFilter === 'all' ? undefined : statusFilter === 'active',
    shopId: listShopId,
    sortBy: sort?.by,
    sortDir: sort?.dir,
  };

  const { data, isLoading, isError } = useProducts(filters);
  const isSearchPending = search !== debouncedSearch || (isLoading && search.trim().length > 0);
  const statsQuery = useProducts({
    page: 1,
    limit: STATS_FETCH_LIMIT,
    shopId: listShopId,
  });
  const { categories: categoryConfig, addCategory } = useProductCategories();
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [quickCategory, setQuickCategory] = useState({ name: '', description: '', defaultHsnCode: '' });
  const [hsnSuggestion, setHsnSuggestion] = useState<HsnSuggestion | null>(null);
  const [hsnLookupDebounced, setHsnLookupDebounced] = useState('');
  const createProduct = useCreateProduct();
  const updateProduct = useUpdateProduct();
  const deleteProduct = useDeleteProduct();
  const bulkProductImport = useBulkProductImport();
  const deleteImpactQuery = useProductDeletionImpact(deleteTarget?.id);

  const items: Product[] = useMemo(() => data?.items ?? [], [data?.items]);
  const meta = data?.meta ?? { total: 0, page: 1, limit: PAGE_SIZE, totalPages: 1 };
  const catalogTotal = meta.total;

  // Keep an open detail sheet in step with the refetched list (after an edit
  // or a status change), instead of showing the row as it was when opened.
  useEffect(() => {
    setViewingProduct((current) => {
      if (!current) return current;
      const fresh = items.find((product) => product.id === current.id);
      return fresh && fresh.updatedAt !== current.updatedAt ? fresh : current;
    });
  }, [items]);

  const lowStockRows = useMemo(() => {
    const rows = statsQuery.data?.items ?? items;
    return rows.filter((product) => product.isActive && lowStockPlantCount(product, listShopId) > 0);
  }, [statsQuery.data?.items, items, listShopId]);

  // The Out of Stock card's list: the products with nothing on hand.
  const outOfStockRows = useMemo(() => {
    const rows = statsQuery.data?.items ?? items;
    return rows.filter((product) => product.isActive && isOutOfStock(resolveProductStock(product, listShopId)));
  }, [statsQuery.data?.items, items, listShopId]);

  const tableItems = lowStockFilter
    ? sortProductsInMemory(lowStockRows, sort)
    : outOfStockFilter
      ? sortProductsInMemory(outOfStockRows, sort)
      : items;

  const stats = useMemo(() => {
    const statsRows = statsQuery.data?.items ?? [];
    const rows = statsRows.length > 0 ? statsRows : items;
    const total = statsQuery.data?.meta.total ?? meta.total ?? rows.length;

    let active = 0;
    let lowStock = 0;
    let outOfStock = 0;
    for (const product of rows) {
      if (!product.isActive) continue;
      active += 1;
      // Counted per store, like Low Stock Items on the Stock overview.
      lowStock += lowStockPlantCount(product, listShopId);
      if (isOutOfStock(resolveProductStock(product, listShopId))) outOfStock += 1;
    }

    return { total, active, lowStock, outOfStock };
  }, [statsQuery.data, items, meta.total, listShopId]);

  const knownProductCodes = useMemo(
    () =>
      new Set(
        (statsQuery.data?.items ?? items)
          .map((product) => normalizeProductCode(product.productCode))
          .filter(Boolean),
      ),
    [items, statsQuery.data],
  );

  const nextAvailableProductCode = useCallback(
    (prefix: string, reservedCodes: Iterable<string> = []) =>
      nextProductCodeForPrefix(prefix, [...knownProductCodes, ...reservedCodes]),
    [knownProductCodes],
  );

  const isDuplicateProductCodeError = useCallback((error: unknown) => {
    const message =
      (
        error as {
          response?: { data?: { error?: { message?: string } } };
          message?: string;
        }
      ).response?.data?.error?.message ??
      (error as Error).message ??
      '';
    return /product code/i.test(message) && /(exist|unique|duplicate)/i.test(message)
      || (/unique constraint failed/i.test(message) && /product[_\s]?code/i.test(message));
  }, []);

  const createProductWithResolvedCode = useCallback(
    async (
      payload: Omit<CreateProductPayload, 'productCode'> & { productCode?: string },
      categoryName: string,
      reservedCodes: Set<string>,
    ) => {
      const prefix =
        categoryConfig.find((category) => category.name === categoryName)?.skuPrefix ?? 'PRD';
      let candidateCode =
        payload.productCode?.trim()
          ? normalizeProductCode(payload.productCode)
          : nextAvailableProductCode(prefix, reservedCodes);
      const usingAutoCode = !payload.productCode?.trim();

      for (let attempt = 0; attempt < 10; attempt += 1) {
        try {
          const created = await createProduct.mutateAsync({
            ...payload,
            productCode: candidateCode,
          });
          reservedCodes.add(candidateCode);
          return created;
        } catch (error) {
          if (!usingAutoCode || !isDuplicateProductCodeError(error) || attempt === 9) {
            throw error;
          }
          reservedCodes.add(candidateCode);
          candidateCode = nextAvailableProductCode(prefix, reservedCodes);
        }
      }

      throw new Error('Could not generate a unique SKU');
    },
    [categoryConfig, createProduct, isDuplicateProductCodeError, nextAvailableProductCode],
  );

  async function onExportCsv() {
    if (!checkExportAllowed()) return;
    const allColumns: (CsvColumn<Product> & { field?: string })[] = [
      { header: 'SKU', value: (r) => r.productCode },
      { header: 'Name', value: (r) => r.description },
      { header: 'Category', value: (r) => r.category },
      { header: 'Brand', field: 'brand', value: (r) => r.brand ?? '' },
      { header: 'Tax Preference', value: (r) => formatTaxPreference(r.taxPreference) },
      { header: 'Unit', value: (r) => r.uom },
      { header: 'Selling Price', value: (r) => r.sellingPrice },
      { header: 'Cost Price', value: (r) => r.purchasePrice },
      {
        header: 'Stock',
        value: (r) => resolveProductStock(r, listShopId),
      },
      { header: 'Status', value: (r) => (r.isActive ? 'Active' : 'Inactive') },
    ];
    const columns = visibleCsvColumns(allColumns, productFields.isHidden);
    // Export every product matching the current filters, not just this page.
    try {
      const rows = await fetchAllProducts({ ...filters, page: undefined, limit: undefined });
      downloadCsv('products.csv', toCsv(rows, columns));
      toast.success(`Exported ${rows.length} products`);
    } catch {
      toast.error('Export failed');
    }
  }

  const productFields = useModuleFields('products');
  const guestHouse = useIsGuestHouse();
  // A new product starts at 0% GST on the Guest house template (it sells without GST); others start at the usual rate.
  const createDefaults = useMemo<FormShape>(() => (guestHouse ? { ...defaultValues, gstRate: 0 } : defaultValues), [guestHouse]);
  const customFieldForm = useCustomFieldForm('products');
  const form = useForm<FormShape>({
    resolver: formResolver(productSchema),
    defaultValues,
  });
  const [skuNumber, setSkuNumber] = useState('');

  const plantsArray = useFieldArray({ control: form.control, name: 'plants' });
  const specsArray = useFieldArray({ control: form.control, name: 'specifications' });
  const watchedPlants = useWatch({ control: form.control, name: 'plants' }) ?? [];
  const takenShopIds = new Set(watchedPlants.map((p) => p?.shopId).filter(Boolean) as string[]);
  const allPlantsAssigned = shopList.length > 0 && watchedPlants.length >= shopList.length;

  // When editing, removing a row that's already saved is destructive — the
  // server will hard-delete or deactivate. Prompt before doing it. For freshly
  // appended rows (no matching shopId on the original product), drop silently.
  const requestPlantRemoval = (index: number) => {
    const plantShopId = watchedPlants[index]?.shopId ?? '';
    const existsOnServer =
      !!editingProduct &&
      !!plantShopId &&
      editingProduct.plants.some((plant) => plant.shopId === plantShopId);
    if (existsOnServer) {
      setPendingPlantRemoval({ index, existingShopId: plantShopId });
    } else {
      plantsArray.remove(index);
    }
  };

  const confirmPlantRemoval = () => {
    if (!pendingPlantRemoval) return;
    plantsArray.remove(pendingPlantRemoval.index);
    setPendingPlantRemoval(null);
  };

  const pendingPlantShopName = pendingPlantRemoval?.existingShopId
    ? shopList.find((s) => s.id === pendingPlantRemoval.existingShopId)?.shopName ?? 'this plant'
    : 'this plant';

  const selectedCategory = form.watch('category');
  const watchedDescription = form.watch('description');
  const watchedHsnCode = form.watch('hsnCode');
  const selectedCategoryConfig = categoryConfig.find((c) => c.name === selectedCategory);
  const currentPrefix = selectedCategoryConfig?.skuPrefix ?? 'PRD';

  const hsnLookupRaw = useMemo(() => {
    const hsn = (watchedHsnCode ?? '').trim();
    const desc = (watchedDescription ?? '').trim();
    if (/^\d{3,}$/.test(hsn)) return hsn;
    if (desc.length >= 3) return desc;
    return '';
  }, [watchedHsnCode, watchedDescription]);

  useEffect(() => {
    const timer = window.setTimeout(() => setHsnLookupDebounced(hsnLookupRaw), 400);
    return () => window.clearTimeout(timer);
  }, [hsnLookupRaw]);

  const gstHsnQuery = useGstHsnSearch(hsnLookupDebounced, sheetOpen || createOnly);

  // GST % suggested from the category and item name (GST 2.0 slabs).
  const gstRules = useGstCategoryRules(sheetOpen || createOnly);
  const watchedGstRate = form.watch('gstRate');
  const gstSuggestion = useMemo(
    () =>
      gstRules.data && (selectedCategory || watchedDescription?.trim())
        ? suggestGstRate(gstRules.data, { category: selectedCategory, description: watchedDescription })
        : null,
    [gstRules.data, selectedCategory, watchedDescription],
  );
  useEffect(() => {
    // The Guest house template keeps 0% unless the rate is typed or the suggestion is applied.
    if (!gstSuggestion || gstManual || guestHouse) return;
    // Editing: keep the saved rate until the category or name is changed.
    if (
      editingProduct &&
      selectedCategory === editingProduct.category &&
      watchedDescription === editingProduct.description
    ) {
      return;
    }
    if (Number(form.getValues('gstRate')) !== gstSuggestion.rate) {
      form.setValue('gstRate', gstSuggestion.rate, { shouldValidate: true, shouldDirty: true });
    }
  }, [gstSuggestion, gstManual, guestHouse, editingProduct, selectedCategory, watchedDescription, form]);
  // The template is read after the form opens: a new product not yet given a rate moves to 0% once it is known.
  useEffect(() => {
    if (guestHouse && !editingProduct && !gstManual && Number(form.getValues('gstRate')) !== 0) {
      form.setValue('gstRate', 0, { shouldValidate: true });
    }
  }, [guestHouse, editingProduct, gstManual, form]);
  const applyGstSuggestion = () => {
    if (!gstSuggestion) return;
    // On the Guest house template the applied rate is kept (not put back to 0%).
    setGstManual(guestHouse);
    form.setValue('gstRate', gstSuggestion.rate, { shouldValidate: true, shouldDirty: true });
  };

  const refreshHsnSuggestion = useCallback(() => {
    const gstTop = gstHsnQuery.data?.[0];
    if (gstTop) {
      setHsnSuggestion({
        code: gstTop.code,
        description: gstTop.description,
        source: 'gst',
        confidence: 'high',
      });
      return;
    }
    const suggestion = resolveHsnSuggestion({
      description: watchedDescription ?? '',
      categoryName: selectedCategory,
      categoryDefaultHsn: selectedCategoryConfig?.defaultHsnCode,
    });
    setHsnSuggestion(suggestion);
  }, [
    gstHsnQuery.data,
    selectedCategory,
    selectedCategoryConfig?.defaultHsnCode,
    watchedDescription,
  ]);

  useEffect(() => {
    refreshHsnSuggestion();
  }, [refreshHsnSuggestion]);

  const applyHsnSuggestion = () => {
    if (!hsnSuggestion) return;
    form.setValue('hsnCode', hsnSuggestion.code, { shouldValidate: true, shouldDirty: true });
  };

  const applyHsnCode = (code: string) => {
    form.setValue('hsnCode', code, { shouldValidate: true, shouldDirty: true });
  };

  const hsnSuggestionSourceLabel = (source: HsnSuggestion['source']) => {
    if (source === 'gst') return 'from GST portal';
    if (source === 'category') return 'from category';
    return 'from product name';
  };

  const composedProductCode = `${currentPrefix}${skuNumber}`;

  useEffect(() => {
    if (!editingProduct) {
      form.setValue('productCode', composedProductCode, { shouldValidate: true });
    }
  }, [composedProductCode, editingProduct, form]);

  async function handleQuickCategoryCreate() {
    const name = quickCategory.name.trim();
    if (!name) {
      toast.error('Category name is required');
      return;
    }
    if (categoryConfig.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      toast.error('A category with this name already exists');
      return;
    }
    const entry = buildProductCategoryEntry(
      name,
      categoryConfig,
      quickCategory.description,
      quickCategory.defaultHsnCode,
    );
    let saved;
    try {
      saved = await addCategory(entry);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not create the category'));
      return;
    }
    form.setValue('category', saved.name, { shouldValidate: true, shouldDirty: true });
    setQuickCategory({ name: '', description: '', defaultHsnCode: '' });
    setHsnSuggestion(
      entry.defaultHsnCode
        ? {
            code: entry.defaultHsnCode,
            description: `${entry.name} (category default)`,
            source: 'category',
            confidence: 'high',
          }
        : null,
    );
    setCategoryDialogOpen(false);
    toast.success(`Category "${entry.name}" created`);
  }

  const resetCreateForm = () => {
    setEditingProduct(null);
    setGstManual(false);
    // Admins must explicitly pick a plant; auto-selecting the first shop often
    // assigns the wrong plant so the product never appears under the intended filter.
    const defaultPlantShopId = isShopOnlyUser(user) ? user!.shopId! : '';
    customFieldForm.reset();
    form.reset({
      ...createDefaults,
      plants: [
        {
          ...emptyPlant,
          shopId: defaultPlantShopId,
        },
      ],
    });
    setSkuNumber('');
  };

  const openCreate = () => {
    if (createOnly) {
      resetCreateForm();
      return;
    }
    navigate('/products/new');
  };

  useEffect(() => {
    if (createOnly) {
      resetCreateForm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset once on create page mount
  }, [createOnly]);

  // A new product's entries are kept as a draft on this device until it is created or
  // cancelled, so leaving for another section and coming back brings them back.
  // Declared after the mount reset above so a saved draft is put back after it.
  const watchedForm = useWatch({ control: form.control });
  const productDraft = useFormDraft(
    createOnly ? 'product' : null,
    { form: watchedForm, skuNumber, gstManual, custom: customFieldForm.values },
    (saved) => {
      form.reset({ ...createDefaults, ...(saved.form as Partial<FormShape>) });
      setSkuNumber(saved.skuNumber ?? '');
      setGstManual(Boolean(saved.gstManual));
      for (const [key, value] of Object.entries(saved.custom ?? {})) customFieldForm.setValue(key, value);
    },
  );

  const openEdit = (product: Product) => {
    setEditingProduct(product);
    setGstManual(false);
    customFieldForm.reset(product);
    form.reset(productToFormValues(product));
    const matchedPrefix = categoryConfig.find((c) => product.productCode.startsWith(c.skuPrefix))?.skuPrefix ?? '';
    const suffix = matchedPrefix ? product.productCode.slice(matchedPrefix.length) : '';
    setSkuNumber(/^\d+$/.test(suffix) ? suffix : '');
    setSheetOpen(true);
  };

  // Synchronous guard against a second submit (double click, Enter + click)
  // before React re-renders the disabled button.
  const submitLockRef = useRef(false);

  const onSubmit = async (rawValues: FormShape) => {
    if (submitLockRef.current) return;
    if (!customFieldForm.validate()) return;
    submitLockRef.current = true;
    try {
      const enteredSkuNumber = skuNumber.trim();
      const finalProductCode = editingProduct
        ? rawValues.productCode
        : enteredSkuNumber
          ? composedProductCode
          : nextAvailableProductCode(currentPrefix);
      if (!rawValues.plants.some((p) => p.shopId?.trim())) {
        toast.error('Select a plant — products only appear for shops they are assigned to');
        return;
      }
      const missing = missingFieldsMessage(productFields.missing(rawValues), PRODUCT_FIELD_LABELS);
      if (missing) {
        toast.error(missing);
        return;
      }
      const values = formShapeToProductFormValues(rawValues, finalProductCode, productFields.isHidden);
      const serialFields = {
        ...(serialsOn ? { isSerialised: Boolean(rawValues.isSerialised), warrantyMonths: rawValues.warrantyMonths?.trim() ? Number(rawValues.warrantyMonths) : null } : {}),
        expiryTracking: rawValues.expiryTracking ?? 'OPTIONAL',
      };

      if (editingProduct) {
        const payload = mapProductFormToPayload({
          values,
          finalProductCode,
          mode: 'update',
        });
        await updateProduct.mutateAsync({
          id: editingProduct.id,
          ...payload,
          ...serialFields,
          ...customFieldForm.payload(),
        });
        toast.success('Product updated successfully');
        setSheetOpen(false);
      } else {
        const payload = mapProductFormToPayload({
          values,
          finalProductCode,
          mode: 'create',
        });
        const created = await createProductWithResolvedCode(
          {
            ...payload,
            ...serialFields,
            ...customFieldForm.payload(),
            productCode: enteredSkuNumber ? finalProductCode : undefined,
          },
          rawValues.category,
          new Set<string>(),
        );
        const plantName =
          shopList.find((s) => s.id === created.plants[0]?.shopId)?.shopName ?? 'selected plant';
        triggerPulse();
        showActionSuccess({
          message: `Product ${created.productCode} created for ${plantName}. It appears in the list below.`,
        });
        setPage(1);
        setSearch('');
        setCategoryFilter('all');
        setStatusFilter('all');
        if (!isShopOnlyUser(user)) {
          setListShopFilter('all');
        }
        productDraft.clear();
        await comment.send(created.id);
        if (createOnly) {
          navigate('/products');
        } else {
          setSheetOpen(false);
        }
      }
      form.reset(createDefaults);
      customFieldForm.reset();
      setEditingProduct(null);
    } catch (err: unknown) {
      if (customFieldForm.showApiErrors(err)) return;
      // The form stays open with the user's input so they can correct and retry.
      toast.error(
        getApiErrorMessage(err, editingProduct ? 'Failed to update product' : 'Failed to create product'),
      );
    } finally {
      submitLockRef.current = false;
    }
  };

  const onInvalid = () => {
    toast.error('Some fields need attention. Check the highlighted fields and try again.');
  };

  /** Flips the product's active flag; true only once the API has saved it. */
  const handleToggleStatus = async (product: Product): Promise<boolean> => {
    const newStatus = !product.isActive;
    try {
      await updateProduct.mutateAsync({ id: product.id, isActive: newStatus });
      toast.success(
        `${product.description} ${newStatus ? 'activated' : 'deactivated'}`,
      );
      return true;
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to update product status'));
      return false;
    } finally {
      setDeactivateTarget(null);
    }
  };

  const handleDeleteProduct = async () => {
    if (!deleteTarget) return;

    try {
      await deleteProduct.mutateAsync(deleteTarget.id);
      toast.success(`${deleteTarget.description} deleted successfully`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to delete product'));
    }
  };

  const handleDeactivateInstead = async () => {
    if (!deleteTarget) return;
    try {
      await updateProduct.mutateAsync({ id: deleteTarget.id, isActive: false });
      toast.success(`${deleteTarget.description} deactivated`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to deactivate product'));
    }
  };

  const isMutating =
    createProduct.isPending || updateProduct.isPending || form.formState.isSubmitting;

  const downloadProductTemplate = () => {
    const fixedShop = user?.shopId
      ? shopList.find((s) => s.id === user.shopId)?.shopNumber
      : undefined;
    const sampleShopNumber = fixedShop ?? shopList[0]?.shopNumber ?? '';
    const sampleShopId =
      user?.shopId ?? shopList.find((s) => s.shopNumber === sampleShopNumber)?.id ?? shopList[0]?.id;
    const sampleLocation = importStorageLocations.find(
      (loc) => loc.isActive && (!sampleShopId || loc.shopId === sampleShopId),
    );
    const options = {
      blanksAllowed: guestHouse,
      fixedShopNumber: fixedShop,
      sampleShopNumber,
      sampleStorageLocationCode: sampleLocation?.code ?? '',
      categories: categoryConfig.map((c) => c.name),
      shopNumbers: shopList.map((s) => `${s.shopNumber} — ${s.shopName}`),
      storageLocations: importStorageLocations.map((loc) => {
        const shop = shopList.find((s) => s.id === loc.shopId);
        return {
          shopNumber: shop?.shopNumber ?? '',
          shopName: shop?.shopName ?? '',
          code: loc.code,
          name: loc.name,
          isActive: loc.isActive,
        };
      }),
    };
    // Loaded on the click: few people need it, and this page's file is part of nearly every page.
    void import('@/lib/product-import-template')
      .then(({ downloadProductImportTemplate }) => downloadProductImportTemplate(options))
      .then(() => toast.success('Template downloaded — fill the Products sheet (see Storage Locations sheet for codes)'))
      .catch((error: unknown) => toast.error(getApiErrorMessage(error, 'Could not build the template')));
  };

  const parseBoolean = (value: unknown, fallback = true) => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    const normalized = String(value ?? '').trim().toLowerCase();
    if (!normalized) return fallback;
    return ['true', 'yes', '1', 'active'].includes(normalized);
  };

  const normalizeImportKey = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');

  const getByNormalizedKey = (row: Record<string, unknown>, key: string) => {
    const target = normalizeImportKey(key);
    const entry = Object.entries(row).find(
      ([k]) => normalizeImportKey(k) === target,
    );
    return entry?.[1];
  };

  const getImportValue = (
    row: Record<string, unknown>,
    aliases: readonly string[],
  ) => {
    for (const alias of aliases) {
      const value = getByNormalizedKey(row, alias);
      if (value !== undefined) return value;
    }
    return undefined;
  };

  // Blank cells stay blank only on the Guest house template; elsewhere every row must be filled in.
  const blanksAllowed = guestHouse;
  const isBlankCell = (value: unknown) => value === '' || value === undefined || value === null || (typeof value === 'string' && !value.trim());

  const parseImportNumber = (value: unknown, fallback = 0) => {
    if (value === '' || value === undefined || value === null) return fallback;
    if (typeof value === 'number') return value;
    const normalized = String(value)
      .trim()
      .replace(/,/g, '')
      .replace(/[^\d.-]/g, '');
    if (!normalized) return fallback;
    return Number(normalized);
  };

  const parseImportDate = (XLSX: XlsxModule, value: unknown): string | undefined => {
    if (value === '' || value === undefined || value === null) return undefined;
    if (typeof value === 'number' && Number.isFinite(value)) {
      const parsed = XLSX.SSF.parse_date_code(value);
      if (parsed) {
        return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      }
    }
    const raw = String(value).trim();
    if (!raw) return undefined;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (dmy) {
      return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    }
    return undefined;
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsImporting(true);
    try {
      const buffer = await file.arrayBuffer();
      const XLSX = await import('xlsx');
      // codepage 65001: CSV files are UTF-8 — without it Tamil and other scripts come out as question marks.
      const workbook = XLSX.read(buffer, { type: 'array', raw: file.name.toLowerCase().endsWith('.csv'), dateNF: 'yyyy-mm-dd', codepage: 65001 });
      const productsSheetName =
        workbook.SheetNames.find((name) => name.trim().toLowerCase() === 'products') ??
        workbook.SheetNames[0];
      if (!productsSheetName) {
        toast.error('No worksheet found in the uploaded file');
        return;
      }

      const worksheet = workbook.Sheets[productsSheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: '' });
      if (rows.length === 0) {
        toast.error('Excel file is empty');
        return;
      }

      const payloadRows: BulkProductImportRow[] = rows.map((row, index) => {
        const rowNumber = index + 2;
        const code = String(getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.productCode) ?? '').trim();
        const description = String(
          getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.description) ?? '',
        ).trim();
        const category = String(getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.category) ?? '').trim();
        const uom =
          normalizeUom(String(getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.uom) ?? '')) || 'pcs';
        // Guest house: a blank cell is not sent (0 on a new product, the current value on an update); elsewhere it is required.
        const purchasePriceRaw = getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.purchasePrice);
        const purchasePrice = blanksAllowed && isBlankCell(purchasePriceRaw) ? undefined : parseImportNumber(purchasePriceRaw, Number.NaN);
        // Guest house: a blank cell is not sent (0 on a new product, the current value on an update); elsewhere it is required.
        const sellingPriceRaw = getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.sellingPrice);
        const sellingPrice = blanksAllowed && isBlankCell(sellingPriceRaw) ? undefined : parseImportNumber(sellingPriceRaw, Number.NaN);
        // Guest house: a blank cell is not sent (0 on a new product, the current value on an update); elsewhere it is required.
        const openingStockRaw = getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.openingStock);
        const openingStock = blanksAllowed && isBlankCell(openingStockRaw) ? undefined : parseImportNumber(openingStockRaw, Number.NaN);
        // Guest house: a blank cell is not sent (0 on a new product, the current value on an update); elsewhere it is required.
        const minStockLevelRaw = getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.minStockLevel);
        const minStockLevel = blanksAllowed && isBlankCell(minStockLevelRaw) ? undefined : parseImportNumber(minStockLevelRaw, Number.NaN);
        const reorderQtyRaw = getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.reorderQty);
        const reorderQty =
          reorderQtyRaw === '' || reorderQtyRaw === undefined || reorderQtyRaw === null
            ? undefined
            : parseImportNumber(reorderQtyRaw, Number.NaN);
        const maxStockRaw = getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.maxStockLevel);
        const maxStockLevel =
          maxStockRaw === '' || maxStockRaw === undefined || maxStockRaw === null
            ? undefined
            : parseImportNumber(maxStockRaw, Number.NaN);
        const hsnCode = String(getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.hsnCode) ?? '').trim();
        const materialGroup = String(
          getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.materialGroup) ?? '',
        ).trim();
        const drawingReference = String(
          getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.drawingReference) ?? '',
        ).trim();
        const brand = String(getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.brand) ?? '').trim();
        const taxPreferenceRaw = String(
          getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.taxPreference) ?? '',
        )
          .trim()
          .toLowerCase();
        const taxPreference =
          taxPreferenceRaw === 'non-taxable' ||
          taxPreferenceRaw === 'non taxable' ||
          taxPreferenceRaw === 'nontaxable' ||
          taxPreferenceRaw === 'non_taxable'
            ? ('NON_TAXABLE' as const)
            : ('TAXABLE' as const);
        const isActive = parseBoolean(
          getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.isActive),
          true,
        );
        const shopValue = String(getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.shop) ?? '').trim();
        const storageLocationCode = String(
          getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.storageLocation) ?? '',
        ).trim();

        if (!blanksAllowed && !description) throw new Error(`Row ${rowNumber}: Description is required`);
        if (!blanksAllowed && !category) throw new Error(`Row ${rowNumber}: Category is required`);
        if (hsnCode && !/^\d{4}(\d{2}){0,2}$/.test(hsnCode)) {
          throw new Error(`Row ${rowNumber}: HSN code must be 4, 6, or 8 digits`);
        }
        if (!uom) throw new Error(`Row ${rowNumber}: Unit of Measure is required`);
        const importMissing = blanksAllowed
          ? null
          : missingFieldsMessage(productFields.missing({ hsnCode, materialGroup, drawingReference, brand }), PRODUCT_FIELD_LABELS);
        if (importMissing) throw new Error(`Row ${rowNumber}: ${importMissing}`);
        if (purchasePrice !== undefined && (!Number.isFinite(purchasePrice) || purchasePrice < 0)) {
          throw new Error(`Row ${rowNumber}: Invalid Purchase Price`);
        }
        if (sellingPrice !== undefined && (!Number.isFinite(sellingPrice) || sellingPrice < 0)) {
          throw new Error(`Row ${rowNumber}: Invalid Selling Price`);
        }
        if (openingStock !== undefined && (!Number.isFinite(openingStock) || openingStock < 0)) {
          throw new Error(`Row ${rowNumber}: Invalid Opening Stock`);
        }
        const batchNumber = String(
          getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.batchNumber) ?? '',
        ).trim();
        const expiryDate = parseImportDate(
          XLSX,
          getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.expiryDate),
        );
        // Batch and expiry are optional for imported opening stock (most goods never expire); a date that is given must be a date.
        const rawExpiry = getImportValue(row, PRODUCT_IMPORT_FIELD_ALIASES.expiryDate);
        if (rawExpiry !== undefined && rawExpiry !== null && String(rawExpiry).trim() !== '' && !expiryDate) {
          throw new Error(`Row ${rowNumber}: Expiry Date is not a date (use YYYY-MM-DD)`);
        }
        if (minStockLevel !== undefined && (!Number.isFinite(minStockLevel) || minStockLevel < 0)) {
          throw new Error(`Row ${rowNumber}: Invalid Min Stock Level`);
        }
        if (
          reorderQty !== undefined &&
          (!Number.isFinite(reorderQty) || reorderQty < 0)
        ) {
          throw new Error(`Row ${rowNumber}: Invalid Reorder Qty`);
        }
        if (
          maxStockLevel !== undefined &&
          (!Number.isFinite(maxStockLevel) || maxStockLevel < 0)
        ) {
          throw new Error(`Row ${rowNumber}: Invalid Max Stock Level`);
        }

        return {
          productCode: code ? normalizeProductCode(code) : undefined,
          shopNumber: shopValue || undefined,
          storageLocationCode: storageLocationCode || undefined,
          description,
          category,
          hsnCode: productFields.isHidden('hsnCode') ? undefined : hsnCode || undefined,
          materialGroup: productFields.isHidden('materialGroup') ? undefined : materialGroup || undefined,
          drawingReference: productFields.isHidden('drawingReference') ? undefined : drawingReference || undefined,
          brand: productFields.isHidden('brand') ? undefined : brand || undefined,
          taxPreference,
          purchasePrice,
          sellingPrice,
          openingStock,
          batchNumber: batchNumber || undefined,
          expiryDate,
          minStockLevel,
          maxStockLevel,
          reorderQty,
          uom,
          isActive,
        };
      });

      const result = await bulkProductImport.mutateAsync({
        rows: payloadRows,
        validateOnly: importDryRun,
      });
      setLastImportReport(result);

      if (result.failed > 0) {
        toast.error(
          `${result.failed} row(s) failed. ${result.validateOnly ? result.validated : result.created + result.updated} row(s) processed successfully.`,
        );
      } else {
        toast.success(
          result.validateOnly
            ? `${result.validated} row(s) validated successfully`
            : `${result.created} created and ${result.updated} updated successfully`,
        );
      }
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to process Excel file'));
    } finally {
      setIsImporting(false);
      event.target.value = '';
    }
  };

  const openImportPicker = (dryRun: boolean) => {
    setImportDryRun(dryRun);
    importInputRef.current?.click();
  };

  const downloadImportResults = () => {
    if (!lastImportReport) return;
    const columns: CsvColumn<BulkProductImportResult['results'][number]>[] = [
      { header: 'Row', value: (row) => row.row },
      { header: 'Status', value: (row) => row.status },
      { header: 'Action', value: (row) => row.action },
      { header: 'Product Code', value: (row) => row.productCode },
      { header: 'Plant', value: (row) => row.shopNumber },
      { header: 'Message', value: (row) => row.message },
      { header: 'Warnings', value: (row) => row.warnings.join(' | ') },
    ];
    downloadCsv('product-import-results.csv', toCsv(lastImportReport.results, columns));
    toast.success('Import results exported');
  };

  function renderProductForm(onCancel: () => void) {
    return (
<form onSubmit={form.handleSubmit(onSubmit, onInvalid)} className={cn('space-y-3', !createOnly && 'mt-3')} noValidate {...productDraft.bind}>
  {createOnly && <DraftNotice draft={productDraft} />}
  {/* 1. Product Information */}
  <section className="space-y-3 rounded-xl border border-border bg-card p-3">
    <h3 className="text-sm font-semibold text-foreground">Product Information</h3>
    <FormRows>
      <div className="fr-lg">
        <Label htmlFor="description">Product Name *</Label>
        <Input
          id="description"
          {...form.register('description')}
          placeholder="e.g. Stainless Steel Bolt M8"
        />
        {form.formState.errors.description && (
          <p className="text-xs text-destructive">
            {form.formState.errors.description.message}
          </p>
        )}
      </div>
      <div className="fr-md">
        <Label htmlFor="category">Category *</Label>
        <Controller
          control={form.control}
          name="category"
          render={({ field }) => (
            <Select
              value={field.value}
              onValueChange={(v) => {
                if (v === CREATE_CATEGORY_OPTION) {
                  setCategoryDialogOpen(true);
                  return;
                }
                field.onChange(v);
              }}
            >
              <SelectTrigger id="category">
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem
                  value={CREATE_CATEGORY_OPTION}
                  className="font-medium text-primary"
                >
                  + Create new category
                </SelectItem>
                {categoryConfig.map((c) => (
                  <SelectItem key={c.code} value={c.name}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {form.formState.errors.category && (
          <p className="text-xs text-destructive">
            {form.formState.errors.category.message}
          </p>
        )}
      </div>
      <div className="fr-lg">
        <Label htmlFor="productCode">SKU</Label>
        {editingProduct ? (
          <Input id="productCode" {...form.register('productCode')} disabled />
        ) : (
          <div className="grid grid-cols-[80px_1fr] gap-2">
            <Input value={currentPrefix} disabled aria-label="SKU prefix (from category)" />
            <Input
              id="productCode"
              inputMode="numeric"
              placeholder="Auto-generated if blank"
              value={skuNumber}
              onChange={(e) => setSkuNumber(e.target.value.replace(/\D/g, ''))}
            />
          </div>
        )}
        {!editingProduct && (
          <p className="text-xs text-muted-foreground">
            Prefix comes from category. Enter digits or leave the number blank to auto-generate the next SKU.
          </p>
        )}
        {form.formState.errors.productCode && (
          <p className="text-xs text-destructive">
            {form.formState.errors.productCode.message}
          </p>
        )}
      </div>
      <div className="fr-sm">
        <Label htmlFor="uom">Unit of Measure *</Label>
        <Controller
          control={form.control}
          name="uom"
          render={({ field }) => (
            <Select value={normalizeUom(field.value)} onValueChange={field.onChange}>
              <SelectTrigger id="uom" aria-label="Unit of Measure">
                <SelectValue placeholder="Select unit" />
              </SelectTrigger>
              <SelectContent>
                {uomOptionsFor(field.value).map((u) => (
                  <SelectItem key={u.value} value={u.value}>
                    {u.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {form.formState.errors.uom && (
          <p className="text-xs text-destructive">
            {form.formState.errors.uom.message}
          </p>
        )}
      </div>
      {editingProduct ? (
        <ProductImageUpload
          productId={editingProduct.id}
          imageUrl={editingProduct.imageUrl}
          onChanged={(img) =>
            setEditingProduct((prev) => (prev ? { ...prev, ...img } : prev))
          }
        />
      ) : null}
      {!productFields.isHidden('hsnCode') && (
        <div className="fr-sm relative">
          <Label htmlFor="hsnCode">{fieldLabel('HSN Code', productFields.isRequired('hsnCode'))}</Label>
          <Input
            id="hsnCode"
            inputMode="numeric"
            maxLength={8}
            {...form.register('hsnCode')}
            placeholder="e.g. 84314900"
          />
          {form.formState.errors.hsnCode ? (
            <p className="text-xs text-destructive">
              {form.formState.errors.hsnCode.message}
            </p>
          ) : /^\d{4}$/.test((watchedHsnCode ?? '').trim()) ? (
            <p className="text-xs text-muted-foreground" data-testid="hsn-short-hint">
              E-invoices need the 6- or 8-digit code.
            </p>
          ) : null}
          {/* Lookups and suggestions need more room than the code: they open under the field, over the page. */}
          <div className="absolute right-0 top-full z-20 mt-1 w-[440px] max-w-[80vw] space-y-2 empty:hidden [&:has(>*)]:rounded-md [&:has(>*)]:bg-card [&:has(>*)]:p-2 [&:has(>*)]:shadow-lg">
          {gstHsnQuery.isFetching && hsnLookupDebounced.length >= 3 ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Searching GST portal…
            </p>
          ) : null}
          {gstHsnQuery.isError && hsnLookupDebounced.length >= 3 ? (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              GST portal search unavailable — using local suggestions or enter HSN manually.
            </p>
          ) : null}
          {(gstHsnQuery.data?.length ?? 0) > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-muted-foreground">
                GST portal ({gstHsnQuery.data!.length} result
                {gstHsnQuery.data!.length === 1 ? '' : 's'})
              </p>
            <ul className="max-h-64 overflow-y-auto rounded-md border border-border bg-card text-xs shadow-xs">
              {gstHsnQuery.data!.map((row) => (
                <li key={row.code} className="border-b border-border last:border-0">
                  <button
                    type="button"
                    className="flex w-full flex-col gap-0.5 px-2.5 py-2 text-left hover:bg-accent sm:flex-row sm:items-center sm:gap-2"
                    onClick={() => applyHsnCode(row.code)}
                  >
                    <span className="font-mono font-semibold text-foreground">{row.code}</span>
                    <span className="text-muted-foreground">{row.description}</span>
                  </button>
                </li>
              ))}
            </ul>
            </div>
          ) : null}
          {hsnSuggestion && watchedHsnCode?.trim() !== hsnSuggestion.code ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted px-2.5 py-2 text-xs text-foreground">
              <span>
                Suggested:{' '}
                <span className="font-mono font-semibold">{hsnSuggestion.code}</span>
                <span className="text-primary"> — {hsnSuggestion.description}</span>
                <span className="ml-1 text-primary">
                  ({hsnSuggestionSourceLabel(hsnSuggestion.source)})
                </span>
              </span>
              <Button type="button" variant="outline" size="sm" className="h-7" onClick={applyHsnSuggestion}>
                Use this HSN
              </Button>
            </div>
          ) : null}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Verify on the{' '}
            <a
              href="https://services.gst.gov.in/services/searchhsn"
              target="_blank"
              rel="noreferrer"
              className="text-primary underline"
            >
              GST HSN search
            </a>{' '}
            before invoicing.
          </p>
        </div>
      )}
    </FormRows>
  </section>

  <div className="grid items-start gap-3 xl:grid-cols-[3fr_2fr]">
  {/* 2. Pricing */}
  <section className="space-y-3 rounded-xl border border-border bg-card p-3">
    <h3 className="text-sm font-semibold text-foreground">Pricing</h3>
    <FormRows>
      <div className="fr-sm">
        <Label htmlFor="sellingPrice">Selling Price *</Label>
        <MoneyInput
          id="sellingPrice"
          {...form.register('sellingPrice')}
        />
        {form.formState.errors.sellingPrice && (
          <p className="text-xs text-destructive">
            {form.formState.errors.sellingPrice.message}
          </p>
        )}
      </div>
      <div className="fr-sm">
        <Label htmlFor="mrp">MRP</Label>
        <MoneyInput
          id="mrp"
          placeholder="Printed on the pack, if any"
          {...form.register('mrp')}
        />
        <div className="md:w-[300px]">
        {form.formState.errors.mrp ? (
          <p className="text-xs text-destructive">{form.formState.errors.mrp.message}</p>
        ) : (
          <MrpHint mrp={form.watch('mrp')} sellingPrice={form.watch('sellingPrice')} />
        )}
        </div>
      </div>
      <div className="fr-sm">
        <Label htmlFor="purchasePrice">Cost Price *</Label>
        <MoneyInput
          id="purchasePrice"
          {...form.register('purchasePrice')}
        />
        {form.formState.errors.purchasePrice && (
          <p className="text-xs text-destructive">
            {form.formState.errors.purchasePrice.message}
          </p>
        )}
      </div>
      <div className="fr-sm">
        <Label htmlFor="taxPreference">Tax Preference *</Label>
        <Controller
          control={form.control}
          name="taxPreference"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="taxPreference">
                <SelectValue placeholder="Select tax preference" />
              </SelectTrigger>
              <SelectContent>
                {TAX_PREFERENCE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {form.formState.errors.taxPreference && (
          <p className="text-xs text-destructive">
            {form.formState.errors.taxPreference.message}
          </p>
        )}
      </div>
      {/* Wide enough for the hint below; the input itself stays percentage-sized. */}
      <div className="fr-lg">
        <Label htmlFor="gstRate">Default GST %</Label>
        <Input
          id="gstRate"
          className="w-[110px]"
          type="number"
          min={0}
          max={40}
          step="any"
          {...form.register('gstRate', { onChange: () => setGstManual(true) })}
        />
        {form.formState.errors.gstRate && (
          <p className="text-xs text-destructive">{form.formState.errors.gstRate.message}</p>
        )}
        <div className="space-y-1">
        {gstSuggestion ? (
          <p className="text-xs text-muted-foreground" data-testid="gst-suggestion-hint">
            {gstSuggestionHint(gstSuggestion)}
            {Number(watchedGstRate) !== gstSuggestion.rate ? (
              <>
                {' · '}
                <button
                  type="button"
                  className="font-medium text-primary underline-offset-2 hover:underline"
                  onClick={applyGstSuggestion}
                >
                  Use {gstSuggestion.rate}%
                </button>
              </>
            ) : null}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Combined rate (e.g. 18 for 18%). Auto-fills sales order line tax when this product is selected.
        </p>
        </div>
      </div>
    </FormRows>
  </section>

  {/* 3. Technical Details */}
  <section className="space-y-3 rounded-xl border border-border bg-card p-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-foreground">Technical Details</h3>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => specsArray.append({ label: '', value: '' })}
        title="Optional {label, value} attributes, e.g. Material, Finish"
      >
        <Plus className="h-3.5 w-3.5" />
        Add Spec
      </Button>
    </div>
    <FormRows>
      {!productFields.isHidden('drawingReference') && (
        <div className="fr-md">
          <Label htmlFor="drawingReference">{fieldLabel('Drawing Reference', productFields.isRequired('drawingReference'))}</Label>
          <Input
            id="drawingReference"
            {...form.register('drawingReference')}
            placeholder="e.g. DRW-2024-001"
          />
        </div>
      )}
      {(!productFields.isHidden('materialGroup') || !productFields.isHidden('brand')) && (
      <div className="fr-pair">
        {!productFields.isHidden('materialGroup') && (
          <div className="fr-md">
            <Label htmlFor="materialGroup">{fieldLabel('Material Group', productFields.isRequired('materialGroup'))}</Label>
            <Input
              id="materialGroup"
              {...form.register('materialGroup')}
              placeholder="e.g. Stainless Steel"
            />
          </div>
        )}
        {!productFields.isHidden('brand') && (
          <div className="fr-md">
            <Label htmlFor="brand">{fieldLabel('Brand', productFields.isRequired('brand'))}</Label>
            <Input
              id="brand"
              {...form.register('brand')}
              placeholder="e.g. Bosch"
            />
          </div>
        )}
      </div>
      )}
      <div className="fr-md">
        <Label htmlFor="isActive" className="cursor-pointer">
          Active Status
        </Label>
        <div className="flex items-center gap-3">
          <Controller
            control={form.control}
            name="isActive"
            render={({ field }) => (
              <Switch
                id="isActive"
                checked={field.value}
                onCheckedChange={field.onChange}
              />
            )}
          />
          <p className="text-xs text-muted-foreground">
            Inactive products won't appear in transactions
          </p>
        </div>
      </div>
      <div className="fr-sm">
        <Label htmlFor="expiryTracking">Expiry dates</Label>
        <Controller
          control={form.control}
          name="expiryTracking"
          render={({ field }) => (
            <Select value={field.value ?? 'OPTIONAL'} onValueChange={field.onChange}>
              <SelectTrigger id="expiryTracking" aria-label="Expiry dates">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPIRY_TRACKING_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        <p className="text-xs text-muted-foreground">Required: opening stock needs its batch and expiry date</p>
      </div>
      {serialsOn ? (
        <>
          <div className="fr-lg" data-testid="product-serial-fields">
            <Label htmlFor="isSerialised" className="cursor-pointer">
              Serialised
            </Label>
            <div className="flex items-center gap-3">
              <Controller
                control={form.control}
                name="isSerialised"
                render={({ field }) => <Switch id="isSerialised" checked={Boolean(field.value)} onCheckedChange={field.onChange} />}
              />
              <p className="text-xs text-muted-foreground">Each unit has its own serial number, entered when it is received</p>
            </div>
          </div>
          <div className="fr-xs">
            <Label htmlFor="warrantyMonths">Warranty (months)</Label>
            <Input id="warrantyMonths" inputMode="numeric" placeholder="None" {...form.register('warrantyMonths')} />
            {form.formState.errors.warrantyMonths ? <p className="text-xs text-destructive">{form.formState.errors.warrantyMonths.message}</p> : null}
          </div>
        </>
      ) : null}
    </FormRows>
    {specsArray.fields.length > 0 && (
      <div className="space-y-2">
        {specsArray.fields.map((field, index) => (
          <div
            key={field.id}
            className="grid gap-2 rounded-lg border border-border bg-muted/50 p-3 sm:grid-cols-[1fr_2fr_auto]"
          >
            <Input
              aria-label={`Specification ${index + 1} label`}
              placeholder="Label (e.g. Material)"
              {...form.register(`specifications.${index}.label`)}
            />
            <Input
              aria-label={`Specification ${index + 1} value`}
              placeholder="Value (e.g. Stainless Steel)"
              {...form.register(`specifications.${index}.value`)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-destructive hover:text-destructive"
              onClick={() => specsArray.remove(index)}
              aria-label={`Remove specification ${index + 1}`}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>
    )}
  </section>
  </div>

  {/* 4. Plant & Storage Location Assignment */}
  <section className="space-y-3 rounded-xl border border-border bg-card p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-foreground">
        Plant & Storage Location Assignment
      </h3>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={allPlantsAssigned}
        onClick={() => plantsArray.append(emptyPlant)}
      >
        <Plus className="h-3.5 w-3.5" />
        Add Plant
      </Button>
    </div>
    <p className="text-xs text-muted-foreground">
      Pick the plant this product belongs to (required); it only shows for shops it is assigned to.
      Turn off <span className="font-medium text-foreground">Active</span> to keep an assignment in
      history but block new transactions; the trash icon deletes one with no transactions.
    </p>
    <div className="space-y-3">
      {plantsArray.fields.map((field, index) => (
        <PlantAssignmentRow
          key={field.id}
          control={form.control}
          index={index}
          shopOptions={shopList}
          takenShopIds={takenShopIds}
          onRemove={() => requestPlantRemoval(index)}
          removable={plantsArray.fields.length > 1}
          errors={form.formState.errors.plants?.[index] as never}
        />
      ))}
    </div>
    {form.formState.errors.plants &&
      typeof form.formState.errors.plants.message === 'string' && (
        <p className="text-xs text-destructive">
          {form.formState.errors.plants.message}
        </p>
      )}
    {shopList.length > 0 && plantsArray.fields.length === 0 && (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          if (!createOnly) setSheetOpen(false);
          navigate('/storage-locations');
        }}
      >
        Manage Storage Locations
      </Button>
    )}
  </section>

  <CustomFieldsSection form={customFieldForm} />

  {!editingProduct && <CommentOnCreate comment={comment} />}

  <div className="m-sticky-actions sticky bottom-0 z-10 -mx-1 flex justify-end gap-2 border-t border-border bg-card/95 px-1 py-3 backdrop-blur">
    <Button
      type="button"
      variant="outline"
      onClick={onCancel}
    >
      Cancel
    </Button>
    <Button type="submit" disabled={isMutating}>
      {isMutating && <Loader2 className="h-4 w-4 animate-spin" />}
      {editingProduct ? 'Update Product' : 'Create Product'}
    </Button>
  </div>
</form>
    );
  }

  function renderFormDialogs() {
    return (
      <>
        <Dialog
          open={categoryDialogOpen}
          onOpenChange={(open) => {
            setCategoryDialogOpen(open);
            if (!open) setQuickCategory({ name: '', description: '', defaultHsnCode: '' });
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Create Category</DialogTitle>
              <DialogDescription>
                Add a category and use it on this product. SKU prefix is assigned automatically.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 py-2">
              <div className="space-y-1">
                <Label htmlFor="quick-category-name" className="text-xs">Category Name *</Label>
                <Input
                  id="quick-category-name"
                  className="h-9"
                  value={quickCategory.name}
                  onChange={(e) => setQuickCategory((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. Fasteners"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="quick-category-description" className="text-xs">Description (optional)</Label>
                <Input
                  id="quick-category-description"
                  className="h-9"
                  value={quickCategory.description}
                  onChange={(e) =>
                    setQuickCategory((p) => ({ ...p, description: e.target.value }))
                  }
                  placeholder="Short note for this category"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="quick-category-hsn" className="text-xs">Default HSN Code (optional)</Label>
                <Input
                  id="quick-category-hsn"
                  className="h-9 font-mono"
                  inputMode="numeric"
                  maxLength={8}
                  value={quickCategory.defaultHsnCode}
                  onChange={(e) =>
                    setQuickCategory((p) => ({
                      ...p,
                      defaultHsnCode: e.target.value.replace(/\D/g, ''),
                    }))
                  }
                  placeholder="e.g. 84072900"
                />
                <p className="text-[11px] text-muted-foreground">
                  New products in this category can use this HSN automatically.
                </p>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCategoryDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="button" onClick={() => void handleQuickCategoryCreate()}>
                Create & Select
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <AlertDialog
          open={!!pendingPlantRemoval}
          onOpenChange={(open) => !open && setPendingPlantRemoval(null)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete plant assignment</AlertDialogTitle>
              <AlertDialogDescription>
                Remove{' '}
                <span className="font-medium text-foreground">
                  {pendingPlantShopName}
                </span>{' '}
                from this product? Plants without prior transaction history are
                deleted permanently. Plants with history are deactivated instead
                (preserved in stock ledgers and reports). To merely pause a plant
                without losing its setup, use the{' '}
                <span className="font-medium text-foreground">Active</span> toggle
                on the row.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                className={cn(
                  'bg-destructive text-destructive-foreground hover:bg-destructive/90',
                )}
                onClick={confirmPlantRemoval}
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </>
    );
  }

  const productColumns: TableColumn<Product>[] = [
    {
      key: 'productCode',
      label: 'SKU',
      locked: true,
      cell: (product) => (
        <button
          type="button"
          onClick={() => setViewingProduct(product)}
          className="inline-flex min-h-6 items-center whitespace-nowrap font-mono text-sm font-medium text-primary hover:text-primary hover:underline"
        >
          {product.productCode}
        </button>
      ),
    },
    { key: 'description', label: 'Name', cellClassName: 'max-w-[220px] truncate font-medium text-foreground', cell: (p) => p.description },
    {
      key: 'category',
      label: 'Category',
      cell: (p) => (
        <Badge variant="secondary" className="whitespace-nowrap font-normal">
          {p.category}
        </Badge>
      ),
    },
    { key: 'uom', label: 'Unit', cellClassName: 'text-sm text-muted-foreground', cell: (p) => p.uom },
    {
      key: 'sellingPrice',
      label: 'Selling Price',
      headClassName: 'text-right',
      cellClassName: 'whitespace-nowrap text-right text-sm tabular-nums text-foreground',
      cell: (p) => formatAmount(p.sellingPrice),
    },
    {
      key: 'purchasePrice',
      label: 'Cost Price',
      headClassName: 'text-right',
      cellClassName: 'whitespace-nowrap text-right text-sm tabular-nums text-foreground',
      cell: (p) => formatAmount(p.purchasePrice),
    },
    {
      key: 'stock',
      label: 'Stock',
      headClassName: 'text-right',
      cellClassName: 'text-right',
      cell: (p) => (
        <>
          <StockCell stock={resolveProductStock(p, listShopId)} min={resolveMinStock(p, listShopId)} />
          <ReservedNote product={p} />
        </>
      ),
    },
    { key: 'status', label: 'Status', cell: (p) => <ProductStatusPill active={p.isActive} /> },
    {
      key: 'actions',
      label: 'Actions',
      locked: true,
      headClassName: 'text-right',
      cell: (product) => (
        <div className="flex items-center justify-end gap-1">
          <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" aria-label="View product" onClick={() => setViewingProduct(product)}>
            <Eye className="h-4 w-4" />
          </Button>
          {canSeeSales ? (
            <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" aria-label={`Sales report for ${product.description}`} title="Sales report" onClick={() => setSalesProduct(product)}>
              <BarChart3 className="h-4 w-4" />
            </Button>
          ) : null}
          <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" aria-label="Edit product" onClick={() => openEdit(product)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-red-600 dark:text-red-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-500/10 dark:hover:text-red-300"
            aria-label="Delete product"
            onClick={() => setDeleteTarget(product)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];
  const columns = useTableColumns('products', withCustomFieldColumns(productColumns, customFieldForm.fields));

  if (createOnly) {
    return (
      <AppLayout active="Products">
        <CreatePageLayout
          title="Add product"
          description="Fill in the details below to create a new product"
          backTo="/products"
        >
          {renderProductForm(() => {
            productDraft.clear();
            navigate('/products');
          })}
        </CreatePageLayout>
        {renderFormDialogs()}
      </AppLayout>
    );
  }

  return (
    <AppLayout active="Products">
      {/* Outside the spaced column, so it adds no gap above the header. */}
      <input
        ref={importInputRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={handleImportFile}
      />
      {/* Same spacing as the Stock, Buying and Selling pages. */}
      <div className="space-y-5">
        <PageHeader
          title="Products"
          description={`${catalogTotal} product${catalogTotal === 1 ? '' : 's'} in catalog`}
        >
          <Button variant="outline" onClick={onExportCsv} disabled={items.length === 0} className="hidden sm:inline-flex">
            <Download className="mr-2 h-4 w-4" />
            Export CSV
          </Button>
          <Button type="button" variant="outline" onClick={downloadProductTemplate} className="hidden sm:inline-flex">
            <Download className="mr-2 h-4 w-4" />
            Download template
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isImporting}
            onClick={() => openImportPicker(true)}
            className="hidden sm:inline-flex"
          >
            <Upload className="mr-2 h-4 w-4" />
            {isImporting && importDryRun ? 'Validating…' : 'Validate file'}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isImporting}
            onClick={() => openImportPicker(false)}
            className="hidden sm:inline-flex"
          >
            <Upload className="mr-2 h-4 w-4" />
            {isImporting && !importDryRun ? 'Uploading…' : 'Upload'}
          </Button>
          {canEditProducts && (
            <Button type="button" variant="outline" onClick={() => setGstDialogOpen(true)} className="hidden sm:inline-flex">
              <Tags className="mr-2 h-4 w-4" />
              GST by category
            </Button>
          )}
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            Add Product
          </Button>
        </PageHeader>
        {canEditProducts ? <GstCategoryDialog open={gstDialogOpen} onOpenChange={setGstDialogOpen} /> : null}

        {lowStockFilter || outOfStockFilter ? (
          <div className={cn('flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-sm', lowStockFilter ? 'border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-300' : 'border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-900 dark:text-red-300')}>
            <span>
              {lowStockFilter
                ? <>Showing <strong>{lowStockRows.length}</strong> low-stock product{lowStockRows.length === 1 ? '' : 's'} (at or below reorder level).</>
                : <>Showing <strong>{outOfStockRows.length}</strong> product{outOfStockRows.length === 1 ? '' : 's'} out of stock (nothing on hand).</>}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-amber-300 bg-card hover:bg-amber-100 dark:border-amber-500/30"
              onClick={() => {
                setSearchParams((prev) => {
                  const next = new URLSearchParams(prev);
                  next.delete('filter');
                  return next;
                });
              }}
            >
              Clear filter
            </Button>
          </div>
        ) : null}

        {lastImportReport ? (
          <Card className="border-border/90 shadow-xs">
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    Last import {lastImportReport.validateOnly ? 'validation' : 'upload'} processed{' '}
                    {lastImportReport.total} row(s)
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {lastImportReport.validateOnly
                      ? `${lastImportReport.validated} validated`
                      : `${lastImportReport.created} created, ${lastImportReport.updated} updated`}
                    {` · ${lastImportReport.failed} failed`}
                  </p>
                  {lastImportReport.failed > 0 ? (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      First failure:{' '}
                      {
                        lastImportReport.results.find((result) => result.status === 'failed')?.message
                      }
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={downloadImportResults}>
                    Download results
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={downloadProductTemplate}>
                    Download template
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ) : null}

        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          <KpiCard
            label="Total Products"
            value={stats.total}
            accent="bg-primary"
            icon={<Shapes className="h-5 w-5 text-primary" />}
          />
          <KpiCard
            label="Active"
            value={stats.active}
            accent="bg-emerald-500"
            icon={<CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />}
          />
          <KpiCard
            label="Low Stock"
            value={stats.lowStock}
            onClick={() => navigate('/products?filter=low-stock')}
            title="Items at or below their minimum in a store. Click to list them."
            accent="bg-orange-500"
            icon={<AlertTriangle className="h-5 w-5 text-orange-600 dark:text-orange-400" />}
          />
          <KpiCard
            label="Out of Stock"
            value={stats.outOfStock}
            onClick={() => setSearchParams({ filter: 'out-of-stock' })}
            title="Products with nothing on hand. Click to show them."
            accent="bg-red-500"
            icon={<ShoppingCart className="h-5 w-5 text-red-600 dark:text-red-400" />}
          />
        </div>

        <Card className={cn('m-flat border-border/90 shadow-xs', pulseClass)}>
          <CardContent className="space-y-4 p-4 pt-4">
            <div className="flex flex-col gap-3 max-md:gap-2 lg:flex-row lg:items-center lg:justify-between">
              <SearchInput
                placeholder="Search by name or SKU…"
                value={search}
                onChange={(v) => {
                  setSearch(v);
                  setPage(1);
                }}
                isSearching={isSearchPending}
                showNoResults={
                  !isLoading &&
                  !isSearchPending &&
                  search.trim().length > 0 &&
                  items.length === 0 &&
                  !isError
                }
                noResultsMessage="No products match your search."
                className="max-w-md"
              />
              <div className="m-filters flex flex-row items-center gap-2 overflow-x-auto pb-1 max-md:pb-0 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 sm:overflow-x-visible">
                {/* The phone list shows fixed details, so there are no columns to choose. */}
                <div className="shrink-0 max-md:hidden"><ColumnPicker columns={columns} tableLabel="product" /></div>
                <div className="m-wide shrink-0 empty:hidden"><CustomFieldFilters fields={customFields} values={customFieldFilters} onChange={changeCustomFieldFilter} /></div>
                <Select
                  value={categoryFilter}
                  onValueChange={(v) => {
                    setCategoryFilter(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger aria-label="Filter by category" className="h-9 w-[150px] shrink-0 sm:w-[180px]">
                    <SelectValue placeholder="Category" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    {categoryConfig.map((c) => (
                      <SelectItem key={c.code} value={c.name}>
                        {c.name}
                      </SelectItem>
                    ))}
                    {/* A category opened from a link but not in the category list (imported products) still shows. */}
                    {categoryFilter !== 'all' && !categoryConfig.some((c) => c.name === categoryFilter) && (
                      <SelectItem value={categoryFilter}>{categoryFilter}</SelectItem>
                    )}
                  </SelectContent>
                </Select>
                <Select
                  value={statusFilter}
                  onValueChange={(v) => {
                    setStatusFilter(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger aria-label="Filter by status" className="h-9 w-[130px] shrink-0 sm:w-[140px]">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All status</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
                {isAdmin && shopList.length > 0 && (
                  <Select
                    value={listShopFilter}
                    onValueChange={(v) => {
                      setListShopFilter(v);
                      setPage(1);
                    }}
                  >
                    <SelectTrigger aria-label="Filter by plant" className="m-wide h-9 w-[150px] shrink-0 sm:w-[180px]">
                      <SelectValue placeholder="Plant" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All plants</SelectItem>
                      {shopList.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.shopName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>

            <div className="m-flat overflow-x-auto rounded-lg border max-md:overflow-visible">
              {isLoading ? (
                <div className="p-4">
                  <LoadingSkeleton rows={8} cols={8} />
                </div>
              ) : isError ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <AlertTriangle className="mb-3 h-10 w-10 text-destructive" />
                  <p className="text-sm font-medium text-destructive">Failed to load products</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-4"
                    onClick={() => window.location.reload()}
                  >
                    Retry
                  </Button>
                </div>
              ) : tableItems.length === 0 ? (
                <EmptyState
                  icon={Package}
                  title={
                    lowStockFilter
                      ? 'No low-stock products'
                      : search || categoryFilter !== 'all' || statusFilter !== 'all'
                        ? 'No products match your filters'
                        : 'No products yet'
                  }
                  description={
                    lowStockFilter
                      ? 'All products are at or above their reorder levels for this plant.'
                      : search || categoryFilter !== 'all' || statusFilter !== 'all'
                        ? 'Try adjusting your search or filters.'
                        : 'Get started by adding your first product to the catalog.'
                  }
                  action={
                    lowStockFilter ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSearchParams((prev) => {
                            const next = new URLSearchParams(prev);
                            next.delete('filter');
                            return next;
                          });
                        }}
                      >
                        View all products
                      </Button>
                    ) : !search && categoryFilter === 'all' && statusFilter === 'all' ? (
                      <Button size="sm" onClick={openCreate}>
                        <Plus className="mr-2 h-4 w-4" />
                        Add Product
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <>
                <Table className="hidden lg:table">
                  <TableHeader>
                    <TableRow className="bg-muted/80 hover:bg-muted/80">
                      {columns.visible.map((c) => {
                        const sortField = SORTABLE_COLUMNS[c.key];
                        const sortedDir = sortField && sort?.by === sortField ? sort.dir : null;
                        return (
                          <TableHead
                            key={c.key}
                            className={`text-xs font-semibold uppercase tracking-wide ${c.headClassName ?? ''}`}
                            aria-sort={
                              sortedDir === 'asc' ? 'ascending' : sortedDir === 'desc' ? 'descending' : undefined
                            }
                          >
                            {sortField ? (
                              <button
                                type="button"
                                onClick={() => toggleSort(sortField)}
                                className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground"
                                aria-label={`Sort by ${c.label}`}
                              >
                                {c.label}
                                {sortedDir === 'asc' ? (
                                  <ChevronUp className="h-3.5 w-3.5" />
                                ) : sortedDir === 'desc' ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5 opacity-30" />
                                )}
                              </button>
                            ) : (
                              c.label
                            )}
                          </TableHead>
                        );
                      })}
                    </TableRow>
                  </TableHeader>
                  <AnimatedTableBody pageKey={page}>
                    {tableItems.map((product) => (
                      <TableRow key={product.id} onOpen={() => setViewingProduct(product)}>
                        {columns.visible.map((c) => (
                          <TableCell key={c.key} className={c.cellClassName}>
                            {c.cell(product)}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </AnimatedTableBody>
                </Table>
                {/* Phones and tablets (below lg): one card per product with every detail, no side scrolling. Tap opens the detail sheet. */}
                <ul className="m-list space-y-2 p-2 max-md:space-y-0 max-md:p-0 lg:hidden" data-testid="product-mobile-list">
                  {isCardScreen && tableItems.map((product) => {
                    const stock = resolveProductStock(product, listShopId);
                    const min = resolveMinStock(product, listShopId);
                    const image = uploadAssetUrl(product.imageUrl);
                    const level = !product.isActive ? 'muted' : isOutOfStock(stock) ? 'out' : isLowStock(stock, min) ? 'low' : 'ok';
                    const levelLabel = !product.isActive ? 'Inactive' : level === 'out' ? 'Out of stock' : level === 'low' ? 'Low stock' : 'In stock';
                    return (
                      <li key={product.id} className="m-card m-card-press overflow-hidden rounded-xl border bg-card">
                        <button type="button" className="flex w-full min-w-0 items-start gap-3 p-3 text-left" onClick={() => setViewingProduct(product)} aria-label={`Open ${product.description}`}>
                          <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
                            {image ? <img src={image} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <Shapes className="h-6 w-6" aria-hidden="true" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-start justify-between gap-2">
                              <span className="line-clamp-2 font-semibold leading-snug text-foreground" title={product.description}>{product.description}</span>
                              <span className={`m-status m-status-${level} shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold`}>{levelLabel}</span>
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{product.productCode}{product.category ? ` · ${product.category}` : ''}</span>
                            <span className="mt-2 grid grid-cols-3 gap-2 text-sm">
                              <span className="min-w-0"><span className="block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Stock</span><span className="block truncate font-semibold tabular-nums text-foreground">{stock} <span className="text-xs font-normal text-muted-foreground">{product.uom}</span></span></span>
                              <span className="min-w-0"><span className="block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">SP</span><span className="block truncate font-medium tabular-nums text-foreground">{formatAmount(product.sellingPrice)}</span></span>
                              <span className="min-w-0"><span className="block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">CP</span><span className="block truncate font-medium tabular-nums text-foreground">{formatAmount(product.purchasePrice)}</span></span>
                            </span>
                          </span>
                        </button>
                        <div className="flex items-center justify-end gap-1 border-t px-2 py-1">
                          {canSeeSales ? (
                            <Button variant="ghost" size="sm" className="h-10 gap-1.5 text-muted-foreground" aria-label={`Sales report for ${product.description}`} title="Sales report" onClick={() => setSalesProduct(product)}><BarChart3 className="h-4 w-4" />Sales</Button>
                          ) : null}
                          <Button variant="ghost" size="sm" className="h-10 gap-1.5 text-muted-foreground" aria-label="Edit product" onClick={() => openEdit(product)}><Pencil className="h-4 w-4" />Edit</Button>
                          <Button variant="ghost" size="icon" className="h-10 w-10 text-red-600 dark:text-red-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-500/10 dark:hover:text-red-300" aria-label="Delete product" title="Delete" onClick={() => setDeleteTarget(product)}><Trash2 className="h-4 w-4" /></Button>
                        </div>
                      </li>
                    );
                  })}
                    </ul>
                  </>
                )}
            </div>

            {!isLoading && !isError && !lowStockFilter && items.length > 0 && (
              <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground">
                  Showing{' '}
                  <span className="font-medium">{(meta.page - 1) * meta.limit + 1}</span>–
                  <span className="font-medium">{Math.min(meta.page * meta.limit, meta.total)}</span> of{' '}
                  <span className="font-medium">{meta.total}</span>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </Button>
                  <span className="px-2 text-sm text-muted-foreground">
                    Page {meta.page} of {meta.totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= meta.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Product details open as a pop-up in the middle of the screen. */}
      <Dialog open={!!viewingProduct} onOpenChange={(open) => { if (!open) { setViewingProduct(null); setSearchParams(params => { params.delete('record'); return params; }, { replace: true }); } }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl" data-testid="product-details">
          <DialogHeader>
            <DialogTitle>{viewingProduct?.description}</DialogTitle>
            <DialogDescription className="font-mono text-primary">
              {viewingProduct?.productCode}
            </DialogDescription>
          </DialogHeader>
          {viewingProduct && (
            <dl className="mt-2 grid gap-x-6 gap-y-4 text-sm max-md:grid-cols-2 max-md:gap-x-4 max-md:[&>*]:min-w-0 max-md:[&_dd]:wrap-anywhere max-md:[&>[data-testid]]:col-span-2 sm:grid-cols-3">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Category</dt>
                <dd className="mt-1 text-foreground">{viewingProduct.category}</dd>
              </div>
              {viewingProduct.hsnCode && !productFields.isHidden('hsnCode') ? (
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">HSN Code</dt>
                  <dd className="mt-1 font-mono text-foreground">{viewingProduct.hsnCode}</dd>
                </div>
              ) : null}
              {viewingProduct.brand && !productFields.isHidden('brand') ? (
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Brand</dt>
                  <dd className="mt-1 text-foreground">{viewingProduct.brand}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Tax preference</dt>
                <dd className="mt-1 text-foreground">{formatTaxPreference(viewingProduct.taxPreference)}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Unit</dt>
                <dd className="mt-1 text-foreground">{viewingProduct.uom}</dd>
              </div>
              <ProductUnitsPanel productId={viewingProduct.id} canEdit={hasPermission(user, 'product:write')} />
              <ProductVariantsPanel productId={viewingProduct.id} canEdit={hasPermission(user, 'product:write')} onOpenProduct={(id) => setSearchParams((params) => { params.set('record', id); return params; }, { replace: true })} />
              <div className="contents">
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Selling price</dt>
                  <dd className="mt-1 tabular-nums text-foreground">
                    {formatAmount(viewingProduct.sellingPrice)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Cost price</dt>
                  <dd className="mt-1 tabular-nums text-foreground">
                    {formatAmount(viewingProduct.purchasePrice)}
                  </dd>
                </div>
                {viewingProduct.mrp != null && (
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">MRP</dt>
                    <dd className="mt-1 tabular-nums text-foreground">{formatAmount(viewingProduct.mrp)}</dd>
                  </div>
                )}
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Stock</dt>
                <dd className="mt-1">
                  <StockCell
                    stock={resolveProductStock(viewingProduct, listShopId)}
                    min={resolveMinStock(viewingProduct, listShopId)}
                  />
                  <ReservedNote product={viewingProduct} />
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Status</dt>
                <dd className="mt-1">
                  <ProductStatusPill active={viewingProduct.isActive} />
                </dd>
              </div>
              <div className="max-md:col-span-2 sm:col-span-3">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Plants</dt>
                <dd className="mt-2 space-y-2 text-foreground">
                  {viewingProduct.plants.length === 0 ? (
                    <span>No plant assignment</span>
                  ) : (
                    viewingProduct.plants.map((plant) => {
                      const shop = shopList.find((row) => row.id === plant.shopId);
                      return (
                        <div
                          key={plant.id ?? plant.shopId}
                          className="rounded-lg border border-border bg-muted px-3 py-2"
                        >
                          <p className="font-medium text-foreground">
                            {shop ? `${shop.shopName} (${shop.shopNumber})` : plant.shopId}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Storage Location:{' '}
                            {plant.storageLocation
                              ? `${plant.storageLocation.name} (${plant.storageLocation.code})`
                              : 'Not assigned'}
                          </p>
                        </div>
                      );
                    })
                  )}
                </dd>
              </div>
            </dl>
          )}
          {viewingProduct && (
            <div className="mt-6 empty:hidden">
              <CustomFieldValuesList fields={customFields} values={viewingProduct.customFields} />
            </div>
          )}
          {viewingProduct && (
            <div className="mt-6 border-t border-border pt-4">
              <CommentsPanel kind="products" recordId={viewingProduct.id} />
            </div>
          )}
          {viewingProduct && (
            <div className="mt-6 border-t border-border pt-4">
              <div className="flex gap-2">
                {canSeeSales ? (
                  <Button variant="outline" className="flex-1" onClick={() => setSalesProduct(viewingProduct)}>
                    <BarChart3 className="mr-2 h-4 w-4" />
                    Sales report
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    const p = viewingProduct;
                    setViewingProduct(null);
                    openEdit(p);
                  }}
                >
                  <Pencil className="mr-2 h-4 w-4" />
                  Edit
                </Button>
                {!viewingProduct.isActive ? (
                  <Button
                    className="flex-1"
                    disabled={updateProduct.isPending}
                    onClick={async () => {
                      const target = viewingProduct;
                      if (await handleToggleStatus(target)) {
                        setViewingProduct((current) =>
                          current?.id === target.id ? { ...current, isActive: true } : current,
                        );
                      }
                    }}
                  >
                    {updateProduct.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                    Activate
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      setViewingProduct(null);
                      setDeactivateTarget(viewingProduct);
                    }}
                  >
                    Deactivate
                  </Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ProductSalesReport
        product={salesProduct}
        open={!!salesProduct}
        onOpenChange={(open) => { if (!open) setSalesProduct(null); }}
        shopId={listShopId}
      />

      {/* Product Form Sheet — edit only */}
      <Sheet
        open={sheetOpen && !!editingProduct}
        onOpenChange={(open) => {
          setSheetOpen(open);
          if (!open) setEditingProduct(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full overflow-y-auto border-l sm:max-w-3xl"
        >
          <SheetHeader>
            <SheetTitle>Edit Product</SheetTitle>
            <SheetDescription>
              Update details for {editingProduct?.productCode}
            </SheetDescription>
          </SheetHeader>
          {renderProductForm(() => setSheetOpen(false))}
        </SheetContent>
      </Sheet>

      {renderFormDialogs()}

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Product</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteImpactQuery.isLoading ? (
                <>Checking whether this product can be deleted…</>
              ) : deleteImpactQuery.data?.canDelete ? (
                <>
                  This will permanently remove{' '}
                  <span className="font-medium text-foreground">
                    {deleteTarget?.description}
                  </span>{' '}
                  from the database.
                </>
              ) : (
                <>
                  {deleteImpactQuery.data?.reason ?? 'This product cannot be deleted right now.'}
                  {deleteImpactQuery.data?.plants?.length ? (
                    <>
                      {' '}Affected plants:{' '}
                      {deleteImpactQuery.data.plants
                        .map((plant) => `${plant.shopNumber} (${plant.currentStock})`)
                        .join(', ')}
                      .
                    </>
                  ) : null}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={deleteProduct.isPending || updateProduct.isPending}
            >
              Cancel
            </AlertDialogCancel>
            {!deleteImpactQuery.isLoading && deleteImpactQuery.data && !deleteImpactQuery.data.canDelete ? (
              <AlertDialogAction
                className="bg-primary text-primary-foreground hover:bg-primary/90"
                disabled={updateProduct.isPending}
                onClick={handleDeactivateInstead}
              >
                {updateProduct.isPending ? 'Deactivating...' : 'Deactivate Instead'}
              </AlertDialogAction>
            ) : null}
            <AlertDialogAction
              className={cn(
                'bg-destructive text-destructive-foreground hover:bg-destructive/90',
              )}
              disabled={
                deleteProduct.isPending ||
                deleteImpactQuery.isLoading ||
                (!!deleteImpactQuery.data && !deleteImpactQuery.data.canDelete)
              }
              onClick={handleDeleteProduct}
            >
              {deleteProduct.isPending ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Deactivate Confirmation Dialog */}
      <AlertDialog
        open={!!deactivateTarget}
        onOpenChange={(open) => !open && setDeactivateTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate Product</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to deactivate{' '}
              <span className="font-medium text-foreground">
                {deactivateTarget?.description}
              </span>
              ? It will no longer appear in new transactions.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={updateProduct.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={cn(
                'bg-destructive text-destructive-foreground hover:bg-destructive/90',
              )}
              disabled={updateProduct.isPending}
              onClick={() => deactivateTarget && handleToggleStatus(deactivateTarget)}
            >
              {updateProduct.isPending ? 'Deactivating...' : 'Deactivate'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
