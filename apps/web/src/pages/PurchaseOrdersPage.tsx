import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { ProductPicker } from '@/components/products/ProductPicker';
import { usePricesIncludeTax } from '@/hooks/use-tax-pricing';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useLocation } from 'react-router-dom';
import { LinkedDocuments } from '@/components/documents/LinkedDocuments';
import { useModuleUsable } from '@/hooks/use-module-config';
import { useForm, useFieldArray, useWatch, Controller } from 'react-hook-form';
import type { FormEvent } from 'react';
import { formResolver } from '@/lib/form-resolver';
import { z } from 'zod';
import {
  Plus,
  Trash2,
  Eye,
  Pencil,
  MoreHorizontal,
  CheckCircle2,
  XCircle,
  ArrowRightFromLine,
  ClipboardList,
  Send,
  Download,
  ShoppingCart,
} from '@/components/ui/icons';
import { toast } from 'sonner';

import { cn } from '@/lib/cn';
import { useFormDraft } from '@/hooks/use-form-draft';
import { DraftNotice } from '@/components/shared/draft-notice';
import { useAuthStore } from '@/store/authStore';
import { formatRegionalDate } from '@/lib/format-money';
import { AppLayout } from '@/components/AppLayout';
import { LineUnitSelect } from '@/components/goods-receipts/LineUnitSelect';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { StatusBadge } from '@/components/StatusBadge';
import { PageHeader, SearchInput, ConfirmDialog, DataTablePagination, LoadingSkeleton, EmptyState, AnimatedTableBody, P2PFlowTimeline, CreatePageLayout, FormSection, FormRows, type P2PStep } from '@/components/shared';
import { DocumentEmailHistoryPanel } from '@/components/shared/DocumentEmailHistoryPanel';
import { useDocumentEmailHistory } from '@/hooks/use-document-email-history';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { CustomFieldFilters } from '@/components/shared/custom-field-filters';
import { CustomFieldValuesList } from '@/components/shared/custom-fields-section';
import { useCustomFieldFilters } from '@/hooks/use-custom-fields';
import { CustomFieldsSection } from '@/components/shared/custom-fields-section';
import { useCustomFieldForm, withCustomFieldColumns } from '@/hooks/use-custom-fields';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableFooter,
} from '@/components/ui/table';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';

import {
  usePurchaseOrders,
  usePurchaseOrder,
  useCreatePurchaseOrder,
  useUpdatePurchaseOrder,
  useConfirmPurchaseOrder,
  useCancelPurchaseOrder,
  useSendPurchaseOrder,
  poKeys,
  type PurchaseOrder,
  type PurchaseOrderStatus,
} from '@/hooks/use-purchase-orders';
import { useProducts, type Product } from '@/hooks/use-products';
import { VariantGridDialog } from '@/components/products/VariantGridDialog';
import { placeVariantLines, type VariantPick } from '@/lib/variant-lines';
import { withSupplierLink } from '@/lib/po-supplier-link';
import { isOneTimeSupplier, ONE_TIME_SUPPLIER_NAME, oneTimeSupplierProblem, supplierDisplayName } from '@/lib/casual-parties';
import { useRfqs } from '@/hooks/use-rfqs';
import { useContracts } from '@/hooks/use-contracts';
import { useSuppliers, useCreateSupplier } from '@/hooks/use-suppliers';
import { useCompanies } from '@/hooks/use-companies';
import { useShops } from '@/hooks/use-shops';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { mapPoFormToCreatePayload } from '@/lib/payload-mappers';
import { useCreateGoodsReceipt, usePostGoodsReceipt } from '@/hooks/use-goods-receipts';
import { hasAnyPermission, hasPermission } from '@/lib/permissions';
import { parsePoRemarks } from '@/lib/po-document';
import { isPoServiceLine, isServiceLinePlaceholder, poLineDisplay } from '@/lib/po-service-line';
import { resolvePoDeliveryAddress } from '@/lib/po-document-defaults';
import { downloadDocumentPdf } from '@/lib/document-pdf';
import { DEPARTMENT_OPTIONS } from '@/lib/po-form-options';
import { PoLogisticsTaxFields } from '@/components/purchase-orders/PoLogisticsTaxFields';
import type { PoDocumentMeta } from '@/lib/po-document';
import { computeGstAmounts } from '@/lib/po-form-document';
import {
  computePoLineAmounts,
  numPo,
  sumPoLineTotals,
  taxPercentForLine,
} from '@/lib/po-line-calculations';
import { csvDate, csvMoney, exportModuleCsv } from '@/lib/module-csv';
import { getApiErrorMessage } from '@/lib/api-error';
import { combineSplitQty, formatStockQty, splitForInput, splitQtyUnit } from '@/lib/split-qty';
import { useModuleFields } from '@/hooks/use-module-config';
import { useIsGuestHouse } from '@/hooks/use-business-template';
import { missingFieldsMessage, visibleCsvColumns, withoutHiddenFields } from '@/lib/module-field-ui';
import { useTableColumns } from '@/hooks/use-table-columns';
import { ColumnPicker } from '@/components/shared/column-picker';
import type { TableColumn } from '@/lib/table-columns';

const PO_FIELD_LABELS: Record<string, string> = {
  remarks: 'Remarks',
  contractId: 'Contract',
  rfqId: 'RFQ',
  lineDescription: 'Line description',
  lineCategory: 'Line category',
};
import { useSupplierBills } from '@/hooks/use-supplier-bills';
import { resolvePreferredOrgId, syncPreferredOrgId } from '@/lib/cookie-consent';
import { listPlantSelection } from '@/lib/shop-scope';
import { useCookieConsentStore } from '@/store/cookieConsentStore';

/** Roles that must use their assigned plant and cannot switch delivery plant. */
const SHOP_SCOPED_ROLES = new Set(['SHOP_USER', 'WAREHOUSE_STAFF', 'VIEWER', 'VENDOR']);

function isShopScopedRole(role?: string | null): boolean {
  return !!role && SHOP_SCOPED_ROLES.has(role);
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const poItemSchema = z
  .object({
    productId: z.string().optional(),
    rfqItemId: z.string().optional(),
    lineDescription: z.string().optional(),
    lineCategory: z.string().optional(),
    currentStock: z.coerce.number().min(0),
    minStock: z.coerce.number().min(0),
    suggestedQty: z.coerce.number().min(0),
    orderQty: z.coerce.number().positive('Order qty must be > 0'),
    rate: z.coerce.number().positive('Rate must be > 0'),
    // B3.1b-2: the unit the quantity and rate are in; empty is the product's stock unit.
    uom: z.string().optional(),
    // Empty string is the "not set" sentinel used by the numeric input before a
    // value is entered; coercion turns a typed value into a number on submit.
    taxPercent: z.union([z.coerce.number().min(0).max(100), z.literal('')]).optional(),
  })
  .superRefine((line, ctx) => {
    const hasProduct = Boolean(line.productId?.trim());
    const hasDescription = Boolean(line.lineDescription?.trim());
    if (!hasProduct && !hasDescription) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select a product or enter a description',
        path: ['lineDescription'],
      });
    }
  });

const poFormSchema = z.object({
  poDate: z
    .string()
    .min(1, 'Date is required')
    .refine((value) => value <= todayDateString(), {
      message: 'PO date cannot be in the future',
    }),
  priority: z.string().optional(),
  paymentTerms: z.string().optional(),
  supplier: z.string().min(1, 'Supplier is required'),
  deliveryPlantId: z.string().min(1, 'Delivery plant is required'),
  storageLocationId: z.string().optional(),
  deliveryAddress: z.string().optional(),
  remarks: z.string().optional(),
  requisitioner: z.string().optional(),
  department: z.string().optional(),
  shipVia: z.string().optional(),
  fob: z.string().optional(),
  shippingTerms: z.string().optional(),
  useManualPoNumber: z.boolean().optional(),
  poNumberManual: z.string().optional(),
  items: z.array(poItemSchema).min(1, 'Add at least one item'),
});

type POFormValues = z.infer<typeof poFormSchema>;

const PAGE_SIZE = 10;
const CREATE_SUPPLIER_OPTION = '__create_supplier__';
/** Direct, from an RFQ or a contract, or to a one-time supplier (not kept in the supplier master). */
type PoSourceType = 'DIRECT' | 'RFQ' | 'CONTRACT' | 'ONE_TIME';
type OneTimeSupplierForm = { name: string; phone: string; email: string };
const EMPTY_ONE_TIME_SUPPLIER: OneTimeSupplierForm = { name: '', phone: '', email: '' };
/** Compact listboxes in the PO create sheet */
/** Header dropdowns use the shared field size; line-item cells are a little shorter. */
const PO_SELECT_TRIGGER = '';
const PO_CELL_FIELD = 'h-9';
const PO_SELECT_CONTENT = 'max-h-52 text-xs';

function todayDateString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Multi-plant: a Product can be assigned to several plants. The PO form is
 * scoped to a single delivery plant, so stock thresholds (`minStockLevel`)
 * come from the plant-specific assignment, not the product master.
 */
function getProductPlant(product: Product, shopId: string) {
  return product.plants.find((p) => p.shopId === shopId);
}

function defaultPoLogisticsFields(userName?: string) {
  return {
    requisitioner: userName ?? '',
    department: '',
    shipVia: '',
    fob: '',
    shippingTerms: '',
  };
}

function logisticsFieldsFromDocument(doc: PoDocumentMeta) {
  return {
    requisitioner: doc.requisitioner ?? '',
    department: doc.department ?? '',
    shipVia: doc.shipVia ?? '',
    fob: doc.fob ?? '',
    shippingTerms: doc.shippingTerms ?? '',
  };
}

function logisticsFieldsFromDocumentWithPayment(doc: PoDocumentMeta, paymentTerms?: string) {
  return {
    ...logisticsFieldsFromDocument(doc),
    paymentTerms: doc.paymentTerms ?? paymentTerms ?? '',
  };
}

function defaultPoLineItem() {
  return {
    productId: '',
    rfqItemId: undefined as string | undefined,
    lineDescription: '',
    lineCategory: '',
    currentStock: 0,
    minStock: 0,
    suggestedQty: 0,
    orderQty: 1,
    rate: 0,
    uom: '',
    taxPercent: '' as number | '',
  };
}

/** B3.1b-2: a line's quantity and rate as ordered (2 BOX at 600) for its amounts; the stock figures otherwise. */
function orderedAmounts(item: { orderQty: number; rate: number; entryUom?: string | null; entryQuantity?: number | null; entryRate?: number | null }) {
  return item.entryUom ? { orderQty: Number(item.entryQuantity), rate: Number(item.entryRate) } : { orderQty: item.orderQty, rate: item.rate };
}

function taxPercentFromDocument(
  doc: PoDocumentMeta,
  line: { productId?: string | null; lineDescription?: string | null },
  lineIndex: number,
): string | number {
  const pct = taxPercentForLine(doc.lineItemTaxes, line, lineIndex);
  return pct > 0 ? pct : '';
}

function effectivePoLineTaxPercent(
  productId: string,
  taxPercent: number | string | undefined,
  productLookup?: ReadonlyMap<string, Product>,
): number {
  const product = productLookup?.get(productId);
  if (product?.taxPreference === 'NON_TAXABLE') {
    return 0;
  }
  return Math.max(0, numPo(taxPercent));
}

function sanitizePoDocumentTaxes(
  document: PoDocumentMeta,
  productLookup?: ReadonlyMap<string, Product>,
): PoDocumentMeta {
  if (!document.lineItemTaxes?.length) {
    return document;
  }
  return {
    ...document,
    lineItemTaxes: document.lineItemTaxes.map((line) => ({
      ...line,
      taxPercent: effectivePoLineTaxPercent(line.productId ?? '', line.taxPercent, productLookup),
    })),
  };
}

function purchaseOrderTotals(
  po: PurchaseOrder,
  productLookup?: ReadonlyMap<string, Product>,
): {
  document: PoDocumentMeta;
  subtotal: number;
  taxTotal: number;
  shippingAmount: number;
  grossTotal: number;
} {
  const { document } = parsePoRemarks(po.remarks);
  const sanitizedDocument = sanitizePoDocumentTaxes(document, productLookup);
  // MRP pricing: the stored line values include GST, so the net is what is left once it is taken out.
  const inclusive = sanitizedDocument.pricesIncludeTax === true;
  const lineAmounts = po.items.reduce((sum, item) => {
    const lineAmount = Number.isFinite(Number(item.lineValue))
      ? Number(item.lineValue)
      : computePoLineAmounts(orderedAmounts(item)).subtotal;
    return sum + lineAmount;
  }, 0);
  let subtotal = lineAmounts;

  let taxTotal = 0;
  if (sanitizedDocument.lineItemTaxes?.length) {
    taxTotal = po.items.reduce((sum, item, index) => {
      const taxPercent = taxPercentForLine(sanitizedDocument.lineItemTaxes, item, index);
      return (
        sum +
        computePoLineAmounts({
          ...orderedAmounts(item),
          taxPercent,
        }, inclusive).taxAmount
      );
    }, 0);
    if (inclusive) subtotal = lineAmounts - taxTotal;
  } else {
    const legacyTax = computeGstAmounts(subtotal, sanitizedDocument).totalTax;
    if (inclusive && legacyTax > 0 && subtotal > 0) {
      // One rate for the whole order, on MRP prices: the GST is inside the amount, not added to it.
      const rate = legacyTax / subtotal;
      taxTotal = Math.round((subtotal - subtotal / (1 + rate)) * 100) / 100;
      subtotal -= taxTotal;
    } else {
      taxTotal = legacyTax > 0 ? legacyTax : Math.max(0, Number(sanitizedDocument.taxAmount) || 0);
    }
  }

  const shippingAmount = Math.max(0, Number(sanitizedDocument.shippingAmount) || 0);
  const computedGrossTotal = subtotal + taxTotal + shippingAmount;

  return {
    document: sanitizedDocument,
    subtotal,
    taxTotal,
    shippingAmount,
    grossTotal: Math.max(computedGrossTotal, Number(po.totalValue) || 0),
  };
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function PurchaseOrdersPage({ createOnly = false }: { createOnly?: boolean }) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const functionalCookiesEnabled = useCookieConsentStore((state) => state.preferences.functional);
  const canMutatePo = hasPermission(user, 'purchase_order:create');
  // Confirming (and Save & Send, which confirms) needs approval rights.
  const canApprovePo = hasPermission(user, 'purchase_order:approve');
  const canSendPoEmail = hasAnyPermission(user, 'purchase_order:create', 'purchase_order:approve');
  const [selectedShopId, setSelectedShopId] = useState('');
  const { data: shops = [] } = useShops();
  // Read the persisted active plant on EVERY render (not just at init). React Router
  // reuses this component instance across /purchase-orders/new <-> /purchase-orders, so a
  // useState initializer would only run once and miss the value written during create.
  // Reading sessionStorage each render guarantees the list filters by the plant the PO
  // was created under, regardless of remount/effect timing.
  let storedActiveShopId = '';
  try {
    storedActiveShopId = sessionStorage.getItem('po:activeShopId') ?? '';
  } catch {
    storedActiveShopId = '';
  }
  // Only store-level roles are held to their own plant (as the API enforces). Owners, admins
  // and managers may switch plants; their home plant is just the default.
  const plantSelection = listPlantSelection(user, selectedShopId || storedActiveShopId);
  const plantLocked = plantSelection.locked;
  const shopId = resolvePreferredOrgId(
    shops.map((shop) => shop.id),
    plantSelection.lockedShopId,
    plantSelection.preferredShopId,
  );
  const deliveryPlantLocked = isShopScopedRole(user?.role) || shops.length <= 1;
  const [sourceType, setSourceType] = useState<PoSourceType>('DIRECT');
  // A one-time supplier's details: the order is booked to the company's One Time Supplier record, so the seller is not
  // added to the supplier master.
  const [oneTimeSupplier, setOneTimeSupplier] = useState<OneTimeSupplierForm>(EMPTY_ONE_TIME_SUPPLIER);
  const oneTime = sourceType === 'ONE_TIME';
  const poFields = useModuleFields('purchase-orders');
  const [sourceRfqId, setSourceRfqId] = useState('');
  const [sourceContractId, setSourceContractId] = useState('');

  // ---- list filters ----
  const [search, setSearch] = useState('');
  const [supplierSearch, setSupplierSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | PurchaseOrderStatus>('');
  const [lifecycleFilter, setLifecycleFilter] = useState<
    'ALL' | 'DRAFT' | 'CONFIRMED' | 'PARTIALLY_RECEIVED' | 'FULLY_RECEIVED' | 'CANCELLED'
  >('ALL');
  const [page, setPage] = useState(1);

  // ---- UI state ----
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingPO, setEditingPO] = useState<PurchaseOrder | null>(null);
  // MRP pricing: a PO keeps the basis it was made on; a new one takes the company's.
  const companyPricesIncludeTax = usePricesIncludeTax();
  const poPricesIncludeTax = editingPO ? parsePoRemarks(editingPO.remarks).document.pricesIncludeTax === true : companyPricesIncludeTax;
  const [detailId, setDetailId] = useState<string | null>(() => new URLSearchParams(location.search).get('record'));
  const [confirmState, setConfirmState] = useState<{ type: 'confirm'; id: string; poNumber: string } | null>(null);
  const [cancelDialog, setCancelDialog] = useState<{
    id: string;
    poNumber: string;
  } | null>(null);
  const [formCancelConfirmOpen, setFormCancelConfirmOpen] = useState(false);

  // ---- queries ----
  // Supplier and lifecycle filters run on the server so they cover every
  // page, not just the 10 rows already loaded.
  const debouncedSupplier = useDebouncedValue(supplierSearch.trim(), 300);
  const backToFirstPage = useCallback(() => setPage(1), []);
  const customFieldFilters = useCustomFieldFilters('purchase-orders', backToFirstPage);
  const poQuery = usePurchaseOrders({
    customFieldFilter: customFieldFilters.param,
    page,
    limit: PAGE_SIZE,
    search: search || undefined,
    supplier: debouncedSupplier || undefined,
    lifecycle: lifecycleFilter === 'ALL' ? undefined : lifecycleFilter,
    status: statusFilter || undefined,
    shopId: shopId || undefined,
  });

  const poData = useMemo(() => poQuery.data?.data ?? [], [poQuery.data?.data]);
  const poMeta = poQuery.data?.meta;

  // When navigating back from the create form, force a refetch to show the new PO
  // immediately rather than relying solely on query invalidation timing.
  useEffect(() => {
    if (createOnly) return;
    const navState = location.state as { fromCreate?: boolean; shopId?: string } | null;
    if (!navState?.fromCreate) return;
    // If the PO was created under a specific plant, switch the list filter to it so the
    // new PO is visible (multi-plant owners only; shop-scoped users can't mismatch).
    if (navState.shopId && !plantLocked) {
      setSelectedShopId(navState.shopId);
    } else {
      poQuery.refetch();
    }
    navigate(location.pathname, { replace: true, state: {} });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const poList = useMemo(() => poData, [poData]);

  const poTotal = useMemo(() => {
    if (poMeta?.total !== undefined) return poMeta.total;
    return undefined;
  }, [poMeta]);

  const filteredPoList = poList;
  const poFiltersActive = Boolean(
    search.trim() || supplierSearch.trim() || statusFilter || lifecycleFilter !== 'ALL' || customFieldFilters.param,
  );


  const detailQuery = usePurchaseOrder(detailId ?? '');
  const detailPO = detailId ? detailQuery.data : null;
  const emailHistoryQuery = useDocumentEmailHistory('purchase-order', detailId);
  // Apps plan S14: the order's bills, filtered by the API rather than the first 100 of the shop.
  const { data: detailPoBills = [] } = useSupplierBills({ purchaseOrderId: detailPO?.id, take: 100 }, Boolean(detailPO?.id));
  const usable = useModuleUsable();

  const { data: rfqs = [] } = useRfqs();
  const rfqMap = useMemo(() => new Map(rfqs.map((r) => [r.id, r])), [rfqs]);
  const { data: contracts = [] } = useContracts();
  const { data: suppliers = [] } = useSuppliers();
  const { data: companies = [] } = useCompanies();
  const createSupplier = useCreateSupplier();
  const [supplierDialogOpen, setSupplierDialogOpen] = useState(false);
  const [quickSupplier, setQuickSupplier] = useState({
    supplierName: '',
    contactPerson: '',
    email: '',
    phone: '',
  });
  // ---- mutations ----
  const createMut = useCreatePurchaseOrder();
  const updateMut = useUpdatePurchaseOrder();
  const confirmMut = useConfirmPurchaseOrder();
  // Guest house: a created purchase order is confirmed and fully received at once.
  const autoReceiveCreate = useCreateGoodsReceipt();
  const autoReceivePost = usePostGoodsReceipt();
  const cancelMut = useCancelPurchaseOrder();
  const sendMut = useSendPurchaseOrder();

  // ---- form ----
  const customFieldForm = useCustomFieldForm('purchase-orders');
  const { reset: resetCustomFields } = customFieldForm;
  const form = useForm<POFormValues>({
    resolver: formResolver(poFormSchema),
    defaultValues: {
      poDate: todayDateString(),
      priority: 'Medium',
      paymentTerms: 'Net 30',
      supplier: '',
      deliveryPlantId: shopId ?? '',
      storageLocationId: '',
      deliveryAddress: resolvePoDeliveryAddress(shops.find((s) => s.id === shopId)),
      remarks: '',
      ...defaultPoLogisticsFields(user?.name),
      items: [defaultPoLineItem()],
    },
  });

  const { fields, append, remove, replace } = useFieldArray({ control: form.control, name: 'items' });
  const watchedItemsRaw = useWatch({ control: form.control, name: 'items' });
  const watchedItems = useMemo(() => watchedItemsRaw ?? [], [watchedItemsRaw]);
  const selectedDeliveryPlantId = form.watch('deliveryPlantId');
  const manualNumberEnabled = form.watch('useManualPoNumber');
  const resolvedDeliveryPlantId =
    selectedDeliveryPlantId || shopId || (shops.length === 1 ? shops[0]?.id : '') || '';
  const productsQuery = useProducts({
    companyCatalog: true,
    shopId: resolvedDeliveryPlantId || shopId || undefined,
    isActive: true,
    limit: 500,
    page: 1,
  });
  const products = useMemo(
    () => productsQuery.data?.items ?? [],
    [productsQuery.data],
  );
  const { data: storageLocations = [] } = useStorageLocations(resolvedDeliveryPlantId || undefined);
  const selectedRfq = sourceRfqId ? rfqMap.get(sourceRfqId) : undefined;
  const rfqPosRemaining = selectedRfq?.fulfillment?.posRemaining ?? null;
  const hasDeliveryPlant = Boolean(
    (selectedDeliveryPlantId || resolvedDeliveryPlantId || '').trim(),
  );
  const rfqBlocksNewLines =
    sourceType === 'RFQ' &&
    Boolean(sourceRfqId) &&
    rfqPosRemaining != null &&
    rfqPosRemaining <= 0;
  const canAddLineItems =
    hasDeliveryPlant && sourceType !== 'RFQ' && !rfqBlocksNewLines;
  const lineItemsHint = !hasDeliveryPlant
    ? 'Select a delivery plant first to add line items.'
    : sourceType === 'RFQ' && sourceRfqId
      ? rfqBlocksNewLines
        ? 'This RFQ already has the maximum purchase orders allowed. Edit the lines below or open the existing PO.'
        : 'Line items are loaded from the selected RFQ. Switch to Direct PO to add custom lines.'
      : rfqBlocksNewLines
        ? 'This RFQ already has the maximum purchase orders allowed.'
        : null;

  const resolveRfqItemIdForProduct = useCallback(
    (productId: string | undefined): string | undefined => {
      if (!productId?.trim() || sourceType !== 'RFQ' || !sourceRfqId) return undefined;
      const rfq = rfqMap.get(sourceRfqId);
      return rfq?.items?.find((line) => line.productId === productId)?.id;
    },
    [rfqMap, sourceRfqId, sourceType],
  );

  const applyDeliveryAddressFromPlant = useCallback(
    (plantId?: string) => {
      const id = plantId ?? form.getValues('deliveryPlantId');
      if (!id) return;
      const plant = shops.find((s) => s.id === id);
      form.setValue('deliveryAddress', resolvePoDeliveryAddress(plant));
    },
    [form, shops],
  );

  useEffect(() => {
    if (resolvedDeliveryPlantId) {
      applyDeliveryAddressFromPlant(resolvedDeliveryPlantId);
    }
  }, [resolvedDeliveryPlantId, applyDeliveryAddressFromPlant]);

  // Keep plant/location in sync when the user has one plant or when auth shop loads after mount.
  useEffect(() => {
    const formOpen = createOnly || sheetOpen;
    if (!formOpen) return;

    const plantId =
      form.getValues('deliveryPlantId') ||
      shopId ||
      (shops.length === 1 ? shops[0]?.id : '');
    if (plantId && form.getValues('deliveryPlantId') !== plantId) {
      form.setValue('deliveryPlantId', plantId, { shouldValidate: true });
      if (!plantLocked) setSelectedShopId(plantId);
      applyDeliveryAddressFromPlant(plantId);
    }
  }, [
    createOnly,
    sheetOpen,
    shopId,
    shops,
    form,
    plantLocked,
    applyDeliveryAddressFromPlant,
  ]);

  useEffect(() => {
    syncPreferredOrgId(plantLocked ? null : shopId, functionalCookiesEnabled);
  }, [functionalCookiesEnabled, shopId, plantLocked]);

  useEffect(() => {
    const formOpen = createOnly || sheetOpen;
    if (!formOpen || !resolvedDeliveryPlantId) return;

    const current = form.getValues('storageLocationId');
    if (current && storageLocations.some((loc) => loc.id === current)) return;

    if (storageLocations.length === 1) {
      form.setValue('storageLocationId', storageLocations[0]!.id, { shouldValidate: true });
    }
  }, [createOnly, sheetOpen, resolvedDeliveryPlantId, storageLocations, form]);

  const selectableProducts = useMemo(() => products, [products]);
  const productMap = useMemo(() => new Map(selectableProducts.map((p) => [p.id, p])), [selectableProducts]);
  // The service-line placeholder product is how the server stores a service line, not something to order.
  const pickerProducts = useMemo(() => selectableProducts.filter((p) => !isServiceLinePlaceholder(p)), [selectableProducts]);
  const normalizedWatchedItems = useMemo(
    () =>
      watchedItems.map((item) => ({
        ...item,
        taxPercent: effectivePoLineTaxPercent(item.productId ?? '', item.taxPercent, productMap),
      })),
    [watchedItems, productMap],
  );
  const lineTotals = sumPoLineTotals(normalizedWatchedItems, poPricesIncludeTax);
  const detailTotals = useMemo(
    () => (detailPO ? purchaseOrderTotals(detailPO, productMap) : null),
    [detailPO, productMap],
  );
  const detailRemarks = useMemo(
    () => (detailPO ? parsePoRemarks(detailPO.remarks).humanRemarks : ''),
    [detailPO],
  );

  const handleExportPoList = useCallback(() => {
    const ok = exportModuleCsv('purchase-orders.csv', filteredPoList, visibleCsvColumns([
      { header: 'PO Number', value: (po) => po.poNumber },
      { header: 'PO Date', value: (po) => csvDate(po.poDate) },
      { header: 'Supplier', value: (po) => supplierDisplayName(po.supplier, po) },
      { header: 'Supplier Mobile', value: (po) => po.oneTimeSupplierPhone ?? '' },
      { header: 'Plant', value: (po) => po.shop?.shopName ?? '' },
      { header: 'Status', value: (po) => po.lifecycleStatus ?? po.status },
      {
        header: 'RFQ Number',
        field: 'rfqId',
        value: (po) => (po.rfqId ? rfqMap.get(po.rfqId)?.rfqNumber ?? '' : ''),
      },
      { header: 'Items', value: (po) => po.items.length },
      {
        header: 'Ordered Qty',
        value: (po) => po.items.reduce((sum, item) => sum + Number(item.orderQty ?? 0), 0),
      },
      {
        header: 'Gross Amount',
        value: (po) => csvMoney(purchaseOrderTotals(po, productMap).grossTotal),
      },
      { header: 'Remarks', field: 'remarks', value: (po) => po.remarks ?? '' },
    ], poFields.isHidden));
    if (ok) toast.success('Purchase orders exported');
    else if (ok === false) toast.error('No purchase orders to export');
  }, [poFields.isHidden, filteredPoList, productMap, rfqMap]);

  const handleExportPoDetail = useCallback(
    (po: PurchaseOrder) => {
      const ok = exportModuleCsv(`${po.poNumber}.csv`, po.items.map((item, index) => ({ po, item, index })), visibleCsvColumns([
        { header: 'PO Number', value: ({ po: current }) => current.poNumber },
        { header: 'PO Date', value: ({ po: current }) => csvDate(current.poDate) },
        { header: 'Supplier', value: ({ po: current }) => supplierDisplayName(current.supplier, current) },
        { header: 'Plant', value: ({ po: current }) => current.shop?.shopName ?? '' },
        { header: 'Status', value: ({ po: current }) => current.lifecycleStatus ?? current.status },
        {
          header: 'RFQ Number',
          field: 'rfqId',
          value: ({ po: current }) =>
            current.rfqId ? rfqMap.get(current.rfqId)?.rfqNumber ?? '' : '',
        },
        { header: 'Product Code', value: ({ item }) => item.product?.productCode ?? '' },
        { header: 'Description', value: ({ item }) => item.product?.description ?? '' },
        { header: 'Order Qty', value: ({ item }) => item.orderQty },
        { header: 'Rate', value: ({ item }) => csvMoney(item.rate) },
        {
          header: 'Tax %',
          value: ({ po: current, item, index }) =>
            effectivePoLineTaxPercent(
              item.productId,
              taxPercentForLine(parsePoRemarks(current.remarks).document.lineItemTaxes, item, index),
              productMap,
            ),
        },
        {
          header: 'Gross Line Total',
          value: ({ po: current, item, index }) => {
            const taxPercent = effectivePoLineTaxPercent(
              item.productId,
              taxPercentForLine(parsePoRemarks(current.remarks).document.lineItemTaxes, item, index),
              productMap,
            );
            return csvMoney(
              computePoLineAmounts({
                ...orderedAmounts(item),
                taxPercent,
              }, parsePoRemarks(current.remarks).document.pricesIncludeTax === true).lineTotal,
            );
          },
        },
        { header: 'Current Stock', value: ({ item }) => item.currentStock },
        { header: 'Min Stock', value: ({ item }) => item.minStock },
        { header: 'Suggested Qty', value: ({ item }) => item.suggestedQty },
        { header: 'Remarks', field: 'remarks', value: ({ po: current }) => current.remarks ?? '' },
      ], poFields.isHidden));
      if (ok) toast.success('Purchase order exported');
      else if (ok === false) toast.error('No PO lines to export');
    },
    [poFields.isHidden, productMap, rfqMap],
  );

  const openCreate = useCallback(() => {
    setEditingPO(null);
    resetCustomFields();
    form.reset({
      poDate: todayDateString(),
        priority: 'Medium',
        paymentTerms: 'Net 30',
      supplier: '',
        deliveryPlantId: shopId ?? '',
        storageLocationId: '',
        deliveryAddress: resolvePoDeliveryAddress(shops.find((s) => s.id === shopId)),
      remarks: '',
      useManualPoNumber: false,
      poNumberManual: '',
      ...defaultPoLogisticsFields(user?.name),
      items: [defaultPoLineItem()],
    });
    setSourceType('DIRECT');
    setOneTimeSupplier(EMPTY_ONE_TIME_SUPPLIER);
    setSourceRfqId('');
    setSourceContractId('');
  }, [form, resetCustomFields, shopId, shops, user?.name]);

  useEffect(() => {
    const rfqPrefill = (location.state as PoPrefillState | null)?.rfqPrefill;
    if (rfqPrefill && location.pathname !== '/purchase-orders/new') {
      navigate('/purchase-orders/new', { state: location.state, replace: true });
      return;
    }
    if (!rfqPrefill) return;
    if (!productMap || productMap.size === 0) return;
    if (prefillAppliedRef.current) return;
    prefillAppliedRef.current = true;
    const items = rfqPrefill.items
      .map((line) => {
        const product = productMap.get(line.productId);
        if (!product) return null;
        return {
          productId: line.productId,
          rfqItemId: line.rfqItemId ?? undefined,
          lineDescription: product.description,
          lineCategory: product.category,
          currentStock: product.currentStock ?? 0,
          minStock: getProductPlant(product, rfqPrefill.shopId)?.minStockLevel ?? 0,
          suggestedQty: 0,
          orderQty: line.orderQty,
          rate: line.rate,
          taxPercent: '',
        };
      })
      .filter(Boolean) as POFormValues['items'];
    if (items.length === 0) {
      toast.error('No products found for RFQ prefill');
      return;
    }
    if (!plantLocked) setSelectedShopId(rfqPrefill.shopId);
    form.reset({
      poDate: todayDateString(),
      priority: 'Medium',
      paymentTerms: 'Net 30',
      supplier: rfqPrefill.supplier ?? '',
      deliveryPlantId: rfqPrefill.shopId,
      storageLocationId: '',
      deliveryAddress: resolvePoDeliveryAddress(shops.find((s) => s.id === rfqPrefill.shopId)),
      remarks: '',
      useManualPoNumber: false,
      poNumberManual: '',
      ...defaultPoLogisticsFields(user?.name),
      items,
    });
    setSourceType('RFQ');
    setSourceRfqId(rfqPrefill.rfqId ?? '');
    setSourceContractId('');
    replace(items);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, productMap, form, shops, user?.name, user?.shopId, plantLocked, navigate, replace]);

  type PoPrefillState = {
    poPrefill?: {
      productId: string;
      shopId: string;
      supplier: string | null;
      orderQty: number;
      rate: number;
      currentStock: number;
      minStockLevel: number;
      suggestedQty: number;
      hasPriorOrder: boolean;
    lastPoNumber: string | null;
    };
  rfqPrefill?: {
    rfqId?: string;
    shopId: string;
    supplier?: string | null;
    items: Array<{ productId: string; rfqItemId?: string | null; orderQty: number; rate: number }>;
  };
  };

  const prefillAppliedRef = useRef(false);
  const newRouteInitializedRef = useRef(false);
  const submitIdempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (location.pathname !== '/purchase-orders/new') {
      prefillAppliedRef.current = false;
      newRouteInitializedRef.current = false;
      return;
    }
    const prefill = (location.state as PoPrefillState | null)?.poPrefill;
    if (!prefill) {
      if (!newRouteInitializedRef.current) {
        newRouteInitializedRef.current = true;
        openCreate();
      }
      return;
    }
    if (prefillAppliedRef.current) return;
    if (!productMap.has(prefill.productId)) return;

    prefillAppliedRef.current = true;
    // The new form is set up by this prefill: without this, the next run (the delivery plant
    // changing below re-creates openCreate) found no prefill and reset the form to a blank PO.
    newRouteInitializedRef.current = true;
    if (!plantLocked) setSelectedShopId(prefill.shopId);
    const prefillItems: POFormValues['items'] = [
      {
        productId: prefill.productId,
        lineDescription: productMap.get(prefill.productId)?.description ?? '',
        lineCategory: productMap.get(prefill.productId)?.category ?? '',
        currentStock: prefill.currentStock,
        minStock: prefill.minStockLevel,
        suggestedQty: prefill.suggestedQty,
        orderQty: prefill.orderQty,
        rate: prefill.rate,
        taxPercent: '',
      },
    ];
    form.reset({
      poDate: todayDateString(),
      priority: 'Medium',
      paymentTerms: 'Net 30',
      supplier: prefill.supplier ?? '',
      deliveryPlantId: prefill.shopId,
      storageLocationId: '',
      deliveryAddress: resolvePoDeliveryAddress(shops.find((s) => s.id === prefill.shopId)),
      remarks:
        prefill.hasPriorOrder && prefill.lastPoNumber
          ? `Reorder (low stock) — last PO ${prefill.lastPoNumber}`
          : 'Reorder (low stock)',
      useManualPoNumber: false,
      poNumberManual: '',
      items: prefillItems,
    });
    setSourceType('DIRECT');
    setSourceRfqId('');
    setSourceContractId('');
    // The line items are a field array: show the prefilled line, as the RFQ prefill does.
    replace(prefillItems);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, openCreate, productMap, form, navigate, shops, user?.shopId, plantLocked, replace]);

  const openEdit = useCallback(
    (po: PurchaseOrder) => {
      setEditingPO(po);
      const { humanRemarks, document: docMeta } = parsePoRemarks(po.remarks);
      const shop = shops.find((s) => s.id === po.shopId);
      if (po.rfqId) {
        setSourceType('RFQ');
        setSourceRfqId(po.rfqId);
      } else if (po.contractId) {
        setSourceType('CONTRACT');
        setSourceContractId(po.contractId);
      } else if (po.oneTimeSupplierName) {
        setSourceType('ONE_TIME');
      } else {
        setSourceType('DIRECT');
      }
      setOneTimeSupplier(
        po.oneTimeSupplierName
          ? { name: po.oneTimeSupplierName, phone: po.oneTimeSupplierPhone ?? '', email: po.oneTimeSupplierEmail ?? '' }
          : EMPTY_ONE_TIME_SUPPLIER,
      );
      resetCustomFields(po);
      form.reset({
        poDate: po.poDate.slice(0, 10),
        priority: 'Medium',
        supplier: po.supplier,
        deliveryPlantId: po.shopId,
        storageLocationId: '',
        deliveryAddress: resolvePoDeliveryAddress(shop),
        remarks: humanRemarks,
        useManualPoNumber: false,
        poNumberManual: po.poNumber,
        ...logisticsFieldsFromDocumentWithPayment(docMeta, 'Net 30'),
        items: po.items.map((it, index) => {
          const savedTaxPercent = taxPercentFromDocument(docMeta, it, index);
          const effectiveTaxPercent = effectivePoLineTaxPercent(
            it.productId,
            savedTaxPercent,
            productMap,
          );
          // A service line comes back on its placeholder product: edit it as a service line again.
          const service = isPoServiceLine(it);
          return {
            productId: service ? '' : it.productId,
            lineDescription: service ? (it.lineDescription ?? '') : it.lineDescription ?? it.product?.description ?? '',
            lineCategory: service ? 'Service' : it.lineCategory ?? it.product?.category ?? '',
            rfqItemId: (it as { rfqItemId?: string | null }).rfqItemId ?? undefined,
            currentStock: it.currentStock,
            minStock: it.minStock,
            suggestedQty: it.suggestedQty,
            // B3.1b-2: as ordered (2 BOX at 600), not as stocked (24 at 50).
            orderQty: it.entryUom ? Number(it.entryQuantity) : it.orderQty,
            rate: it.entryUom ? Number(it.entryRate) : it.rate,
            uom: it.entryUom ?? '',
            taxPercent:
              effectiveTaxPercent > 0
                ? effectiveTaxPercent
                : productMap.get(it.productId)?.taxPreference === 'NON_TAXABLE'
                  ? 0
                  : '',
          };
        }),
      });
      setSheetOpen(true);
    },
    [form, productMap, resetCustomFields, shops],
  );

  async function handleDownloadPoPdf(po: PurchaseOrder) {
    try {
      await downloadDocumentPdf('purchase-order', po.id);
      toast.success('PDF downloaded');
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Could not generate PDF'));
    }
  }

  // B3.2c: variants picked from a template's grid, each at its own purchase price (else the template's).
  const [variantGrid, setVariantGrid] = useState<{ idx: number; template: Product } | null>(null);
  /** kg/l lines: the two-part quantity as typed, per line (and unit), like the goods issue's boxes. */
  const [splitQtyState, setSplitQtyState] = useState<Record<string, { main: string; sub: string }>>({});
  /** The guest house runs without GST: picked products order at 0%. */
  const guestHouseTax = useIsGuestHouse();
  function addVariants(idx: number, template: Product, picks: VariantPick[]) {
    const next = placeVariantLines(form.getValues('items'), idx, picks, {
      // In the stock unit: a line ordered in another unit (boxes) stays apart.
      existing: (line, variantId) => line.productId === variantId && !line.uom,
      add: (line, quantity) => ({ ...line, orderQty: Number(line.orderQty || 0) + quantity }),
      make: (variant, quantity) => {
        const p = productMap.get(variant.id) ?? template;
        return {
          ...defaultPoLineItem(),
          productId: variant.id,
          rfqItemId: resolveRfqItemIdForProduct(variant.id),
          lineDescription: variant.description,
          lineCategory: p.category ?? '',
          currentStock: variant.stock ?? 0,
          orderQty: quantity,
          rate: Number(variant.purchasePrice ?? p.purchasePrice ?? 0),
          taxPercent: (p.taxPreference === 'NON_TAXABLE' ? 0 : '') as number | '',
        };
      },
      empty: defaultPoLineItem,
    });
    replace(next);
  }

  // Auto-fill product fields when product selection changes
  function handleProductChange(idx: number, productId: string) {
    const p = productMap.get(productId);
    if (!p) return;
    const plantId = selectedDeliveryPlantId || shopId || '';
    const plantStock = plantId ? p.stockByShop?.[plantId] : undefined;
    const currentStock = plantStock ?? p.currentStock ?? 0;
    const plantAssignment = plantId ? getProductPlant(p, plantId) : undefined;
    const minStock = plantAssignment?.minStockLevel ?? 0;
    const suggestedQty = Math.max(0, minStock - currentStock);
    const defaultQty = suggestedQty > 0 ? suggestedQty : 1;
    const rfqItemId = resolveRfqItemIdForProduct(productId);

    form.setValue(`items.${idx}.currentStock`, currentStock, { shouldDirty: true });
    form.setValue(`items.${idx}.minStock`, minStock, { shouldDirty: true });
    form.setValue(`items.${idx}.suggestedQty`, suggestedQty, { shouldDirty: true });
    form.setValue(`items.${idx}.orderQty`, defaultQty, { shouldDirty: true });
    form.setValue(`items.${idx}.lineDescription`, p.description ?? '', { shouldDirty: true });
    form.setValue(`items.${idx}.lineCategory`, p.category ?? '', { shouldDirty: true });
    form.setValue(`items.${idx}.rate`, p.purchasePrice ?? 0, { shouldDirty: true });
    // GST from the product: its effective rate (HSN code's, else its own, which follows its category).
    // The guest house orders without GST, so its lines tax at 0.
    const productGst = Number(p.effectiveGstRate ?? p.gstRate ?? 0);
    const lineGst = guestHouseTax ? 0 : p.taxPreference === 'NON_TAXABLE' ? 0 : productGst > 0 ? productGst : '';
    form.setValue(`items.${idx}.taxPercent`, lineGst, {
      shouldDirty: true,
      shouldValidate: true,
    });
    form.setValue(`items.${idx}.rfqItemId`, rfqItemId, { shouldDirty: true });
    clearSplitQty(idx);
  }

  /**
   * After a product was picked, the next empty line opens on its own — unless
   * one is already open at the bottom, or the source blocks new lines.
   */
  function openNextLine() {
    if (!canAddLineItems) return;
    const items = form.getValues('items') ?? [];
    const last = items[items.length - 1];
    if (last && !String(last.productId ?? '').trim() && !String(last.lineDescription ?? '').trim()) return;
    append(defaultPoLineItem());
  }

  /**
   * kg/l lines are typed in two parts (kg + g, l + ml), kept as typed per line
   * (keyed by the line and its unit) so the boxes behave like the goods issue's:
   * what is typed stays, 1000 of the small unit carries into the main one, and
   * the combined total lands in `orderQty` as one number.
   */
  function setSplitOrderQty(idx: number, key: string, mainRaw: string, subRaw: string) {
    const next = combineSplitQty(mainRaw, subRaw);
    setSplitQtyState((prev) => ({ ...prev, [key]: { main: next.main, sub: next.sub } }));
    form.setValue(`items.${idx}.orderQty`, next.total, { shouldDirty: true, shouldValidate: true });
  }

  /** A changed product fills the quantities anew, so the typed split is dropped. */
  function clearSplitQty(idx: number) {
    const lineId = fields[idx]?.id;
    if (!lineId) return;
    setSplitQtyState((prev) => {
      const rest = Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith(`${lineId}:`)));
      return Object.keys(rest).length === Object.keys(prev).length ? prev : rest;
    });
  }

  async function handleQuickSupplierCreate() {
    if (!quickSupplier.supplierName.trim()) {
      toast.error('Supplier name is required');
      return;
    }
    try {
      const created = await createSupplier.mutateAsync({
        supplierName: quickSupplier.supplierName.trim(),
        contactPerson: quickSupplier.contactPerson.trim() || 'Contact',
        email: quickSupplier.email.trim() || `supplier-${Date.now()}@placeholder.local`,
        phone: quickSupplier.phone.trim() || '0000000000',
        companyId: companies[0]?.id,
        paymentTerms: form.getValues('paymentTerms') || 'Net 30',
        categories: [],
      });
      form.setValue('supplier', created.supplierName);
      setSupplierDialogOpen(false);
      setQuickSupplier({ supplierName: '', contactPerson: '', email: '', phone: '' });
      toast.success(`Supplier "${created.supplierName}" created`);
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string | string[] } } })?.response?.data
        ?.message;
      toast.error(Array.isArray(msg) ? msg.join(', ') : msg ?? 'Failed to create supplier');
    }
  }

  function apiErrorMessage(e: unknown): string | undefined {
    return getApiErrorMessage(e, '');
  }

  function isApiNotFound(e: unknown): boolean {
    const err = e as { response?: { status?: number }; message?: string };
    if (err.response?.status === 404) return true;
    const msg = apiErrorMessage(e) ?? '';
    return /cannot\s+post/i.test(msg);
  }

  async function handleSubmit(values: POFormValues, sendNow = false) {
    if (!customFieldForm.validate()) return;
    try {
      const resolvedShopId = values.deliveryPlantId || shopId;
      if (!resolvedShopId) {
        toast.error('Select a delivery plant');
        return;
      }
      if (values.useManualPoNumber && !values.poNumberManual?.trim()) {
        toast.error('Enter a PO number or disable manual numbering.');
        return;
      }
      const oneTimeIssue = oneTime ? oneTimeSupplierProblem(oneTimeSupplier) : null;
      if (oneTimeIssue) {
        toast.error(oneTimeIssue);
        return;
      }
      if (oneTime && sendNow && !oneTimeSupplier.email.trim()) {
        toast.error("Add the one-time supplier's email to send them the purchase order.");
        return;
      }
      const normalizedValues: POFormValues = {
        ...values,
        // A trailing line opened on its own stays out of the order when nothing was typed in it.
        items: values.items
          .map((item) => {
          const product = item.productId ? productMap.get(item.productId) : undefined;
          const hasProduct = Boolean(item.productId?.trim());
          const description = item.lineDescription?.trim() || product?.description || '';
          const category = hasProduct
            ? item.lineCategory?.trim() || product?.category || ''
            : description
              ? 'Service'
              : item.lineCategory?.trim() || '';
          const rfqItemId =
            item.rfqItemId?.trim() || resolveRfqItemIdForProduct(item.productId) || undefined;
          return {
            ...item,
            productId: hasProduct ? item.productId : '',
            rfqItemId,
            lineDescription: description,
            lineCategory: category,
            taxPercent: effectivePoLineTaxPercent(item.productId ?? '', item.taxPercent, productMap),
          };
        })
        .filter((item) => item.productId?.trim() || item.lineDescription?.trim()),
      };

      if (sourceType === 'RFQ' && sourceRfqId) {
        const missingRfqLink = normalizedValues.items.some(
          (item) => item.productId?.trim() && !item.rfqItemId?.trim(),
        );
        if (missingRfqLink) {
          toast.error(
            'Each product line must match an RFQ item. Re-select the RFQ to reload lines.',
          );
          return;
        }
      }
      const missingFields = new Set(
        poFields.missing({
          remarks: normalizedValues.remarks,
          contractId: sourceType === 'CONTRACT' ? sourceContractId : '',
          rfqId: sourceType === 'RFQ' ? sourceRfqId : '',
        }),
      );
      for (const item of normalizedValues.items) {
        for (const field of poFields.missing({ lineDescription: item.lineDescription, lineCategory: item.lineCategory })) {
          if (field.startsWith('line')) missingFields.add(field);
        }
      }
      const missing = missingFieldsMessage([...missingFields], PO_FIELD_LABELS);
      if (missing) {
        toast.error(missing);
        return;
      }
      const deliveryShop = shops.find((s) => s.id === resolvedShopId);
      const mappedPayload = mapPoFormToCreatePayload({
        values: { ...normalizedValues, pricesIncludeTax: poPricesIncludeTax },
        resolvedShopId,
        shop: deliveryShop,
        sourceType,
        sourceRfqId,
        sourceContractId,
      });
      // B3.4b: the supplier record picked (the list is by name), so the order links to it. A one-time supplier's order
      // is booked by the server to the One Time Supplier record, with the seller's details; a regular supplier on an
      // order that was one-time ends that (null).
      const payload = oneTime
        ? {
            ...withoutHiddenFields(mappedPayload, poFields.isHidden, 'items'),
            supplier: ONE_TIME_SUPPLIER_NAME,
            oneTimeSupplierName: oneTimeSupplier.name.trim(),
            oneTimeSupplierPhone: oneTimeSupplier.phone.trim(),
            oneTimeSupplierEmail: oneTimeSupplier.email.trim() || null,
          }
        : {
            ...withSupplierLink(withoutHiddenFields(mappedPayload, poFields.isHidden, 'items'), suppliers, normalizedValues.supplier),
            ...(editingPO?.oneTimeSupplierName ? { oneTimeSupplierName: null } : {}),
          };

      if (sendNow && !oneTime) {
        const supplier = suppliers.find((s) => s.supplierName === normalizedValues.supplier);
        // Only block if the supplier record is loaded AND confirmed to have no email.
        // If suppliers haven't loaded yet (empty array), skip the check and let the
        // backend validate — it returns a safe error via sendToSupplierSafe.
        if (supplier !== undefined && !supplier.email) {
          toast.error('Add an email address to the supplier before sending.');
          return;
        }
      }

      let result;
      if (editingPO) {
        const updatePayload = {
          id: editingPO.id,
          ...payload,
          ...customFieldForm.payload(),
        };
        result = await updateMut.mutateAsync(updatePayload);

        if (sendNow) {
          // Confirm the draft PO first
          await confirmMut.mutateAsync(editingPO.id);
          // Then send to supplier (which queues the email with PDF)
          const emailDelivery = await sendMut.mutateAsync({ id: editingPO.id });
          result = { ...result, emailDelivery };
        }
      } else {
        if (!submitIdempotencyKeyRef.current) {
          submitIdempotencyKeyRef.current =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `po-${Date.now()}`;
        }
        const idempotencyKey = submitIdempotencyKeyRef.current;
        const createPayload = {
          ...payload,
          ...customFieldForm.payload(),
          idempotencyKey,
          confirmOnSend: sendNow,
          ...(sendNow ? { sendToSupplier: true } : {}),
        };

        result = await createMut.mutateAsync(createPayload);
        submitIdempotencyKeyRef.current = null;
      }

      if (sendNow) {
        const emailDelivery = result.emailDelivery;
        if (emailDelivery?.queued) {
          toast.warning(
            emailDelivery.message ??
              `Purchase order ${result.poNumber} queued for email delivery (PDF pending).`,
          );
        } else if (emailDelivery?.sent === false) {
          toast.warning(
            emailDelivery.message ??
              `Purchase order ${result.poNumber} saved, but email could not be sent. Retry from the PO detail view.`,
          );
        } else {
          toast.success(`Purchase order ${result.poNumber} emailed to supplier`);
        }
      } else {
        toast.success(`Purchase order ${result.poNumber} saved as draft`);
      }

      if (guestHouseTax && !editingPO && result.id) {
        // Guest house: the till's purchase order is its purchase — approve it and
        // book the full goods receipt against it, posted at once, so the stock
        // lands without the three extra steps.
        try {
          if (!sendNow) await confirmMut.mutateAsync(result.id);
          const storageLocationId =
            normalizedValues.storageLocationId?.trim() ||
            storageLocations.find((l) => l.shopId === resolvedShopId && l.code?.trim().toLowerCase() === 'main')?.id ||
            storageLocations.find((l) => l.shopId === resolvedShopId)?.id ||
            '';
          const receipt = await autoReceiveCreate.mutateAsync({
            shopId: resolvedShopId,
            grDate: values.poDate,
            purchaseOrderId: result.id,
            receiptType: 'FULL',
            receiptSource: 'PURCHASE_ORDER',
            supplierName: normalizedValues.supplier,
            items: normalizedValues.items
              .filter((item) => item.productId?.trim())
              .map((item) => ({
                productId: item.productId!.trim(),
                quantity: Number(item.orderQty) || 0,
                uom: item.uom?.trim() || productMap.get(item.productId!)?.uom || 'pcs',
                purchaseRate: Number(item.rate) || 0,
                storageLocationId,
                // Posting a receipt requires lots: batch from the PO, expiry one year out.
                batchNumber: `${result.poNumber}-GR`,
                expiryDate: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
              })),
            remarks: `Guest house: auto-received and posted for PO ${result.poNumber}`,
          });
          await autoReceivePost.mutateAsync({ id: receipt.id, idempotencyKey: crypto.randomUUID() });
          queryClient.invalidateQueries({ queryKey: poKeys.lists() });
          toast.success(
            `Purchase order ${result.poNumber} approved and fully received — stock updated`,
          );
        } catch (receiveError: unknown) {
          toast.warning(
            `Purchase order ${result.poNumber} created, but its auto-approve or goods receipt failed: ${
              apiErrorMessage(receiveError) ?? 'unknown error'
            }`,
            { duration: 12000 },
          );
        }
      }
      if (createOnly) {
        // The PO may have been saved under a delivery plant other than the list's
        // default filter (resolvePreferredOrgId falls back to the cookie/first shop on
        // a fresh mount). Persist the created PO's plant so the list initializes its
        // filter to where the PO actually lives — otherwise the new PO stays hidden.
        if (result.shopId) {
          try {
            sessionStorage.setItem('po:activeShopId', result.shopId);
          } catch {
            /* sessionStorage unavailable — fall back to nav state below */
          }
          setSelectedShopId(result.shopId);
        }
        draft.clear();
        queryClient.invalidateQueries({ queryKey: poKeys.lists() });
        navigate('/purchase-orders', { state: { fromCreate: true, shopId: result.shopId } });
        return;
      }
      setSheetOpen(false);
      form.reset();
      setDetailId(result.id);
    } catch (e: unknown) {
      if (customFieldForm.showApiErrors(e)) return;
      toast.error(apiErrorMessage(e) ?? (editingPO ? 'Failed to update purchase order' : 'Failed to create purchase order'));
    }
  }

  // A new PO keeps what has been typed as a draft on this device, so leaving for another
  // section and coming back brings it back. A form opened from a reorder or RFQ link starts
  // from that link instead, so it neither restores nor saves a draft.
  const [openedWithPrefill] = useState(() => {
    const state = location.state as PoPrefillState | null;
    return Boolean(state?.poPrefill || state?.rfqPrefill);
  });
  const watchedFormValues = form.watch();
  const draft = useFormDraft(
    createOnly && !openedWithPrefill ? 'purchase-order' : null,
    { form: watchedFormValues, sourceType, sourceRfqId, sourceContractId, oneTimeSupplier },
    (saved) => {
      // Keep the blank form as the baseline, so Cancel asks before throwing restored entries away.
      form.reset(saved.form, { keepDefaultValues: true });
      replace(saved.form.items ?? []);
      setSourceType(saved.sourceType ?? 'DIRECT');
      setOneTimeSupplier(saved.oneTimeSupplier ?? EMPTY_ONE_TIME_SUPPLIER);
      setSourceRfqId(saved.sourceRfqId ?? '');
      setSourceContractId(saved.sourceContractId ?? '');
    },
  );

  /** Lines the auto-open opened are skipped at submit time when nothing was typed in them, instead of erroring. */
  function dropBlankItems() {
    const items = form.getValues('items') ?? [];
    const kept = items.filter((line) => String(line.productId ?? '').trim() || String(line.lineDescription ?? '').trim());
    if (kept.length !== items.length && kept.length > 0) {
      form.setValue('items', kept, { shouldDirty: true, shouldValidate: true });
    }
  }
  const submitDraft = (event?: FormEvent) => { dropBlankItems(); form.handleSubmit((values) => handleSubmit(values, false))(event); };
  const submitSend = (event?: FormEvent) => { dropBlankItems(); form.handleSubmit((values) => handleSubmit(values, true))(event); };

  async function handleResendToSupplier(po: PurchaseOrder) {
    try {
      const result = await sendMut.mutateAsync({ id: po.id, resend: true }) as {
        to?: string;
        pdfAttached?: boolean;
        sent?: boolean;
        queued?: boolean;
        message?: string;
        emailStatus?: string;
      };
      const to = result?.to?.trim();
      if (result?.queued) {
        toast.warning(
          result.message ??
            `Purchase order ${po.poNumber} is queued for email delivery (PDF pending).`,
        );
        return;
      }
      const pdfNote = result?.pdfAttached === false ? ' (PDF attachment could not be generated)' : '';
      toast.success(
        to
          ? `Purchase order ${po.poNumber} emailed to ${to}${pdfNote}`
          : `Purchase order ${po.poNumber} emailed to supplier${pdfNote}`,
      );
    } catch (e: unknown) {
      const err = e as { response?: { status?: number } };
      if (err.response?.status === 403) {
        toast.error('You do not have permission to email purchase orders.');
        return;
      }
      if (isApiNotFound(e)) {
        toast.error(
          'Send endpoint not found. Restart the API so POST /purchase-orders/:id/send is available.',
        );
        return;
      }
      toast.error(apiErrorMessage(e) ?? 'Failed to email purchase order to supplier');
    }
  }

  async function handleConfirm(id: string) {
    try {
      await confirmMut.mutateAsync(id);
      toast.success('Purchase order confirmed');
    } catch {
      toast.error('Failed to confirm purchase order');
    }
    setConfirmState(null);
  }

  async function handleCancelPo() {
    if (!cancelDialog) return;
    try {
      await cancelMut.mutateAsync(cancelDialog.id);
      toast.success('Purchase order cancelled');
      setCancelDialog(null);
      setDetailId(null);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to cancel purchase order'));
    }
  }

  function handleConvertToGR(poId: string) {
    navigate(`/goods-receipts/new?fromPo=${poId}`);
  }

  useEffect(() => {
    watchedItems.forEach((item, idx) => {
      if (!item?.productId) return;
      const product = productMap.get(item.productId);
      if (product?.taxPreference !== 'NON_TAXABLE') return;
      const currentTax = item.taxPercent;
      if (currentTax === 0 || currentTax === '') return;
      form.setValue(`items.${idx}.taxPercent`, 0, {
        shouldDirty: currentTax !== undefined,
        shouldValidate: true,
      });
    });
  }, [form, productMap, watchedItems]);

  function formatCurrency(val: number) {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(val);
  }

  function lifecycleSteps(po: PurchaseOrder, bills = detailPoBills): P2PStep[] {
    const status = po.lifecycleStatus ?? po.status;
    const hasBill = bills.length > 0;
    const billPaid = bills.some((bill) => {
      const total = Number(bill.totalValue ?? 0);
      const paid = Number(bill.paidValue ?? 0);
      return total > 0 && paid >= total;
    });
    const invoiceState =
      billPaid || hasBill
        ? 'done'
        : status === 'FULLY_RECEIVED'
          ? 'active'
          : 'todo';
    const paymentState = billPaid ? 'done' : hasBill ? 'active' : 'todo';
    return [
      { key: 'po', label: 'PO confirmed', state: status === 'DRAFT' ? 'active' : 'done' },
      {
        key: 'partial',
        label: 'Partial GR',
        state: status === 'PARTIALLY_RECEIVED' ? 'active' : status === 'FULLY_RECEIVED' ? 'done' : 'todo',
      },
      { key: 'full', label: 'PO fully received', state: status === 'FULLY_RECEIVED' ? 'done' : 'todo' },
      { key: 'invoice', label: 'Invoice & payable', state: invoiceState },
      { key: 'payment', label: 'Payment tracking', state: paymentState },
    ];
  }


  const poActionButtons = (
    <>
      <Button
        type="button"
        variant="outline"
        {...(createOnly ? { form: 'po-form' } : {})}
        onClick={() => {
          if (form.formState.isDirty) {
            setFormCancelConfirmOpen(true);
          } else {
            draft.clear();
            form.reset();
            setSheetOpen(false);
            if (location.pathname === '/purchase-orders/new') {
              navigate('/purchase-orders');
            }
          }
        }}
      >
        Cancel
      </Button>
      <Button
        type="submit"
        variant="outline"
        {...(createOnly ? { form: 'po-form' } : {})}
        disabled={createMut.isPending || sendMut.isPending || !canMutatePo}
      >
        <ShoppingCart className="h-4 w-4" />
        {createMut.isPending ? 'Saving...' : 'Save as Draft'}
      </Button>
      <Button
        type="button"
        onClick={submitSend}
        disabled={createMut.isPending || sendMut.isPending || !canMutatePo || !canApprovePo}
        title={canApprovePo ? undefined : 'Sending confirms the PO, which needs approval permission'}
      >
        <Send className="h-4 w-4" />
        {sendMut.isPending ? 'Sending...' : 'Save & Send'}
      </Button>
    </>
  );

  const purchaseOrderForm = (
<form
      id="po-form"
      onSubmit={submitDraft}
      className={cn(createOnly ? 'space-y-5' : 'mt-6 space-y-5')}
      {...draft.bind}
    >
      <DraftNotice draft={draft} />
      <FormSection title="Order Details & Delivery">
        <FormRows>
      {!editingPO && (
        <>
            {/* Wide enough for "One Time Supplier" without cutting it off. */}
            <div className="fr-sm" style={{ '--fr-w': '190px' } as React.CSSProperties}>
              <Label htmlFor="po-type">PO Type</Label>
              <Select
                value={sourceType}
                onValueChange={(v: PoSourceType) => {
                  setSourceType(v);
                  // The supplier field stands for the One Time Supplier record while the order is one-time.
                  if (v === 'ONE_TIME') form.setValue('supplier', ONE_TIME_SUPPLIER_NAME, { shouldValidate: true });
                  else if (form.getValues('supplier') === ONE_TIME_SUPPLIER_NAME) form.setValue('supplier', '');
                }}
              >
                <SelectTrigger id="po-type" className={PO_SELECT_TRIGGER}><SelectValue /></SelectTrigger>
                <SelectContent className={PO_SELECT_CONTENT}>
                  <SelectItem value="DIRECT">Direct PO</SelectItem>
                  <SelectItem value="ONE_TIME">One Time Supplier</SelectItem>
                  {!poFields.isHidden('rfqId') && <SelectItem value="RFQ">From RFQ</SelectItem>}
                  {!poFields.isHidden('contractId') && <SelectItem value="CONTRACT">From Contract</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            {sourceType === 'RFQ' && (
              <div className="fr-lg">
                <Label htmlFor="po-source-rfq">RFQ</Label>
                <Select
                  value={sourceRfqId || undefined}
                  onValueChange={(id) => {
                    setSourceRfqId(id);
                    const rfq = rfqMap.get(id);
                    if (!rfq) return;
                    const plantId = rfq.shopId ?? rfq.shop?.id ?? '';
                    if (plantId) {
                      form.setValue('deliveryPlantId', plantId);
                      if (!plantLocked) setSelectedShopId(plantId);
                      form.setValue('storageLocationId', '');
                      applyDeliveryAddressFromPlant(plantId);
                    }
                    form.setValue('supplier', rfq.suppliers?.[0]?.supplier?.supplierName ?? '');
                    const remainingLines =
                      rfq.fulfillment?.lines?.filter((l) => l.remainingQty > 0) ?? rfq.fulfillment?.lines ?? [];
                    if ((rfq.fulfillment?.posRemaining ?? 1) <= 0 || remainingLines.length === 0) {
                      replace([defaultPoLineItem()]);
                      toast.error('All RFQ lines are already allocated to purchase orders');
                      return;
                    }
                    const itemMap = new Map((rfq.items ?? []).map((it) => [it.id, it]));
                    const nextItems: POFormValues['items'] = remainingLines.flatMap((line) => {
                      const rfqItem = itemMap.get(line.rfqItemId);
                      const productId = rfqItem?.productId ?? rfqItem?.product?.id ?? '';
                      if (!productId) return [];
                      return [
                        {
                          productId,
                          rfqItemId: line.rfqItemId,
                          lineDescription: rfqItem?.product?.description ?? rfqItem?.description ?? '',
                          lineCategory: rfqItem?.product?.category ?? '',
                          currentStock: 0,
                          minStock: 0,
                          suggestedQty: Number(line.remainingQty ?? 0),
                          orderQty: Number(line.remainingQty ?? 0),
                          rate: Number(rfqItem?.product?.purchasePrice ?? 0),
                          taxPercent: '',
                        },
                      ];
                    });
                    replace(nextItems.length > 0 ? nextItems : [defaultPoLineItem()]);
                  }}
                >
                  <SelectTrigger id="po-source-rfq" className={PO_SELECT_TRIGGER}><SelectValue placeholder="Select RFQ" /></SelectTrigger>
                  <SelectContent className={PO_SELECT_CONTENT}>
                    {rfqs.map((r) => (
                      <SelectItem key={r.id} value={r.id}>{r.rfqNumber} - {r.title}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {sourceRfqId && selectedRfq?.fulfillment && (
                  <p className="text-[11px] text-muted-foreground">
                    RFQ progress: {selectedRfq.fulfillment.linesFullyOrdered}/{selectedRfq.fulfillment.totalLines} lines ordered ·
                    POs {selectedRfq.fulfillment.posCreated}/{selectedRfq.fulfillment.maxPos} (remaining {selectedRfq.fulfillment.posRemaining})
                  </p>
                )}
              </div>
            )}
            {sourceType === 'CONTRACT' && (
              <div className="fr-lg">
                <Label htmlFor="po-source-contract">Contract</Label>
                <Select
                  value={sourceContractId}
                  onValueChange={(id) => {
                    setSourceContractId(id);
                    const contract = contracts.find((c) => c.id === id);
                    if (!contract) return;
                    form.setValue('supplier', contract.supplier?.supplierName ?? '');
                    replace(
                      ((contract as { items?: Array<{ productId?: string; quantity?: number; unitPrice?: number }> }).items ?? []).map(
                        (it) => ({
                          productId: it.productId ?? '',
                          rfqItemId: undefined,
                          lineDescription: '',
                          lineCategory: '',
                          currentStock: 0,
                          minStock: 0,
                          suggestedQty: Number(it.quantity ?? 0),
                          orderQty: Number(it.quantity ?? 0),
                          rate: Number(it.unitPrice ?? 0),
                          taxPercent: '' as number | '',
                        }),
                      ),
                    );
                  }}
                >
                  <SelectTrigger id="po-source-contract" className={PO_SELECT_TRIGGER}><SelectValue placeholder="Select Contract" /></SelectTrigger>
                  <SelectContent className={PO_SELECT_CONTENT}>
                    {contracts.map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.contractNumber} - {c.title}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
        </>
      )}
          {oneTime ? (
            <>
              <div className="fr-md" data-testid="po-one-time-supplier">
                <Label htmlFor="po-one-time-name">Supplier name *</Label>
                <Input
                  id="po-one-time-name"
                  required
                  maxLength={120}
                  autoComplete="off"
                  value={oneTimeSupplier.name}
                  onChange={(e) => setOneTimeSupplier((p) => ({ ...p, name: e.target.value }))}
                />
              </div>
              <div className="fr-sm">
                <Label htmlFor="po-one-time-phone">Mobile number *</Label>
                <Input
                  id="po-one-time-phone"
                  type="tel"
                  inputMode="tel"
                  required
                  maxLength={20}
                  autoComplete="off"
                  value={oneTimeSupplier.phone}
                  onChange={(e) => setOneTimeSupplier((p) => ({ ...p, phone: e.target.value }))}
                />
              </div>
              <div className="fr-md">
                <Label htmlFor="po-one-time-email">Email (optional)</Label>
                <Input
                  id="po-one-time-email"
                  type="email"
                  maxLength={254}
                  autoComplete="off"
                  value={oneTimeSupplier.email}
                  onChange={(e) => setOneTimeSupplier((p) => ({ ...p, email: e.target.value }))}
                />
              </div>
            </>
          ) : (
          <div className="fr-lg">
            <Label htmlFor="supplier">Supplier *</Label>
            <Controller
              control={form.control}
              name="supplier"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(v) => {
                    if (v === CREATE_SUPPLIER_OPTION) {
                      setSupplierDialogOpen(true);
                      return;
                    }
                    field.onChange(v);
                  }}
                >
                  <SelectTrigger
                    id="supplier"
                    className={cn(
                      PO_SELECT_TRIGGER,
                      form.formState.errors.supplier && 'border-destructive',
                    )}
                  >
                    <SelectValue placeholder="Select supplier" />
                  </SelectTrigger>
                  <SelectContent className={PO_SELECT_CONTENT}>
                    <SelectItem value={CREATE_SUPPLIER_OPTION} className="font-medium text-primary">
                      + Create new supplier
                    </SelectItem>
                    {/* The One Time Supplier record is chosen with the PO type, not from this list. */}
                    {suppliers.filter((s) => !isOneTimeSupplier(s)).map((s) => (
                      <SelectItem key={s.id} value={s.supplierName}>
                        {s.supplierName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {form.formState.errors.supplier && (
              <p className="text-xs text-destructive">{form.formState.errors.supplier.message}</p>
            )}
          </div>
          )}
          <div className="fr-md">
            <Label htmlFor="po-delivery-plant">Delivery Plant *</Label>
            <Controller
              control={form.control}
              name="deliveryPlantId"
              render={({ field }) => (
                <Select
                  value={field.value || ''}
                  onValueChange={(value) => {
                    field.onChange(value);
                    if (!plantLocked) setSelectedShopId(value);
                    form.setValue('storageLocationId', '');
                    applyDeliveryAddressFromPlant(value);
                  }}
                  disabled={deliveryPlantLocked}
                >
                  <SelectTrigger
                    id="po-delivery-plant"
                    className={cn(
                      PO_SELECT_TRIGGER,
                      deliveryPlantLocked && 'opacity-80',
                      form.formState.errors.deliveryPlantId && 'border-destructive',
                    )}
                  >
                    <SelectValue placeholder="Select plant" />
                  </SelectTrigger>
                  <SelectContent className={PO_SELECT_CONTENT} position="popper">
                    {shops.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.shopName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {form.formState.errors.deliveryPlantId && (
              <p className="text-xs text-destructive">
                {form.formState.errors.deliveryPlantId.message}
              </p>
            )}
            {deliveryPlantLocked && shops.length <= 1 && (
              <p className="text-xs text-muted-foreground">Only one plant is available for your organisation.</p>
            )}
            {deliveryPlantLocked && shops.length > 1 && isShopScopedRole(user?.role) && (
              <p className="text-xs text-muted-foreground">Locked to your assigned plant.</p>
            )}
          </div>
          <div className="fr-lg">
            <Label htmlFor="po-delivery-address">Delivery address</Label>
            <Input
              id="po-delivery-address"
              aria-describedby="po-delivery-address-hint"
              readOnly
              className="cursor-default bg-muted/80"
              {...form.register('deliveryAddress')}
            />
            <p id="po-delivery-address-hint" className="text-xs text-muted-foreground">
              From selected plant
              {(() => { const n = shops.find((s) => s.id === resolvedDeliveryPlantId)?.shopName; return n ? `: ${n}` : ''; })()}
            </p>
          </div>
          {/* Storage location is chosen on the goods receipt: a PO has no
              storage-location field, so selecting one here was discarded. */}
          <div className="fr-pair">
            <div className="fr-sm">
              <Label htmlFor="poDate">PO Date</Label>
              <Input
                id="poDate"
                type="date"
                max={todayDateString()}
                title="Date the order is issued (today or earlier)"
                {...form.register('poDate')}
              />
              {form.formState.errors.poDate && (
                <p className="text-xs text-destructive">{form.formState.errors.poDate.message}</p>
              )}
            </div>
            <div className="fr-sm">
              <Label htmlFor="po-payment-terms">Payment Terms</Label>
              <Controller
                control={form.control}
                name="paymentTerms"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="po-payment-terms" className={PO_SELECT_TRIGGER}>
                      <SelectValue placeholder="Payment terms" />
                    </SelectTrigger>
                    <SelectContent className={PO_SELECT_CONTENT}>
                      <SelectItem value="Immediate">Immediate</SelectItem>
                      <SelectItem value="Net 15">Net 15</SelectItem>
                      <SelectItem value="Net 30">Net 30</SelectItem>
                      <SelectItem value="Net 45">Net 45</SelectItem>
                      <SelectItem value="Net 60">Net 60</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>
          <div className="fr-pair">
            <div className="fr-md">
              <Label htmlFor="po-requisitioner">Requested By</Label>
              <Input
                id="po-requisitioner"
                placeholder="Name"
                {...form.register('requisitioner')}
              />
            </div>
            <div className="fr-md">
              <Label htmlFor="po-department">Department</Label>
              <Controller
                control={form.control}
                name="department"
                render={({ field }) => (
                  <Select value={field.value || undefined} onValueChange={field.onChange}>
                    <SelectTrigger id="po-department" className={PO_SELECT_TRIGGER}>
                      <SelectValue placeholder="Department" />
                    </SelectTrigger>
                    <SelectContent className={PO_SELECT_CONTENT}>
                      {DEPARTMENT_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>
          <div className="fr-sm">
            <Label htmlFor="po-priority">Priority</Label>
            <Controller
              control={form.control}
              name="priority"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="po-priority" className={PO_SELECT_TRIGGER}>
                    <SelectValue placeholder="Priority" />
                  </SelectTrigger>
                  <SelectContent className={PO_SELECT_CONTENT}>
                    <SelectItem value="Low">Low</SelectItem>
                    <SelectItem value="Medium">Medium</SelectItem>
                    <SelectItem value="High">High</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          <div className="fr-lg">
            <p className="text-xs font-medium leading-none">PO number</p>
            <div className="flex items-center gap-2">
              <label className="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-2 text-sm" title="Leave unchecked to auto-generate the PO number">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={!!manualNumberEnabled}
                  onChange={(e) =>
                    form.setValue('useManualPoNumber', e.target.checked, { shouldDirty: true })
                  }
                />
                Enter manually
              </label>
              <Input
                aria-label="PO number"
                className="min-w-0 flex-1"
                placeholder="PO-0001"
                disabled={!manualNumberEnabled}
                {...form.register('poNumberManual')}
              />
            </div>
          </div>
        </FormRows>
      </FormSection>

      <Dialog open={supplierDialogOpen} onOpenChange={setSupplierDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Supplier</DialogTitle>
            <DialogDescription>Add a supplier and use it on this purchase order.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="space-y-1">
              <Label htmlFor="po-quick-supplier-name">Supplier Name *</Label>
              <Input
                id="po-quick-supplier-name"
                required
                className="text-sm"
                value={quickSupplier.supplierName}
                onChange={(e) =>
                  setQuickSupplier((p) => ({ ...p, supplierName: e.target.value }))
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="po-quick-supplier-contact">Contact Person</Label>
              <Input
                id="po-quick-supplier-contact"
                className="text-sm"
                value={quickSupplier.contactPerson}
                onChange={(e) =>
                  setQuickSupplier((p) => ({ ...p, contactPerson: e.target.value }))
                }
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="po-quick-supplier-email">Email</Label>
                <Input
                  id="po-quick-supplier-email"
                  className="text-sm"
                  type="email"
                  value={quickSupplier.email}
                  onChange={(e) => setQuickSupplier((p) => ({ ...p, email: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="po-quick-supplier-phone">Phone</Label>
                <Input
                  id="po-quick-supplier-phone"
                  type="tel"
                  className="text-sm"
                  value={quickSupplier.phone}
                  onChange={(e) => setQuickSupplier((p) => ({ ...p, phone: e.target.value }))}
                />
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setSupplierDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={createSupplier.isPending}
              onClick={handleQuickSupplierCreate}
            >
              {createSupplier.isPending ? 'Saving…' : 'Create & Select'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <div className="grid items-start gap-x-8 gap-y-4 border-t border-border pt-4 xl:grid-cols-[minmax(0,auto)_minmax(0,1fr)]">
      <PoLogisticsTaxFields form={form} />

      {!poFields.isHidden('remarks') && (
        <FormSection title={poFields.isRequired('remarks') ? 'Remarks *' : 'Remarks'} className="border-t-0 pt-0">
          <Textarea
            id="remarks"
            aria-label="Remarks"
            rows={2}
            className="max-w-[640px] min-h-[80px]"
            required={poFields.isRequired('remarks')}
            placeholder={poFields.isRequired('remarks') ? 'Required by your organisation' : 'Optional notes…'}
            {...form.register('remarks')}
          />
        </FormSection>
      )}
      </div>

      <FormSection
        title="Line Items"
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => append(defaultPoLineItem())}
            disabled={!canAddLineItems}
            className="w-full sm:w-auto"
          >
            <Plus className="h-3 w-3" /> Add Item
          </Button>
        }
      >
        <VariantGridDialog
          template={variantGrid?.template ?? null}
          shopId={selectedDeliveryPlantId || shopId || undefined}
          onClose={() => setVariantGrid(null)}
          onAdd={(picks) => {
            if (variantGrid) addVariants(variantGrid.idx, variantGrid.template, picks);
          }}
        />
        {!canAddLineItems && lineItemsHint && (
          <div className="mb-3 rounded-md border border-blue-200 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-500/10 px-3 py-2 text-xs text-blue-700 dark:text-blue-300">
            {lineItemsHint}
          </div>
        )}

        {form.formState.errors.items?.root && (
          <p className="mb-2 text-xs text-destructive">{form.formState.errors.items.root.message}</p>
        )}

        {/* Items table */}
        <div className="relative overflow-x-auto rounded-md border">
          <Table className="table-fixed w-full min-w-[860px] [&_td]:align-top">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[20%]">Product</TableHead>
                <TableHead className="w-[6%] text-right">Stock</TableHead>
                <TableHead className="w-[16%]">Description</TableHead>
                <TableHead className="w-[15%] text-right">Order Qty</TableHead>
                <TableHead className="w-[9%]">UOM</TableHead>
                <TableHead className="w-[10%] text-right">Rate</TableHead>
                <TableHead className="w-[8%] text-right">GST %</TableHead>
                <TableHead className="w-[10%] text-right">Line Total</TableHead>
                <TableHead className="w-10"><span className="sr-only">Remove</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {fields.map((field, idx) => {
                const row = watchedItems[idx] ?? {};
                const product = productMap.get(row.productId ?? '');
                // kg/l lines get the two-part quantity in the guest house only.
                const rowUnits = guestHouseTax ? splitQtyUnit(row.uom || product?.uom || '') : null;
                const isNonTaxable = product?.taxPreference === 'NON_TAXABLE';
                const line = computePoLineAmounts({
                  ...row,
                  taxPercent: effectivePoLineTaxPercent(
                    row.productId ?? '',
                    row.taxPercent,
                    productMap,
                  ),
                }, poPricesIncludeTax);

                return (
                  <TableRow key={field.id}>
                    {/* Product select */}
                    <TableCell className="overflow-hidden">
                      <Controller
                        control={form.control}
                        name={`items.${idx}.rfqItemId`}
                        render={({ field: rfqField }) => <input type="hidden" {...rfqField} value={rfqField.value ?? ''} />}
                      />
                      <Controller
                        control={form.control}
                        name={`items.${idx}.productId`}
                        render={({ field: f }) => (
                          <ProductPicker
                            products={pickerProducts}
                            value={f.value}
                            price="purchase"
                            ariaLabel={`Product, line ${idx + 1}`}
                            placeholder={
                              !f.value && row.lineCategory === 'Service'
                                ? 'Service line (type to pick a product instead)'
                                : 'Type product name or code (optional)…'
                            }
                            className={cn('w-full max-w-full', PO_CELL_FIELD)}
                            leadingOption={{
                              label: 'Service line',
                              typedLabel: (typed) => `Add “${typed}” as a service line`,
                              onSelect: (typed) => {
                                f.onChange('');
                                form.setValue(`items.${idx}.lineCategory`, 'Service', { shouldDirty: true });
                                form.setValue(`items.${idx}.rfqItemId`, undefined, { shouldDirty: true });
                                if (typed) form.setValue(`items.${idx}.lineDescription`, typed, { shouldDirty: true });
                              },
                            }}
                            onSelect={(picked) => {
                              // B3.2c: a template opens its grid (once this list has closed); the variants take this line's place.
                              if (picked.isTemplate) {
                                window.setTimeout(() => setVariantGrid({ idx, template: picked }), 0);
                                return;
                              }
                              f.onChange(picked.id);
                              handleProductChange(idx, picked.id);
                              // A new empty line opens for the next product.
                              openNextLine();
                            }}
                          />
                        )}
                      />
                      {form.formState.errors.items?.[idx]?.productId && (
                        <p className="mt-0.5 text-xs text-destructive">
                          {form.formState.errors.items[idx]?.productId?.message}
                        </p>
                      )}
                    </TableCell>

                    {/* Current Stock (read-only) */}
                    <TableCell className="text-right">
                      <span className="block py-2 text-xs tabular-nums text-muted-foreground" aria-label={`Stock, line ${idx + 1}`}>
                        {formatStockQty(row.currentStock)}
                      </span>
                    </TableCell>

                    {/* Description (editable) */}
                    <TableCell>
                      <div className="space-y-1">
                        {poFields.isHidden('lineDescription') ? (
                          <p className="text-xs">{product?.description ?? '—'}</p>
                        ) : (
                          <Input
                            className="h-9 w-full"
                            aria-label={`Description, line ${idx + 1}`}
                            placeholder={product?.description ?? 'Description'}
                            {...form.register(`items.${idx}.lineDescription`)}
                            onChange={(e) => {
                              form.setValue(`items.${idx}.lineDescription`, e.target.value, {
                                shouldDirty: true,
                              });
                              const next = e.target.value.trim();
                              const productId = form.getValues(`items.${idx}.productId`);
                              if (!productId?.trim() && next) {
                                form.setValue(`items.${idx}.lineCategory`, 'Service', { shouldDirty: true });
                              }
                            }}
                            onBlur={(e) => {
                              const next = e.target.value?.trim();
                              const productId = form.getValues(`items.${idx}.productId`);
                              if (!productId?.trim() && next) {
                                form.setValue(`items.${idx}.lineCategory`, 'Service', { shouldDirty: true });
                              }
                            }}
                          />
                        )}
                        {!product && !poFields.isHidden('lineDescription') && (
                          <p className="text-xs text-muted-foreground">Required without a product</p>
                        )}
                        {!poFields.isHidden('lineCategory') && (
                          <p className="text-xs text-muted-foreground">
                            Category: {row.lineCategory || product?.category || '—'}
                          </p>
                        )}
                      </div>
                    </TableCell>

                    {/* Order Qty (editable) — kg/l lines in two parts, typed straight into the boxes */}
                    <TableCell>
                      {(() => {
                        const units = rowUnits;
                        if (!units) return null;
                        const key = `${field.id}:${units.main}`;
                        const splitBox = splitQtyState[key] ?? splitForInput(numPo(row.orderQty));
                        return (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <div className="relative min-w-[72px] flex-1">
                                <Input
                                  type="number"
                                  min={0}
                                  step="any"
                                  inputMode="decimal"
                                  aria-label={`Quantity in ${units.main}, line ${idx + 1}`}
                                  className="h-9 w-full min-w-0 pr-6 text-right"
                                  value={splitBox.main}
                                  placeholder="0"
                                  onChange={(e) => setSplitOrderQty(idx, key, e.target.value, splitBox.sub)}
                                />
                                <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-medium text-muted-foreground">
                                  {units.main}
                                </span>
                              </div>
                              <div className="relative min-w-[64px] flex-1">
                                <Input
                                  type="number"
                                  min={0}
                                  step="any"
                                  inputMode="decimal"
                                  aria-label={`Extra in ${units.sub}, line ${idx + 1}`}
                                  className="h-9 w-full min-w-0 pr-6 text-right"
                                  value={splitBox.sub}
                                  placeholder="0"
                                  title={`The ${units.sub} part; 1000 ${units.sub} = 1 ${units.main}`}
                                  onChange={(e) => setSplitOrderQty(idx, key, splitBox.main, e.target.value)}
                                />
                                <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-medium text-muted-foreground">
                                  {units.sub}
                                </span>
                              </div>
                            </div>
                            <p className="text-[10px] text-muted-foreground">
                              = {numPo(row.orderQty)} {units.main}
                            </p>
                          </div>
                        );
                      })()}
                      {!rowUnits && (
                        <Input
                          type="number"
                          min={1}
                          step={1}
                          aria-label={`Order quantity, line ${idx + 1}`}
                          className="h-9 w-full text-right"
                          {...form.register(`items.${idx}.orderQty`, {
                            onChange: () => form.trigger(`items.${idx}.orderQty`),
                          })}
                        />
                      )}
                      {form.formState.errors.items?.[idx]?.orderQty && (
                        <p className="mt-0.5 text-xs text-destructive">
                          {form.formState.errors.items[idx]?.orderQty?.message}
                        </p>
                      )}
                    </TableCell>

                    {/* UOM (from product) */}
                    <TableCell>
                      <LineUnitSelect
                        productId={row.productId ?? ''}
                        uom={row.uom || product?.uom || ''}
                        quantity={Number(row.orderQty ?? 0)}
                        rate={Number(row.rate ?? 0)}
                        label={`Unit, line ${idx + 1}`}
                        onChange={(uom, rate) => {
                          form.setValue(`items.${idx}.uom`, uom, { shouldDirty: true });
                          form.setValue(`items.${idx}.rate`, rate, { shouldDirty: true });
                        }}
                      />
                    </TableCell>

                    {/* Rate (editable) */}
                    <TableCell className="text-right">
                      <Input
                        type="number"
                        min={0}
                        step={0.01}
                        aria-label={`Rate, line ${idx + 1}`}
                        className="h-9 w-full text-right"
                        {...form.register(`items.${idx}.rate`, {
                          onChange: () => form.trigger(`items.${idx}.rate`),
                        })}
                      />
                    </TableCell>

                    {/* Tax % (per line) */}
                    <TableCell className="text-right">
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        step={0.01}
                        aria-label={`Tax percent, line ${idx + 1}`}
                        className="h-9 w-full px-2 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        placeholder={isNonTaxable ? 'Fixed at 0' : '0'}
                        value={
                          isNonTaxable
                            ? 0
                            : row.taxPercent === undefined || row.taxPercent === null
                              ? ''
                              : row.taxPercent
                        }
                        disabled={isNonTaxable}
                        onChange={(event) => {
                          const nextValue = event.target.value;
                          form.setValue(
                            `items.${idx}.taxPercent`,
                            nextValue === '' ? '' : Number(nextValue),
                            {
                              shouldDirty: true,
                              shouldValidate: true,
                            },
                          );
                        }}
                      />
                    </TableCell>

                    {/* Line Value (qty × rate + tax) */}
                    <TableCell className="text-right text-sm font-medium tabular-nums">
                      {numPo(row.orderQty) > 0 && numPo(row.rate) > 0 ? (
                        formatCurrency(line.lineTotal)
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>

                    {/* Remove */}
                    <TableCell>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-destructive hover:text-destructive"
                        aria-label={`Remove line ${idx + 1}`}
                        title={fields.length <= 1 ? 'A purchase order needs at least one line' : undefined}
                        onClick={() => fields.length > 1 && remove(idx)}
                        disabled={fields.length <= 1}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
            <TableFooter className="hidden sm:table-footer-group">
              {/* One line for the totals, so the form stays on one screen. */}
              <TableRow>
                <TableCell colSpan={9} className="py-2 text-right">
                  <span className="inline-flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1">
                    <span className="text-xs text-muted-foreground">
                      Subtotal (Excl. GST) <span className="ml-1 text-sm tabular-nums text-foreground">{formatCurrency(lineTotals.subtotal)}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      GST / Tax <span className="ml-1 text-sm tabular-nums text-foreground">{formatCurrency(lineTotals.taxTotal)}</span>
                    </span>
                    <span className="font-semibold">
                      Gross Amount <span className="ml-1 font-bold tabular-nums">{formatCurrency(lineTotals.grandTotal)}</span>
                    </span>
                  </span>
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
        <dl className="mt-3 space-y-1 text-sm sm:hidden" aria-label="Order totals">
          <div className="flex justify-between gap-4 text-xs text-muted-foreground">
            <dt>Subtotal (Excl. GST)</dt>
            <dd className="tabular-nums">{formatCurrency(lineTotals.subtotal)}</dd>
          </div>
          <div className="flex justify-between gap-4 text-xs text-muted-foreground">
            <dt>GST / Tax</dt>
            <dd className="tabular-nums">{formatCurrency(lineTotals.taxTotal)}</dd>
          </div>
          <div className="flex justify-between gap-4 font-semibold">
            <dt>Gross Amount</dt>
            <dd className="font-bold tabular-nums">{formatCurrency(lineTotals.grandTotal)}</dd>
          </div>
        </dl>
      </FormSection>

      <CustomFieldsSection form={customFieldForm} />

      {!createOnly && (
        <div className="sticky bottom-0 -mx-6 -mb-6 flex items-center justify-end gap-3 border-t border-border bg-background px-6 py-3">
          {poActionButtons}
        </div>
      )}
    </form>
  );

  const poColumns: TableColumn<PurchaseOrder>[] = [
    {
      key: 'poNumber',
      label: 'PO Number',
      locked: true,
      cellClassName: 'max-w-[200px] truncate font-medium font-mono text-[11px]',
      cell: (po) => (
        <>
          <button
            type="button"
            onClick={() => setDetailId(po.id)}
            className="max-w-full truncate py-1 text-left text-primary hover:underline"
          >
            {po.poNumber}
          </button>
        </>
      ),
    },
    {
      key: 'poDate',
      label: 'PO Date',
      headClassName: 'w-[112px]',
      cellClassName: 'whitespace-nowrap text-muted-foreground',
      cell: (po) => (
        <>
          <div className="flex flex-col leading-tight">
            <span>{formatRegionalDate(po.poDate)}</span>
            {(() => {
              const status = po.lifecycleStatus ?? po.status;
              const poDate = new Date(po.poDate);
              const today = new Date();
              const isOverdue = status === 'CONFIRMED' && poDate < today;
              if (!isOverdue) return null;
              const diffDays = Math.max(
                1,
                Math.ceil((today.getTime() - poDate.getTime()) / (1000 * 60 * 60 * 24)),
              );
              return <span className="text-xs text-amber-700 dark:text-amber-300">Overdue by {diffDays} day(s)</span>;
            })()}
          </div>
        </>
      ),
    },
    {
      key: 'supplier',
      label: 'Supplier',
      cellClassName: 'max-w-[160px] truncate',
      cell: (po) =>
        po.oneTimeSupplierName ? (
          <span title={[po.oneTimeSupplierName, po.oneTimeSupplierPhone].filter(Boolean).join(' · ')}>
            {po.oneTimeSupplierName}
            <span className="ml-1.5 text-xs text-muted-foreground">one-time</span>
          </span>
        ) : (
          <>{po.supplier}</>
        ),
    },
    {
      key: 'items',
      label: 'Items',
      headClassName: 'w-12 text-center',
      cellClassName: 'text-center tabular-nums',
      cell: (po) => (
        <>
          {po.items?.length ?? '—'}
        </>
      ),
    },
    {
      key: 'grossAmount',
      label: 'Gross Amount',
      headClassName: 'w-28 text-right',
      cellClassName: 'whitespace-nowrap text-right font-medium tabular-nums',
      cell: (po) => (
        <>
          {formatCurrency(purchaseOrderTotals(po, productMap).grossTotal)}
        </>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      headClassName: 'w-36',
      cell: (po) => (
        <>
          <StatusBadge status={po.lifecycleStatus ?? po.status} compact />
        </>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      locked: true,
      headClassName: 'w-10 text-right',
      cellClassName: 'text-right',
      cell: (po) => (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Actions for ${po.poNumber}`}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setDetailId(po.id)}>
                <Eye className="mr-2 h-4 w-4" /> View Details
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleDownloadPoPdf(po)}>
                <Download className="mr-2 h-4 w-4" /> Download PDF
              </DropdownMenuItem>
          
              {(po.lifecycleStatus ?? po.status) !== 'CANCELLED' && (
                <DropdownMenuItem
                  disabled={!canSendPoEmail || sendMut.isPending}
                  onClick={() => handleResendToSupplier(po)}
                >
                  <Send className="mr-2 h-4 w-4" /> Resend email
                </DropdownMenuItem>
              )}
          
              {po.status === 'DRAFT' && (
                <>
                  <DropdownMenuItem onClick={() => openEdit(po)} disabled={!canMutatePo}>
                    <Pencil className="mr-2 h-4 w-4" /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setConfirmState({ type: 'confirm', id: po.id, poNumber: po.poNumber })} disabled={!canMutatePo || !canApprovePo}>
                    <CheckCircle2 className="mr-2 h-4 w-4" /> Confirm
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    disabled={!canMutatePo}
                    onClick={() =>
                      setCancelDialog({
                        id: po.id,
                        poNumber: po.poNumber,
                      })
                    }
                  >
                    <XCircle className="mr-2 h-4 w-4" /> Cancel
                  </DropdownMenuItem>
                </>
              )}
          
              {po.status === 'CONFIRMED' && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => handleConvertToGR(po.id)}>
                    <ArrowRightFromLine className="mr-2 h-4 w-4" /> Convert to GR
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    disabled={!canMutatePo}
                    onClick={() =>
                      setCancelDialog({
                        id: po.id,
                        poNumber: po.poNumber,
                      })
                    }
                  >
                    <XCircle className="mr-2 h-4 w-4" /> Cancel
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ),
    },
  ];
  const columns = useTableColumns('purchase-orders', withCustomFieldColumns(poColumns, customFieldForm.fields));

  if (createOnly) {
    return (
      <AppLayout>
        <CreatePageLayout
          title="Create purchase order"
          description="Fill in details to create a new purchase order"
          backTo="/purchase-orders"
          actionBar={poActionButtons}
        >
          {purchaseOrderForm}
        </CreatePageLayout>
        <ConfirmDialog
          open={!!confirmState}
          onOpenChange={(open) => !open && setConfirmState(null)}
          title="Confirm Purchase Order"
          description={`Confirm ${confirmState?.poNumber ?? 'this order'}? This will lock the PO for receiving.`}
          confirmLabel="Confirm"
          onConfirm={() => confirmState && handleConfirm(confirmState.id)}
          loading={confirmMut.isPending}
        />
        <ConfirmDialog
          open={!!cancelDialog}
          onOpenChange={(open) => !open && setCancelDialog(null)}
          title="Cancel Purchase Order"
          description={`Are you sure you want to cancel ${cancelDialog?.poNumber ?? 'this order'}? This cannot be undone.`}
          confirmLabel="Cancel Order"
          variant="destructive"
          onConfirm={handleCancelPo}
          loading={cancelMut.isPending}
        />
        <ConfirmDialog
          open={formCancelConfirmOpen}
          onOpenChange={(open) => !open && setFormCancelConfirmOpen(false)}
          title="Discard changes?"
          description="All the data you have entered will be lost. Are you sure you want to cancel?"
          confirmLabel="Yes, discard"
          variant="destructive"
          onConfirm={() => {
            draft.clear();
            form.reset();
            setFormCancelConfirmOpen(false);
            setSheetOpen(false);
            if (location.pathname === '/purchase-orders/new') {
              navigate('/purchase-orders');
            }
          }}
        />
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div>
        <PageHeader
          title="Purchase orders"
          description="Manage purchase order documents"
        >
          <Button variant="outline" onClick={handleExportPoList} className="w-full sm:w-auto">
            <Download className="h-4 w-4" />
            Export CSV
          </Button>
          <Button onClick={() => navigate('/purchase-orders/new')} className="premium-button w-full border-0 text-primary-foreground sm:w-auto" disabled={!canMutatePo}>
            <Plus className="h-4 w-4" />
            Create PO
          </Button>
        </PageHeader>

          {/* Toolbar */}
          <Card className="surface-1 mb-3 p-3">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {([
            ['ALL', 'All'],
            ['DRAFT', 'Draft'],
            ['CONFIRMED', 'Confirmed'],
            ['PARTIALLY_RECEIVED', 'Partially Received'],
            ['FULLY_RECEIVED', 'Completed'],
            ['CANCELLED', 'Cancelled'],
          ] as const).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              variant={lifecycleFilter === value ? 'default' : 'outline'}
              aria-pressed={lifecycleFilter === value}
              size="sm"
              onClick={() => {
                setLifecycleFilter(value);
                setPage(1);
              }}
              className="h-7 px-2.5 text-xs"
            >
              {label}
              {lifecycleFilter === value && poTotal !== undefined ? ` (${poTotal})` : ''}
            </Button>
          ))}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchInput
            value={search}
            onChange={(v) => { setSearch(v); setPage(1); }}
            placeholder="Search PO number..."
            className="w-full sm:w-64"
          />
          <Input
            value={supplierSearch}
            onChange={(e) => {
              setSupplierSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by supplier..."
            aria-label="Search by supplier"
            className="w-full sm:w-56"
          />

          <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v === 'ALL' ? '' as typeof statusFilter : v as typeof statusFilter); setPage(1); }}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Status">
              <SelectValue placeholder="All Statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Statuses</SelectItem>
              <SelectItem value="DRAFT">Draft</SelectItem>
              <SelectItem value="CONFIRMED">Confirmed</SelectItem>
              <SelectItem value="CANCELLED">Cancelled</SelectItem>
            </SelectContent>
          </Select>

          {!plantLocked && (
            <Select
              value={shopId}
              onValueChange={(v) => {
                setSelectedShopId(v);
                try {
                  sessionStorage.setItem('po:activeShopId', v);
                } catch {
                  /* sessionStorage unavailable — ignore */
                }
              }}
            >
              <SelectTrigger className="w-full sm:w-52" aria-label="Plant">
                <SelectValue placeholder="Select Plant" />
              </SelectTrigger>
              <SelectContent>
                {shops.map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.shopName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <ColumnPicker columns={columns} tableLabel="purchase order" />
          <CustomFieldFilters fields={customFieldFilters.fields} values={customFieldFilters.values} onChange={customFieldFilters.change} />
        </div>
          </Card>

          {/* Table */}
          <Card className="surface-1">
        {poQuery.isLoading ? (
          <LoadingSkeleton rows={6} columns={7} />
        ) : poQuery.isError ? (
          <div className="flex flex-col items-center gap-3 p-8 text-center">
            <p className="text-sm text-destructive">Failed to load purchase orders. Please try again.</p>
            <Button variant="outline" size="sm" onClick={() => poQuery.refetch()}>
              Retry
            </Button>
          </div>
        ) : filteredPoList.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={poFiltersActive ? 'No purchase orders match your filters' : 'No purchase orders found'}
            description={
              poFiltersActive
                ? 'Try a different search, status or tab.'
                : 'Create your first purchase order to get started.'
            }
            action={
              poFiltersActive ? undefined : (
                <Button variant="outline" onClick={() => navigate('/purchase-orders/new')} disabled={!canMutatePo}>
                  <Plus className="h-4 w-4" /> New Order
                </Button>
              )
            }
          />
        ) : (
          <>
            <Table className="text-xs [&_th]:h-8 [&_th]:px-2 [&_th]:py-1 [&_th]:text-[11px] [&_td]:px-2 [&_td]:py-1.5">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {columns.visible.map((c) => (
                    <TableHead key={c.key} className={c.headClassName}>
                      {c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <AnimatedTableBody pageKey={page}>
                {filteredPoList.map((po) => (
                  <TableRow key={po.id} className="hover:bg-muted/80">
                    {columns.visible.map((c) => (
                      <TableCell key={c.key} className={c.cellClassName}>
                        {c.cell(po)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </AnimatedTableBody>
            </Table>
            <Separator />
            <DataTablePagination
              page={page}
              totalPages={Math.max(1, Math.ceil((poTotal ?? filteredPoList.length) / PAGE_SIZE))}
              total={poTotal ?? filteredPoList.length}
              limit={PAGE_SIZE}
              onPageChange={setPage}
              onLimitChange={() => {}}
              className="py-2"
            />
          </>
        )}
          </Card>
      </div>

      {/* ---- EDIT SHEET ---- */}
      <Sheet
        open={sheetOpen}
        onOpenChange={(open) => {
          setSheetOpen(open);
          if (!open) {
            setEditingPO(null);
          }
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto border-l sm:max-w-5xl">
          <SheetHeader>
            <SheetTitle>Edit Purchase Order</SheetTitle>
            <SheetDescription>
              {editingPO ? `Editing ${editingPO.poNumber}` : 'Update purchase order'}
            </SheetDescription>
          </SheetHeader>
          {purchaseOrderForm}
        </SheetContent>
      </Sheet>

      {/* ---- DETAIL DIALOG ---- */}
      <Dialog open={!!detailId} onOpenChange={(open) => !open && setDetailId(null)}>
        <DialogContent className="max-h-[85vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <DialogTitle className="flex items-center gap-3">
                  <ClipboardList className="h-5 w-5" />
                  {detailPO?.poNumber ?? 'Purchase Order'}
                </DialogTitle>
                <DialogDescription>Purchase order details and line items</DialogDescription>
              </div>
              {detailPO && (
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleExportPoDetail(detailPO)}
                  >
                    <Download className="mr-2 h-4 w-4" />
                    Export CSV
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300"
                    onClick={() => handleDownloadPoPdf(detailPO)}
                  >
                    <Download className="mr-2 h-4 w-4" />
                    Download PDF
                  </Button>
                  {(detailPO.lifecycleStatus ?? detailPO.status) !== 'CANCELLED' && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canSendPoEmail || sendMut.isPending}
                      onClick={() => handleResendToSupplier(detailPO)}
                    >
                      <Send className="mr-2 h-4 w-4" />
                      {sendMut.isPending ? 'Sending…' : 'Resend email'}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </DialogHeader>

          {detailQuery.isLoading ? (
            <LoadingSkeleton rows={4} columns={4} />
          ) : detailPO ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">PO Date</p>
                  <p className="font-medium">{formatRegionalDate(detailPO.poDate)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Supplier</p>
                  {detailPO.oneTimeSupplierName ? (
                    <div data-testid="po-detail-one-time">
                      <p className="font-medium">{detailPO.oneTimeSupplierName}</p>
                      <p className="text-xs text-muted-foreground">
                        One-time supplier
                        {detailPO.oneTimeSupplierPhone ? ` · ${detailPO.oneTimeSupplierPhone}` : ''}
                        {detailPO.oneTimeSupplierEmail ? ` · ${detailPO.oneTimeSupplierEmail}` : ''}
                      </p>
                    </div>
                  ) : (
                    <p className="font-medium">{detailPO.supplier}</p>
                  )}
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Status</p>
                  <StatusBadge status={detailPO.status} />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Gross Amount</p>
                  <p className="font-bold">{formatCurrency(detailTotals?.grossTotal ?? detailPO.totalValue)}</p>
                </div>
              </div>
              <P2PFlowTimeline title="P2P progress" steps={lifecycleSteps(detailPO as PurchaseOrder)} />
              {usable('supplier-bills') ? (
                <LinkedDocuments
                  title="Supplier bills"
                  documents={detailPoBills.map((b) => ({ id: b.id, number: b.billNumber, to: `/supplier-bills/${b.id}`, date: b.billDate, status: b.status, amount: b.totalValue }))}
                />
              ) : null}
              <DocumentEmailHistoryPanel
                summary={emailHistoryQuery.data?.summary}
                history={emailHistoryQuery.data?.history}
                isLoading={emailHistoryQuery.isLoading}
              />

              <CustomFieldValuesList fields={customFieldFilters.fields} values={detailPO.customFields} />

              {detailRemarks && !poFields.isHidden('remarks') && (
                <div>
                  <p className="text-xs text-muted-foreground">Remarks</p>
                  <p className="text-sm">{detailRemarks}</p>
                </div>
              )}

              <Separator />

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Stock</TableHead>
                    <TableHead className="text-right">Order Qty</TableHead>
                    <TableHead className="text-right">Rate</TableHead>
                    <TableHead className="text-right">Tax %</TableHead>
                    <TableHead className="text-right">Gross Line Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detailPO.items.map((item, i) => {
                    const taxPercent = effectivePoLineTaxPercent(
                      item.productId,
                      taxPercentForLine(detailTotals?.document.lineItemTaxes, item, i),
                      productMap,
                    );
                    const line = computePoLineAmounts({
                      ...orderedAmounts(item),
                      taxPercent,
                    }, detailTotals?.document.pricesIncludeTax === true);
                    return (
                      <TableRow key={item.id}>
                        <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                        <TableCell>
                          {(() => {
                            const shown = poLineDisplay(item);
                            return shown.service ? (
                              <>
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">Service</span>
                                <span className="ml-2 text-sm">{shown.description}</span>
                              </>
                            ) : (
                              <>
                                <span className="font-medium">{shown.code}</span>
                                <span className="ml-2 text-sm text-muted-foreground">{shown.description}</span>
                              </>
                            );
                          })()}
                        </TableCell>
                        <TableCell className="text-right">{item.currentStock}</TableCell>
                        <TableCell className="text-right font-medium">
                          {item.entryUom ? (
                            <>
                              {item.entryQuantity} {item.entryUom}
                              <span className="block text-[11px] font-normal text-muted-foreground">= {item.orderQty} {productMap.get(item.productId)?.uom ?? ''}</span>
                            </>
                          ) : (
                            item.orderQty
                          )}
                        </TableCell>
                        <TableCell className="text-right">{formatCurrency(item.entryUom ? Number(item.entryRate) : item.rate)}</TableCell>
                        <TableCell className="text-right">{taxPercent}%</TableCell>
                        <TableCell className="text-right font-medium">{formatCurrency(line.lineTotal)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={6} className="text-right text-xs text-muted-foreground">
                      Subtotal (Excl. GST)
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {formatCurrency(detailTotals?.subtotal ?? detailPO.totalValue)}
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell colSpan={6} className="text-right text-xs text-muted-foreground">
                      GST / Tax
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {formatCurrency(detailTotals?.taxTotal ?? 0)}
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell colSpan={6} className="text-right font-semibold">Gross Amount</TableCell>
                    <TableCell className="text-right font-bold">
                      {formatCurrency(detailTotals?.grossTotal ?? detailPO.totalValue)}
                    </TableCell>
                  </TableRow>
                </TableFooter>
              </Table>

              {Array.isArray((detailPO as PurchaseOrder).receiptProgress) &&
                (detailPO as PurchaseOrder).receiptProgress!.length > 0 && (
                  <>
                    <Separator />
                    <div>
                      <p className="mb-2 text-sm font-semibold">Receipt progress</p>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Product</TableHead>
                            <TableHead className="text-right">Ordered</TableHead>
                            <TableHead className="text-right">Received</TableHead>
                            <TableHead className="text-right">Remaining</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(() => {
                            const codeByProductId = new Map(
                              detailPO.items.map((item) => [
                                item.productId,
                                isPoServiceLine(item) ? 'Service lines' : item.product?.productCode,
                              ]),
                            );
                            return (detailPO as PurchaseOrder).receiptProgress!.map((row) => {
                              const productCode = codeByProductId.get(row.productId) === 'Service lines'
                                ? 'Service lines'
                                : row.productCode ?? codeByProductId.get(row.productId);
                              return (
                                <TableRow key={row.productId}>
                                  <TableCell className="font-mono text-xs">
                                    {productCode?.trim() || '—'}
                                  </TableCell>
                                  <TableCell className="text-right">{Number(row.orderedQty)}</TableCell>
                                  <TableCell className="text-right">{Number(row.receivedQty)}</TableCell>
                                  <TableCell className="text-right font-medium">{Number(row.remainingQty)}</TableCell>
                                </TableRow>
                              );
                            });
                          })()}
                        </TableBody>
                      </Table>
                    </div>
                  </>
                )}

              {(() => {
                const lifecycle = detailPO.lifecycleStatus ?? detailPO.status;
                const isCancelled =
                  lifecycle === 'CANCELLED' || detailPO.status === 'CANCELLED';
                const canConvert =
                  !isCancelled &&
                  (detailPO.status === 'CONFIRMED' ||
                    detailPO.status === 'DRAFT' ||
                    lifecycle === 'CONFIRMED');
                const canCancel =
                  !isCancelled &&
                  (detailPO.status === 'CONFIRMED' ||
                    detailPO.status === 'DRAFT' ||
                    lifecycle === 'CONFIRMED' ||
                    lifecycle === 'DRAFT');
                if (!canCancel && !canConvert) return null;
                return (
                  <>
                    <Separator />
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      {canCancel ? (
                        <Button
                          variant="outline"
                          className="text-destructive hover:text-destructive"
                          onClick={() =>
                            setCancelDialog({
                              id: detailPO.id,
                              poNumber: detailPO.poNumber,
                            })
                          }
                        >
                          <XCircle className="mr-2 h-4 w-4" />
                          Cancel PO
                        </Button>
                      ) : (
                        <span />
                      )}
                      {canConvert ? (
                        <Button
                          onClick={() => {
                            setDetailId(null);
                            handleConvertToGR(detailPO.id);
                          }}
                        >
                          <ArrowRightFromLine className="h-4 w-4" />
                          Convert to Goods Receipt
                        </Button>
                      ) : null}
                    </div>
                  </>
                );
              })()}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* ---- CONFIRM DIALOGS ---- */}
      <ConfirmDialog
        open={confirmState?.type === 'confirm'}
        onOpenChange={(open) => !open && setConfirmState(null)}
        title="Confirm Purchase Order"
        description={`Are you sure you want to confirm ${confirmState?.poNumber ?? 'this order'}? This will move it to confirmed status.`}
        confirmLabel="Confirm Order"
        onConfirm={() => confirmState && handleConfirm(confirmState.id)}
        loading={confirmMut.isPending}
      />

      <ConfirmDialog
        open={!!cancelDialog}
        onOpenChange={(open) => !open && setCancelDialog(null)}
        title="Cancel Purchase Order"
        description={`Are you sure you want to cancel ${cancelDialog?.poNumber ?? 'this order'}? This cannot be undone.`}
        confirmLabel="Cancel Order"
        variant="destructive"
        onConfirm={handleCancelPo}
        loading={cancelMut.isPending}
      />
      <ConfirmDialog
        open={formCancelConfirmOpen}
        onOpenChange={(open) => !open && setFormCancelConfirmOpen(false)}
        title="Discard changes?"
        description="All the data you have entered will be lost. Are you sure you want to cancel?"
        confirmLabel="Yes, discard"
        variant="destructive"
        onConfirm={() => {
          form.reset();
          setFormCancelConfirmOpen(false);
          setSheetOpen(false);
          if (location.pathname === '/purchase-orders/new') {
            navigate('/purchase-orders');
          }
        }}
      />
    </AppLayout>
  );
}
