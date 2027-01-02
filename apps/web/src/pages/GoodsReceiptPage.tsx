import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useForm, useFieldArray, Controller } from 'react-hook-form';
import type { FormEvent } from 'react';
import { formResolver } from '@/lib/form-resolver';
import { CustomFieldFilters } from '@/components/shared/custom-field-filters';
import { CustomFieldCells, CustomFieldHeads, CustomFieldsSection, CustomFieldValuesList } from '@/components/shared/custom-fields-section';
import { useCustomFieldFilters, useCustomFieldForm } from '@/hooks/use-custom-fields';
import { z } from 'zod';
import { toast } from 'sonner';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  Eye,
  Send,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  FileText,
  X,
  Loader2,
  Download,
} from '@/components/ui/icons';

import { cn } from '@/lib/cn';
import { useFormDraft } from '@/hooks/use-form-draft';
import { DraftNotice } from '@/components/shared/draft-notice';
import { LineUnitSelect } from '@/components/goods-receipts/LineUnitSelect';
import { inOrderedUnit, savedSizes } from '@/lib/po-receipt-units';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAuthStore } from '@/store/authStore';
import { useModuleUsable } from '@/hooks/use-module-config';
import { splitSerials } from '@/hooks/use-serial-numbers';
import {
  useGoodsReceipts,
  useGoodsReceipt,
  useCreateGoodsReceipt,
  useUpdateGoodsReceipt,
  usePostGoodsReceipt,
  useDeleteGoodsReceipt,
  type GoodsReceipt,
  type GoodsReceiptFilters,
  type GoodsReceiptStatus,
} from '@/hooks/use-goods-receipts';
import { useProducts, type Product } from '@/hooks/use-products';
import { ProductPicker } from '@/components/products/ProductPicker';
import { StatusBadge } from '@/components/shared/status-badge';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { CommentOnCreate } from '@/components/comments/CommentOnCreate';
import { useCommentOnCreate } from '@/hooks/use-comment-on-create';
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
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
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
import { formatRegionalDate, rateText } from '@/lib/format-money';
import { useIsGuestHouse } from '@/hooks/use-business-template';
import { getRegionalFormat } from '@/lib/regional-format';
import { AppLayout } from '@/components/AppLayout';
import { localDateString } from '@/lib/local-date';
import { useAllPurchaseOrders, usePurchaseOrder, type PurchaseOrder } from '@/hooks/use-purchase-orders';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { useShops } from '@/hooks/use-shops';
import { isShopOnlyUser } from '@/lib/shop-scope';
import { BarcodeInput, BarcodeNotFoundDialog, P2PFlowTimeline, PageHeader, type P2PStep } from '@/components/shared';
import { FormRows } from '@/components/shared/form-section';
import { lookupBarcode, type BarcodeProduct } from '@/hooks/use-barcodes';
import { useSuppliers } from '@/hooks/use-suppliers';
import { playScanError, playScanSuccess } from '@/lib/scan-feedback';
import { csvDate, csvMoney, exportModuleCsv } from '@/lib/module-csv';
import { displayDocumentNumber } from '@/lib/document-display';
import { supplierDisplayName } from '@/lib/casual-parties';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';

const PAGE_SIZE = 10;

const grItemSchema = z.object({
  productId: z.string().min(1, 'Select a product'),
  quantity: z.coerce.number().positive('Received quantity must be more than 0'),
  uom: z.string().min(1, 'UOM is required'),
  purchaseRate: z.coerce.number().min(0, 'Rate must be 0 or more'),
  batchNumber: z.string().optional(),
  serialNumber: z.string().optional(),
  /** B3.7a: a serialised product's serials, one per line (serials module). */
  serialNumbers: z.string().optional(),
  expiryDate: z.string().min(1, 'Expiry date is required'),
  storageLocationId: z.string().min(1, 'Storage location is required'),
});

const grFormSchema = z.object({
  supplierName: z.string().min(1, 'Supplier name is required'),
  grDate: z.string().min(1, 'Date is required'),
  purchaseOrderId: z.string().optional(),
  receiptType: z.enum(['FULL', 'PARTIAL']).default('FULL'),
  receiptSource: z.enum(['PURCHASE_ORDER', 'OUTSIDE']).default('PURCHASE_ORDER'),
  // '' is the "not selected" sentinel used by the shift dropdown before a choice.
  inwardShift: z.union([z.enum(['DAY_SHIFT', 'NIGHT_SHIFT']), z.literal('')]).optional(),
  supplierRef: z.string().optional(),
  remarks: z.string().optional(),
  items: z.array(grItemSchema).min(1, 'At least one item is required'),
});

/** Outside the Guest house template (which receives part quantities, 0.25 kg) a line is for at least 1. */
const wholeGrFormSchema = grFormSchema.extend({
  items: z.array(grItemSchema.extend({ quantity: z.coerce.number().min(1, 'Received quantity must be at least 1') })).min(1, 'At least one item is required'),
});

type GRFormValues = z.infer<typeof grFormSchema>;

const emptyItem = {
  productId: '',
  quantity: 1,
  uom: '',
  purchaseRate: 0,
  batchNumber: '',
  serialNumber: '',
  expiryDate: todayISO(),
  storageLocationId: '',
};

function todayISO() {
  return localDateString();
}

function formatGrValue(value: string | number | null | undefined) {
  const { locale, currency } = getRegionalFormat();
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value ?? 0));
}

function formatDateOnly(value: string | null | undefined) {
  if (!value) return '-';
  const datePart = String(value).split('T')[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return '-';
  // A calendar date: format it in UTC so no time zone shifts the day.
  return formatRegionalDate(`${datePart}T00:00:00Z`, { locale: getRegionalFormat().locale, timeZone: 'UTC', dateStyle: 'medium' });
}

function resolveGrLineProduct(
  item: { productId: string; product?: { description?: string; productCode?: string } | null },
  productMap: Map<string, Product>,
) {
  const fromLine = item.product;
  const fromCatalog = productMap.get(item.productId);
  return {
    description:
      fromLine?.description?.trim() ||
      fromCatalog?.description ||
      'Unknown product',
    productCode:
      fromLine?.productCode?.trim() ||
      fromCatalog?.productCode ||
      '—',
  };
}

function poSuggestedItems(po: PurchaseOrder) {
  if (po.receiptProgress?.length) {
    return po.receiptProgress
      .filter((line) => Number(line.remainingQty) > 0)
      .map((line) => ({
        productId: line.productId,
        ...inOrderedUnit(po, line.productId, Number(line.remainingQty)),
        batchNumber: '',
        serialNumber: '',
        expiryDate: todayISO(),
        storageLocationId: '',
      }));
  }

  return (po.items ?? []).map((line) => ({
    productId: line.productId,
    ...inOrderedUnit(po, line.productId, Number(line.orderQty) || 1),
    batchNumber: '',
    serialNumber: '',
    expiryDate: todayISO(),
    storageLocationId: '',
  }));
}

export function GoodsReceiptPage({ createOnly = false }: { createOnly?: boolean }) {
  const guestHouse = useIsGuestHouse();
  const user = useAuthStore((s) => s.user);
  const usable = useModuleUsable();
  // B3.7a: serialised products take one serial per unit.
  const serialsOn = usable('serials');
  const shopLocked = isShopOnlyUser(user);
  const shopId = user?.shopId ?? '';
  const { data: shops = [] } = useShops();
  const [receivingPlantId, setReceivingPlantId] = useState('');
  const [submitMode, setSubmitMode] = useState<'draft' | 'post' | null>(null);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const fromPoId = searchParams.get('fromPo') ?? '';
  const poQuery = usePurchaseOrder(fromPoId);
  // POs of the plant being received into: an owner's home plant is not always the PO's plant.
  const poListQuery = useAllPurchaseOrders({
    shopId: (shopLocked ? shopId : receivingPlantId || shopId) || undefined,
  });

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [sheetOpen, setSheetOpen] = useState(false);
  const comment = useCommentOnCreate('goods-receipts', createOnly || sheetOpen);
  const [editingGR, setEditingGR] = useState<GoodsReceipt | null>(null);
  const [viewingGR, setViewingGR] = useState<GoodsReceipt | null>(null);
  const linkedReceipt = useGoodsReceipt(createOnly ? '' : searchParams.get('record') ?? '');
  useEffect(() => { if (linkedReceipt.data) setViewingGR(linkedReceipt.data); }, [linkedReceipt.data]);
  useEffect(() => { if (linkedReceipt.isError) toast.error('This receipt is unavailable or you do not have access.'); }, [linkedReceipt.isError]);
  const [postTarget, setPostTarget] = useState<GoodsReceipt | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GoodsReceipt | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [unknownBarcodePolicy, setUnknownBarcodePolicy] = useState<'AUTO_CREATE' | 'ASK' | 'REJECT' | null>(null);

  const backToFirstPage = useCallback(() => setPage(1), []);
  const customFieldFilters = useCustomFieldFilters('goods-receipts', backToFirstPage);
  const filters: GoodsReceiptFilters = {
    customFieldFilter: customFieldFilters.param,
    page,
    limit: PAGE_SIZE,
    search: debouncedSearch || undefined,
    status: statusFilter !== 'all' ? (statusFilter as GoodsReceiptStatus) : undefined,
    shopId: shopId || undefined,
  };

  const { data, isLoading, isError } = useGoodsReceipts(filters);
  const createGR = useCreateGoodsReceipt();
  const updateGR = useUpdateGoodsReceipt();
  const postGR = usePostGoodsReceipt();
  const deleteGR = useDeleteGoodsReceipt();

  const { data: productsData } = useProducts({
    companyCatalog: true,
    isActive: true,
    limit: 500,
    page: 1,
  });

  const productList: Product[] = useMemo(() => productsData?.items ?? [], [productsData?.items]);
  const productMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of productList) map.set(p.id, p);
    return map;
  }, [productList]);

  // The supplier name field suggests from the suppliers on file (the till still takes any name).
  const supplierOptions = useSuppliers(undefined, undefined, { fetchAll: true }).data ?? [];

  const items: GoodsReceipt[] = data?.items ?? [];
  const meta = data?.meta ?? { total: 0, page: 1, limit: PAGE_SIZE, totalPages: 1 };

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current); }, []);
  const handleSearchChange = useCallback(
    (value: string) => {
      setSearch(value);
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        setDebouncedSearch(value);
        setPage(1);
      }, 400);
    },
    [],
  );

  const customFieldForm = useCustomFieldForm('goods-receipts');
  const form = useForm<GRFormValues>({
    resolver: formResolver(guestHouse ? grFormSchema : wholeGrFormSchema),
    defaultValues: {
      supplierName: '',
      grDate: todayISO(),
      purchaseOrderId: '',
      receiptType: 'FULL',
      receiptSource: 'PURCHASE_ORDER',
      inwardShift: '',
      supplierRef: '',
      remarks: '',
      items: [{ ...emptyItem }],
    },
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: 'items',
  });

  const availablePoList = useMemo(() => {
    const list = poListQuery.data ?? [];
    const linked = poQuery.data;
    return linked && !list.some((po) => po.id === linked.id) ? [linked, ...list] : list;
  }, [poListQuery.data, poQuery.data]);

  const eligiblePoList = useMemo(
    () =>
      availablePoList.filter((po) => {
        const lifecycle = po.lifecycleStatus ?? po.status;
        return lifecycle === 'CONFIRMED' || lifecycle === 'PARTIALLY_RECEIVED';
      }),
    [availablePoList],
  );
  const poNumberById = useMemo(
    () => new Map(availablePoList.map((po) => [po.id, po.poNumber])),
    [availablePoList],
  );
  const resolveGrPoNumber = useCallback(
    (purchaseOrderId?: string | null, receiptSource?: 'PURCHASE_ORDER' | 'OUTSIDE' | null) => {
      if (receiptSource === 'OUTSIDE') return 'Others';
      return displayDocumentNumber(
        purchaseOrderId ? poNumberById.get(purchaseOrderId) : undefined,
      );
    },
    [poNumberById],
  );
  const watchedPurchaseOrderId = form.watch('purchaseOrderId');
  const watchedReceiptSource = form.watch('receiptSource');
  const selectedPo = useMemo(
    () => eligiblePoList.find((po) => po.id === (watchedPurchaseOrderId || '')),
    [eligiblePoList, watchedPurchaseOrderId],
  );
  /** What a box of this product holds here: as the receipt that is changed has it, else as it was ordered. */
  const sizesOf = (productId: string) => {
    const order = watchedReceiptSource === 'OUTSIDE' || watchedPurchaseOrderId === 'OUTSIDE' ? undefined : selectedPo ?? availablePoList.find((po) => po.id === watchedPurchaseOrderId);
    return savedSizes(productId, editingGR?.items, order?.items);
  };
  const grShopId =
    receivingPlantId ||
    user?.shopId ||
    selectedPo?.shopId ||
    poQuery.data?.shopId ||
    '';
  const { data: storageLocations = [] } = useStorageLocations(grShopId || undefined);
  const defaultStorageLocationId = useMemo(
    () => storageLocations.find((loc) => loc.isActive)?.id ?? '',
    [storageLocations],
  );

  const watchedItems = form.watch('items') ?? [];
  const lineValues = watchedItems.map((item) => (item?.quantity || 0) * (item?.purchaseRate || 0));
  const totalValue = lineValues.reduce((sum, v) => sum + v, 0);

  // "Receive" on a purchase order opens /goods-receipts/new?fromPo=…: start from that PO, once.
  const prefilledPoRef = useRef<string | null>(null);
  // The PO whose lines are on the form: its lines are copied once, so a background refetch
  // of the PO list never wipes the storage areas, batches and quantities typed since.
  const appliedPoRef = useRef<string | null>(null);
  const userShopId = user?.shopId ?? '';
  useEffect(() => {
    const po = poQuery.data;
    if (!createOnly || !po || prefilledPoRef.current === po.id) return;
    prefilledPoRef.current = po.id;
    appliedPoRef.current = po.id;
    customFieldForm.reset();
    setReceivingPlantId(po.shopId ?? userShopId);
    form.reset({
      supplierName: po.supplier ?? '',
      grDate: todayISO(),
      receiptType: 'FULL',
      receiptSource: 'PURCHASE_ORDER',
      inwardShift: '',
      supplierRef: '',
      remarks: `Auto-created from PO ${po.poNumber}`,
      purchaseOrderId: po.id,
      items: poSuggestedItems(po).length ? poSuggestedItems(po) : [{ ...emptyItem }],
    });
  }, [createOnly, poQuery.data, customFieldForm, form, userShopId]);

  // Every line needs a storage area of the receiving plant: lines without one, or with one from
  // another plant (after the plant changed), get the plant's first active area.
  const plantLocationIds = useMemo(() => new Set(storageLocations.map((loc) => loc.id)), [storageLocations]);
  const linesNeedingStorage = watchedItems
    .map((item, index) => (!item?.storageLocationId || !plantLocationIds.has(item.storageLocationId) ? index : -1))
    .filter((index) => index >= 0)
    .join(',');
  useEffect(() => {
    if (!defaultStorageLocationId || !linesNeedingStorage) return;
    for (const index of linesNeedingStorage.split(',').map(Number)) {
      form.setValue(`items.${index}.storageLocationId`, defaultStorageLocationId);
    }
  }, [defaultStorageLocationId, linesNeedingStorage, form]);

  useEffect(() => {
    if (editingGR) return;
    if (!watchedPurchaseOrderId || appliedPoRef.current === watchedPurchaseOrderId) return;
    const selectedPo = eligiblePoList.find((po) => po.id === watchedPurchaseOrderId);
    if (!selectedPo) return;
    appliedPoRef.current = selectedPo.id;

    form.setValue('supplierName', selectedPo.supplier, { shouldDirty: true });
    if (selectedPo.shopId) {
      setReceivingPlantId(selectedPo.shopId);
    }
    const suggestedItems = poSuggestedItems(selectedPo);

    if (suggestedItems.length > 0) {
      form.setValue('items', suggestedItems, { shouldDirty: true });
    }
  }, [editingGR, eligiblePoList, form, watchedPurchaseOrderId]);

  // A new receipt keeps what has been typed as a draft on this device, so leaving for another
  // section and coming back brings it back. "Receive" from a PO (?fromPo=) starts from that PO
  // instead, so it neither restores nor saves a draft. Once saved, the server draft takes over.
  const watchedReceiptValues = form.watch();
  const draft = useFormDraft(
    createOnly && !fromPoId ? 'goods-receipt' : null,
    { form: watchedReceiptValues, receivingPlantId },
    (saved) => {
      // The PO on the restored form already has its lines: don't copy them over again.
      appliedPoRef.current = saved.form.purchaseOrderId || null;
      setReceivingPlantId(saved.receivingPlantId ?? '');
      // Keep the blank form as the baseline, so Back asks before throwing restored entries away.
      form.reset(saved.form, { keepDefaultValues: true });
    },
  );

  const linesNeedingCatalog = watchedItems
    .map((item, index) => (item?.productId && !item.uom ? `${index}:${item.productId}` : ''))
    .filter(Boolean)
    .join(',');
  useEffect(() => {
    const currentItems = form.getValues('items') ?? [];
    currentItems.forEach((item, index) => {
      if (!item.productId) return;
      const product = productMap.get(item.productId);
      if (!product) return;

      // Only lines that have just got a product (from a PO or a scan) and no unit yet;
      // a rate the user typed, even 0, is left alone.
      if (item.uom) return;
      form.setValue(`items.${index}.uom`, product.uom, { shouldDirty: true });
      if (!item.purchaseRate || item.purchaseRate <= 0) {
        form.setValue(`items.${index}.purchaseRate`, product.purchasePrice, { shouldDirty: true });
      }
    });
  }, [linesNeedingCatalog, form, productMap]);

  const poFlow: P2PStep[] | null = poQuery.data
    ? [
        { key: 'po', label: 'PO confirmed', state: 'done' },
        {
          key: 'partial',
          label: 'Partial GR',
          state: poQuery.data.lifecycleStatus === 'PARTIALLY_RECEIVED' ? 'active' : 'done',
        },
        {
          key: 'full',
          label: 'PO fully received',
          state: poQuery.data.lifecycleStatus === 'FULLY_RECEIVED' ? 'done' : 'todo',
        },
        { key: 'return', label: 'Goods return (if needed)', state: 'todo' },
      ]
    : null;

  const formatReceiptTypeLabel = (value?: string | null) => {
    if (!value) return 'Full Receipt';
    return value === 'PARTIAL' ? 'Partial Receipt' : 'Full Receipt';
  };

  const formatInwardShiftLabel = (value?: string | null) => {
    if (!value) return '—';
    return value === 'NIGHT_SHIFT' ? 'Night Shift' : 'Day Shift';
  };

  const handleExportReceiptList = () => {
    const ok = exportModuleCsv('goods-receipts.csv', items, [
      { header: 'GR Number', value: (row) => row.grNumber },
      { header: 'GR Date', value: (row) => csvDate(row.grDate) },
      { header: 'Supplier', value: (row) => supplierDisplayName(row.supplierName, row.purchaseOrder) },
      { header: 'PO Number', value: (row) => resolveGrPoNumber(row.purchaseOrderId, row.receiptSource) },
      { header: 'Receipt Type', value: (row) => formatReceiptTypeLabel(row.receiptType) },
      { header: 'Inward Shift', value: (row) => row.receiptSource === 'OUTSIDE' ? formatInwardShiftLabel(row.inwardShift) : '' },
      { header: 'Supplier Ref', value: (row) => row.supplierRef ?? '' },
      { header: 'Status', value: (row) => row.status },
      { header: 'Items', value: (row) => row.items.length },
      {
        header: 'Received Qty',
        value: (row) => row.items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0),
      },
      { header: 'Total Value', value: (row) => csvMoney(row.totalValue) },
      { header: 'Remarks', value: (row) => row.remarks ?? '' },
    ]);
    if (ok) toast.success('Goods receipts exported');
    else if (ok === false) toast.error('No goods receipts to export');
  };

  const handleExportReceiptDetail = (gr: GoodsReceipt) => {
    const ok = exportModuleCsv(`${gr.grNumber}.csv`, gr.items.map((item) => ({ gr, item })), [
      { header: 'GR Number', value: ({ gr: current }) => current.grNumber },
      { header: 'GR Date', value: ({ gr: current }) => csvDate(current.grDate) },
      { header: 'Supplier', value: ({ gr: current }) => supplierDisplayName(current.supplierName, current.purchaseOrder) },
      { header: 'PO Number', value: ({ gr: current }) => resolveGrPoNumber(current.purchaseOrderId, current.receiptSource) },
      { header: 'Supplier Ref', value: ({ gr: current }) => current.supplierRef ?? '' },
      { header: 'Status', value: ({ gr: current }) => current.status },
      { header: 'Product Code', value: ({ item }) => item.product?.productCode ?? '' },
      { header: 'Description', value: ({ item }) => item.product?.description ?? '' },
      { header: 'Quantity', value: ({ item }) => item.quantity },
      { header: 'UOM', value: ({ item }) => item.uom },
      { header: 'Purchase Rate', value: ({ item }) => guestHouse ? rateText(item.purchaseRate) : csvMoney(item.purchaseRate) },
      { header: 'Line Value', value: ({ item }) => csvMoney(item.lineValue) },
      { header: 'Batch Number', value: ({ item }) => item.batchNumber ?? '' },
      { header: 'Serial Number', value: ({ item }) => item.serialNumber ?? '' },
      { header: 'Remarks', value: ({ gr: current }) => current.remarks ?? '' },
    ]);
    if (ok) toast.success('Goods receipt exported');
    else if (ok === false) toast.error('No GR lines to export');
  };

  const openEdit = (gr: GoodsReceipt) => {
    setEditingGR(gr);
    customFieldForm.reset(gr);
    setReceivingPlantId(gr.shopId ?? '');
    const existingItems = (gr.items ?? []).map((item) => ({
      productId: item.productId,
      // B3.1b: as entered (2 BOX at 600), not as stocked (24 PCS at 50).
      quantity: item.entryUom ? Number(item.entryQuantity) : item.quantity,
      uom: item.entryUom ?? item.uom,
      purchaseRate: item.entryUom ? Number(item.entryRate) : item.purchaseRate,
      batchNumber: item.batchNumber ?? '',
      serialNumber: item.serialNumber ?? '',
      serialNumbers: (item.serialNumbers ?? []).join('\n'),
      expiryDate: item.expiryDate?.split('T')[0] ?? todayISO(),
      storageLocationId: item.storageLocationId ?? defaultStorageLocationId,
    }));
    const linkedPo = availablePoList.find((po) => po.id === gr.purchaseOrderId);
    const fallbackItems = linkedPo ? poSuggestedItems(linkedPo) : [{ ...emptyItem }];
    form.reset({
      supplierName: gr.supplierName,
      grDate: gr.grDate.split('T')[0],
      purchaseOrderId: gr.purchaseOrderId ?? '',
      receiptType: gr.receiptType ?? 'FULL',
      receiptSource: gr.receiptSource ?? 'PURCHASE_ORDER',
      inwardShift: gr.inwardShift ?? '',
      supplierRef: gr.supplierRef || '',
      remarks: gr.remarks || '',
      items: existingItems.length > 0 ? existingItems : fallbackItems,
    });
    setSheetOpen(true);
  };

  const onProductSelect = (index: number, productId: string) => {
    const product = productMap.get(productId);
    if (product) {
      form.setValue(`items.${index}.productId`, productId);
      form.setValue(`items.${index}.uom`, product.uom);
      form.setValue(`items.${index}.purchaseRate`, product.purchasePrice);
    }
    // One line filled opens the next one below it (a trailing blank line is reused).
    const current = form.getValues('items') ?? [];
    const last = current[current.length - 1];
    if (last && !String(last.productId ?? '').trim()) return;
    append({ ...emptyItem, storageLocationId: defaultStorageLocationId });
  };

  /**
   * Add a scanned product to the line items: bump quantity if the product is
   * already on a row, fill the first blank row, or append a new one. Returns
   * focus to the scan box implicitly since the input clears itself.
   */
  const addScannedProduct = (scanned: { id: string; uom?: string; purchasePrice?: number | string }, scannedUnit?: { code: string; factor: number } | null) => {
    const current = form.getValues('items') ?? [];
    // A box of another size than the one that was ordered goes in as the pieces it holds.
    const size = scannedUnit ? sizesOf(scanned.id).find(({ code }) => code === scannedUnit.code)?.factor : undefined;
    const isOtherSize = Boolean(scannedUnit) && size !== undefined && size !== scannedUnit!.factor;
    const stockUnit = (productMap.get(scanned.id)?.uom ?? scanned.uom ?? '').trim().toUpperCase();
    const unit = isOtherSize ? { code: stockUnit, factor: 1 } : scannedUnit;
    const added = isOtherSize ? scannedUnit!.factor : 1;
    // B3.1d: a box's barcode adds a box (to a line in boxes), a piece's adds a piece.
    const sameUnit = (uom: string | undefined) => (unit ? (uom ?? '').trim().toUpperCase() === unit.code : true);
    const existingIndex = current.findIndex((item) => item.productId === scanned.id && sameUnit(item.uom));
    if (existingIndex >= 0) {
      form.setValue(
        `items.${existingIndex}.quantity`,
        Number(current[existingIndex].quantity || 0) + added,
        { shouldDirty: true },
      );
      return;
    }
    const catalog = productMap.get(scanned.id);
    const uom = unit?.code ?? catalog?.uom ?? scanned.uom ?? '';
    const parts = guestHouse ? 10_000 : 100;
    const purchaseRate = Math.round((Number(catalog?.purchasePrice ?? scanned.purchasePrice ?? 0) || 0) * (unit?.factor ?? 1) * parts) / parts;
    const blankIndex = current.findIndex((item) => !item.productId);
    if (blankIndex >= 0) {
      form.setValue(`items.${blankIndex}.productId`, scanned.id, { shouldDirty: true });
      form.setValue(`items.${blankIndex}.uom`, uom, { shouldDirty: true });
      form.setValue(`items.${blankIndex}.purchaseRate`, purchaseRate, { shouldDirty: true });
      if (added !== 1) form.setValue(`items.${blankIndex}.quantity`, added, { shouldDirty: true });
      return;
    }
    append({
      ...emptyItem,
      productId: scanned.id,
      quantity: added,
      uom,
      purchaseRate,
      storageLocationId: defaultStorageLocationId,
    });
  };

  const handleBarcodeScan = async (code: string) => {
    try {
      const result = await lookupBarcode(code, 'GOODS_RECEIPT', grShopId || undefined);
      if (result.duplicate) return; // server flagged a double-fired scan
      if (result.found) {
        playScanSuccess();
        addScannedProduct(result.product as BarcodeProduct, result.unit);
        toast.success(`${result.product.productCode} — ${result.product.description}`);
      } else {
        playScanError();
        setUnknownBarcode(result.barcode);
        setUnknownBarcodePolicy(result.policy || 'ASK');
      }
    } catch (err) {
      playScanError();
      toast.error(getApiErrorMessage(err, 'Scan failed'));
    }
  };

  // Idempotency: a retried create reuses its key while the payload is unchanged, and each
  // receipt keeps one post key until it posts, so a double click or a timeout retry can
  // never create or post twice. submittingRef blocks a second submit before React re-renders.
  const createKeyRef = useRef<RequestKey | null>(null);
  const postKeysRef = useRef(new Map<string, string>());
  const submittingRef = useRef(false);
  const postReceipt = async (id: string) => {
    const idempotencyKey = postKeysRef.current.get(id) ?? requestKeyFor(null, id).key;
    postKeysRef.current.set(id, idempotencyKey);
    const posted = await postGR.mutateAsync({ id, idempotencyKey });
    postKeysRef.current.delete(id);
    return posted;
  };

  /** Skip at validation time, not with an error: a line opened on its own is dropped when nothing was picked on it. */
  function dropBlankItems() {
    const current = form.getValues('items') ?? [];
    const kept = current.filter((item) => String(item.productId ?? '').trim());
    if (kept.length !== current.length && kept.length > 0) {
      form.setValue('items', kept, { shouldDirty: true, shouldValidate: true });
    }
  }
  const submitDraft = (event?: FormEvent) => { dropBlankItems(); form.handleSubmit((values) => onSubmit(values, false))(event); };
  const submitPost = (event?: FormEvent) => { dropBlankItems(); form.handleSubmit((values) => onSubmit(values, true))(event); };

  const onSubmit = async (values: GRFormValues, postAfter = false) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    try {
      const resolvedShopId =
        receivingPlantId || user?.shopId || selectedPo?.shopId || poQuery.data?.shopId || '';
      if (!resolvedShopId) {
        toast.error('Select the receiving plant');
        return;
      }

      if (!customFieldForm.validate()) return;
      setSubmitMode(postAfter ? 'post' : 'draft');

      // A trailing line opened on its own is dropped when nothing was picked on it.
      const payloadItems = values.items
        .filter((item) => item.productId?.trim())
        .map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        uom: item.uom,
        purchaseRate: item.purchaseRate,
        batchNumber: item.batchNumber?.trim() || undefined,
        serialNumber: item.serialNumber?.trim() || undefined,
        ...(serialsOn && productMap.get(item.productId)?.isSerialised ? { serialNumbers: splitSerials(item.serialNumbers) } : {}),
        expiryDate: item.expiryDate,
        storageLocationId: item.storageLocationId,
      }));

      let receiptId = editingGR?.id;
      if (editingGR) {
        await updateGR.mutateAsync({
          id: editingGR.id,
          shopId: resolvedShopId,
          grDate: values.grDate,
          purchaseOrderId:
            values.receiptSource === 'OUTSIDE' || values.purchaseOrderId === 'OUTSIDE'
              ? undefined
              : values.purchaseOrderId || undefined,
          receiptType: values.receiptType,
          receiptSource: values.receiptSource,
          inwardShift: values.receiptSource === 'OUTSIDE' ? values.inwardShift || undefined : undefined,
          supplierName: values.supplierName,
          supplierRef: values.supplierRef,
          remarks: values.remarks,
          items: payloadItems,
          ...customFieldForm.payload(),
        });
      } else {
        const createPayload = {
          shopId: resolvedShopId,
          grDate: values.grDate,
          purchaseOrderId:
            values.receiptSource === 'OUTSIDE' || values.purchaseOrderId === 'OUTSIDE'
              ? undefined
              : values.purchaseOrderId || undefined,
          receiptType: values.receiptType,
          receiptSource: values.receiptSource,
          inwardShift: values.receiptSource === 'OUTSIDE' ? values.inwardShift || undefined : undefined,
          supplierName: values.supplierName,
          supplierRef: values.supplierRef,
          remarks: values.remarks,
          items: payloadItems,
          ...customFieldForm.payload(),
        };
        createKeyRef.current = requestKeyFor(createKeyRef.current, createPayload);
        const created = await createGR.mutateAsync({ ...createPayload, idempotencyKey: createKeyRef.current.key });
        createKeyRef.current = null;
        receiptId = created.id;
        // From here on this form edits the saved draft: if posting fails, a
        // retry posts this draft instead of creating a duplicate receipt.
        setEditingGR(created);
        draft.clear();
        await comment.send(created.id);
      }

      if (postAfter && receiptId) {
        try {
          await postReceipt(receiptId);
        } catch (postErr: unknown) {
          toast.error(
            getApiErrorMessage(postErr, 'Posting failed') +
              ' — the receipt was saved as a draft; fix the issue and post it again.',
          );
          return;
        }
        toast.success('Goods receipt posted — warehouse stock updated');
      } else if (editingGR) {
        toast.success('Goods receipt updated (still draft — post to update stock)');
      } else {
        toast.success('Saved as draft. Post the receipt to update warehouse stock.');
      }

      if (createOnly) {
        navigate('/goods-receipts');
      } else {
        setSheetOpen(false);
        setEditingGR(null);
      }
    } catch (err: unknown) {
      if (customFieldForm.showApiErrors(err)) return;
      toast.error(getApiErrorMessage(err, 'Failed to save goods receipt'));
    } finally {
      submittingRef.current = false;
      setSubmitMode(null);
    }
  };

  const handlePost = async () => {
    if (!postTarget) return;
    try {
      await postReceipt(postTarget.id);
      toast.success(`${postTarget.grNumber} posted successfully and warehouse stock was updated`);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to post goods receipt'));
    }
    setPostTarget(null);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteGR.mutateAsync(deleteTarget.id);
      toast.success(`${deleteTarget.grNumber} deleted`);
    } catch {
      toast.error('Failed to delete goods receipt');
    }
    setDeleteTarget(null);
  };

  const isMutating =
    submitMode !== null || createGR.isPending || updateGR.isPending || postGR.isPending;

  const closeEditor = () => {
    // The list and the new receipt are one page to React, so the key would outlive this receipt: an equal
    // one entered later is a second delivery, and must not replay the first.
    createKeyRef.current = null;
    draft.clear();
    form.reset();
    if (createOnly) {
      navigate('/goods-receipts');
    } else {
      setSheetOpen(false);
      setEditingGR(null);
    }
  };

  // Read during render so react-hook-form tracks it (formState is a subscription proxy).
  const editorDirty = form.formState.isDirty || (!editingGR && comment.written);

  /** Cancel, the close button and Escape all come here: unsaved changes are confirmed first. */
  const requestCloseEditor = () => {
    if (isMutating) return;
    if (editorDirty) setCancelConfirmOpen(true);
    else closeEditor();
  };

  /** The receipt form: inline on the new-receipt page (inPage), or inside the draft edit sheet. */
  const renderReceiptForm = (inPage: boolean) => (
          <form
            onSubmit={submitDraft}
            className={inPage ? 'm-flat rounded-[10px] border border-border bg-card' : 'flex min-h-0 flex-1 flex-col'}
            data-testid={inPage ? 'goods-receipt-editor' : undefined}
            noValidate
            {...(inPage ? draft.bind : {})}
          >
            <div className={inPage ? 'px-4 py-5 max-md:p-0 sm:px-6' : 'min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8'} data-testid="goods-receipt-editor-body">
            <div className="mx-auto w-full max-w-7xl space-y-6">
            {inPage && <DraftNotice draft={draft} onDiscard={() => { createKeyRef.current = null; draft.discard(); }} />}
            <p className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-950 dark:text-amber-300">
              Draft receipts do not update warehouse stock. Use <strong>Save &amp; Post</strong> to
              increase on-hand quantity at the receiving plant.
            </p>
            {/* Header fields */}
            <FormRows>
              <div className="fr-lg">
                <Label htmlFor="purchaseOrderId">Purchase Order</Label>
                <Controller
                  control={form.control}
                  name="purchaseOrderId"
                  render={({ field }) => (
                    <Select
                      value={field.value || ''}
                      onValueChange={(value) => {
                        field.onChange(value);
                        if (value === 'OUTSIDE') {
                          form.setValue('receiptSource', 'OUTSIDE');
                        } else {
                          form.setValue('receiptSource', 'PURCHASE_ORDER');
                        }
                      }}
                    >
                      <SelectTrigger id="purchaseOrderId">
                        <SelectValue placeholder="Select PO (Confirmed / Partially Received)" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="OUTSIDE">Others</SelectItem>
                        {eligiblePoList.map((po) => (
                          <SelectItem key={po.id} value={po.id}>
                            {po.poNumber} - {supplierDisplayName(po.supplier, po)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="fr-lg">
                <Label htmlFor="supplierName">Supplier Name *</Label>
                <Input
                  id="supplierName"
                  list="gr-supplier-options"
                  {...form.register('supplierName')}
                  placeholder="Supplier name"
                  // A one-time supplier's receipt stays on the One Time Supplier record (its bill finds it by name).
                  readOnly={Boolean(selectedPo?.oneTimeSupplierName)}
                />
                {/* A dropdown of the suppliers on file; typing a new name still works (a receipt without an order takes any name). */}
                <datalist id="gr-supplier-options">
                  {(supplierOptions ?? []).map((supplier) => (
                    <option key={supplier.id} value={supplier.supplierName}>
                      {supplier.supplierCode ? `${supplier.supplierCode} — ${supplier.supplierName}` : supplier.supplierName}
                    </option>
                  ))}
                </datalist>
                {selectedPo?.oneTimeSupplierName ? (
                  <p className="text-xs text-muted-foreground" data-testid="gr-one-time-supplier">
                    One-time supplier: {[selectedPo.oneTimeSupplierName, selectedPo.oneTimeSupplierPhone, selectedPo.oneTimeSupplierEmail].filter(Boolean).join(' · ')}
                  </p>
                ) : null}
                {form.formState.errors.supplierName && (
                  <p className="text-xs text-destructive">
                    {form.formState.errors.supplierName.message}
                  </p>
                )}
              </div>
              {!shopLocked && (
                <div className="fr-md">
                  <Label htmlFor="receivingPlant">Receiving plant *</Label>
                  <Select
                    value={grShopId}
                    onValueChange={setReceivingPlantId}
                  >
                    <SelectTrigger id="receivingPlant">
                      <SelectValue placeholder="Select plant" />
                    </SelectTrigger>
                    <SelectContent>
                      {shops.map((shop) => (
                        <SelectItem key={shop.id} value={shop.id}>
                          {shop.shopNumber} — {shop.shopName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="fr-md">
                <Label htmlFor="supplierRef">Supplier reference</Label>
                <Input
                  id="supplierRef"
                  {...form.register('supplierRef')}
                  placeholder="Invoice/PO reference"
                />
              </div>
              <div className="fr-pair">
                <div className="fr-sm">
                  <Label htmlFor="grDate">GR Date *</Label>
                  <Input
                    id="grDate"
                    type="date"
                    {...form.register('grDate')}
                  />
                  {form.formState.errors.grDate && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.grDate.message}
                    </p>
                  )}
                </div>
                <div className="fr-sm">
                  <Label htmlFor="receiptType">Receipt Type *</Label>
                  <Controller
                    control={form.control}
                    name="receiptType"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="receiptType">
                          <SelectValue placeholder="Select receipt type" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="FULL">Full Receipt</SelectItem>
                          <SelectItem value="PARTIAL">Partial Receipt</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>
                {watchedReceiptSource === 'OUTSIDE' ? (
                  <div className="fr-sm">
                    <Label htmlFor="inwardShift">Inward Shift</Label>
                    <Controller
                      control={form.control}
                      name="inwardShift"
                      render={({ field }) => (
                        <Select value={field.value || ''} onValueChange={field.onChange}>
                          <SelectTrigger id="inwardShift">
                            <SelectValue placeholder="Select inward shift" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="DAY_SHIFT">Day Shift</SelectItem>
                            <SelectItem value="NIGHT_SHIFT">Night Shift</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>
                ) : null}
              </div>
              <div className="fr-xl">
                <Label htmlFor="remarks">Note on printed document</Label>
                <Textarea
                  id="remarks"
                  {...form.register('remarks')}
                  placeholder="Optional notes"
                  rows={2}
                />
              </div>
            </FormRows>

            <CustomFieldsSection form={customFieldForm} />

            {/* Items table */}
            <div className="space-y-3">
              <div className="flex flex-col gap-3 max-md:flex-row max-md:flex-wrap max-md:items-center max-md:justify-between sm:flex-row sm:items-center sm:justify-between">
                <p className="text-base font-medium leading-none">Line Items *</p>
                <BarcodeInput
                  onScan={handleBarcodeScan}
                  allowRepeatScans
                  autoFocus={false}
                  className="w-full max-md:order-2 max-md:w-full sm:w-72"
                  placeholder="Scan barcode to add item…"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => append({ ...emptyItem })}
                  className="w-full max-md:order-1 max-md:w-auto sm:w-auto"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Row
                </Button>
              </div>

              {form.formState.errors.items?.message && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.items.message}
                </p>
              )}

              <div className="m-flat overflow-x-auto rounded-lg border">
                <Table className="min-w-[1080px]">
                  <TableHeader>
                    <TableRow className="bg-muted/50 hover:bg-muted/50">
                      <TableHead className="font-semibold w-[240px]">Product</TableHead>
                      <TableHead className="font-semibold text-right w-[110px]">Received quantity</TableHead>
                      <TableHead className="font-semibold w-[80px]">UOM</TableHead>
                      <TableHead className="font-semibold w-[140px]">Expiry date</TableHead>
                      <TableHead className="font-semibold w-[160px]">Storage location</TableHead>
                      <TableHead className="font-semibold w-[130px]">Batch number</TableHead>
                      <TableHead className="font-semibold w-[130px]">Serial number</TableHead>
                      <TableHead className="font-semibold text-right w-[120px]">Purchase rate</TableHead>
                      <TableHead className="font-semibold text-right w-[110px]">Total value</TableHead>
                      <TableHead className="w-[40px]" data-mobile-cell="corner">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {fields.map((field, index) => (
                      <TableRow key={field.id}>
                        <TableCell className="p-1.5">
                          <Controller
                            control={form.control}
                            name={`items.${index}.productId`}
                            render={({ field: f }) => (
                              <ProductPicker
                                products={productList}
                                value={f.value}
                                price="purchase"
                                ariaLabel={`Product, line ${index + 1}`}
                                className={cn(
                                  'h-8 min-w-[180px] text-xs',
                                  form.formState.errors.items?.[index]?.productId && 'border-destructive',
                                )}
                                onSelect={(p) => onProductSelect(index, p.id)}
                              />
                            )}
                          />
                        </TableCell>
                        <TableCell className="p-1.5">
                          <Input
                            type="number"
                            min={guestHouse ? '0' : '1'}
                            step={guestHouse ? 'any' : undefined}
                            inputMode="decimal"
                            aria-label={`Received quantity, line ${index + 1}`}
                            className={cn(
                              'h-8 min-w-20 text-xs text-right tabular-nums',
                              form.formState.errors.items?.[index]?.quantity &&
                                'border-destructive',
                            )}
                            {...form.register(`items.${index}.quantity`)}
                          />
                        </TableCell>
                        <TableCell className="p-1.5">
                          <LineUnitSelect
                            productId={watchedItems[index]?.productId ?? ''}
                            uom={watchedItems[index]?.uom ?? ''}
                            quantity={Number(watchedItems[index]?.quantity ?? 0)}
                            rate={Number(watchedItems[index]?.purchaseRate ?? 0)}
                            fourDecimals={guestHouse}
                            sizes={sizesOf(watchedItems[index]?.productId ?? '')}
                            label={`Unit, line ${index + 1}`}
                            onChange={(uom, rate) => {
                              form.setValue(`items.${index}.uom`, uom, { shouldDirty: true });
                              form.setValue(`items.${index}.purchaseRate`, rate, { shouldDirty: true });
                            }}
                          />
                        </TableCell>
                        <TableCell className="p-1.5">
                          <Input
                            type="date"
                            aria-label={`Expiry date, line ${index + 1}`}
                            className={cn(
                              'h-8 min-w-[130px] text-xs',
                              form.formState.errors.items?.[index]?.expiryDate && 'border-destructive',
                            )}
                            {...form.register(`items.${index}.expiryDate`)}
                          />
                        </TableCell>
                        <TableCell className="p-1.5">
                          <Controller
                            control={form.control}
                            name={`items.${index}.storageLocationId`}
                            render={({ field: f }) => (
                              <Select value={f.value} onValueChange={f.onChange}>
                                <SelectTrigger
                                  aria-label={`Storage location, line ${index + 1}`}
                                  className={cn(
                                    'h-8 min-w-[130px] text-xs',
                                    form.formState.errors.items?.[index]?.storageLocationId &&
                                      'border-destructive',
                                  )}
                                >
                                  <SelectValue placeholder="Location" />
                                </SelectTrigger>
                                <SelectContent>
                                  {storageLocations
                                    .filter((loc) => loc.isActive)
                                    .map((loc) => (
                                      <SelectItem key={loc.id} value={loc.id}>
                                        {loc.name || loc.code}
                                      </SelectItem>
                                    ))}
                                </SelectContent>
                              </Select>
                            )}
                          />
                        </TableCell>
                        <TableCell className="p-1.5">
                          <Input
                            aria-label={`Batch number, line ${index + 1}`}
                            className="h-8 min-w-24 text-xs"
                            placeholder="Batch no."
                            {...form.register(`items.${index}.batchNumber`)}
                          />
                        </TableCell>
                        <TableCell className="p-1.5">
                          {serialsOn && productMap.get(form.watch(`items.${index}.productId`))?.isSerialised ? (
                            <div className="space-y-0.5">
                              <Textarea
                                aria-label={`Serial numbers, line ${index + 1}`}
                                className="min-h-16 min-w-32 text-xs"
                                placeholder="One per unit, a line each"
                                {...form.register(`items.${index}.serialNumbers`)}
                              />
                              <p className="text-[11px] text-muted-foreground" data-testid={`serial-count-${index}`}>
                                {splitSerials(form.watch(`items.${index}.serialNumbers`)).length} of {Number(form.watch(`items.${index}.quantity`)) || 0}
                              </p>
                            </div>
                          ) : (
                            <Input
                              aria-label={`Serial number, line ${index + 1}`}
                              className="h-8 min-w-24 text-xs"
                              placeholder="Serial no."
                              {...form.register(`items.${index}.serialNumber`)}
                            />
                          )}
                        </TableCell>
                        <TableCell className="p-1.5">
                          <Input
                            type="number"
                            min="0"
                            step={guestHouse ? 'any' : '0.01'}
                            aria-label={`Purchase rate, line ${index + 1}`}
                            className={cn(
                              'h-8 text-xs text-right',
                              form.formState.errors.items?.[index]?.purchaseRate && 'border-destructive',
                            )}
                            {...form.register(`items.${index}.purchaseRate`)}
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap p-1.5 text-right tabular-nums text-sm font-medium">
                          {lineValues[index]?.toFixed(2) ?? '0.00'}
                        </TableCell>
                        <TableCell className="p-1.5">
                          {fields.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                              aria-label={`Remove line ${index + 1}`}
                              onClick={() => remove(index)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

            </div>

            {!editingGR && <CommentOnCreate comment={comment} />}

            </div>
            </div>

            {/* Actions stay visible at the bottom while the receipt scrolls. */}
            <div className={inPage ? 'm-sticky-actions sticky bottom-0 z-10 rounded-b-[10px] max-md:rounded-none border-t border-border bg-card/95 px-4 py-3 backdrop-blur sm:px-6' : 'border-t border-border bg-card px-4 py-3 sm:px-8'}>
              <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 max-md:flex-row max-md:flex-wrap max-md:gap-2 max-md:[&>button]:flex-1 max-md:[&>button]:px-2 sm:flex-row sm:items-center">
                <p className="text-sm text-muted-foreground max-md:w-full sm:mr-auto">
                  Total value <span className="ml-1 font-semibold tabular-nums text-foreground">{totalValue.toFixed(2)}</span>
                </p>
                <Button type="button" variant="outline" onClick={requestCloseEditor} disabled={isMutating}>
                  Cancel
                </Button>
                <Button type="submit" variant="outline" disabled={isMutating}>
                  {submitMode === 'draft' && <Loader2 className="h-4 w-4 animate-spin" />}
                  {editingGR ? 'Update Draft' : 'Save as Draft'}
                </Button>
                <Button
                  type="button"
                  disabled={isMutating}
                  onClick={() => submitPost()}
                >
                  {submitMode === 'post' && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save &amp; Post
                </Button>
              </div>
            </div>
          </form>
  );

  return (
    <AppLayout active="Goods Receipts">
      <div className="space-y-5">
        {/* Page Header */}
        <PageHeader
          className={cn('mb-0', createOnly && 'm-head-inline')}
          title={createOnly ? 'New goods receipt' : 'Goods receipts'}
          description={createOnly ? 'Record the items that arrived. Save as a draft, or save and post to add them to stock.' : 'Record incoming stock from suppliers'}
        >
          {createOnly ? (
            <Button variant="outline" onClick={requestCloseEditor} disabled={isMutating} className="w-full max-md:w-auto sm:w-auto">
              Back
            </Button>
          ) : (
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <Button variant="outline" onClick={handleExportReceiptList} className="w-full max-md:w-auto max-md:flex-1 sm:w-auto">
                <Download className="h-4 w-4" />
                Export CSV
              </Button>
              <Button onClick={() => navigate('/goods-receipts/new')} className="premium-button w-full border-0 text-primary-foreground max-md:w-auto max-md:flex-1 sm:w-auto" data-testid="gr-top-new-receipt">
                <Plus className="h-4 w-4" />
                New Receipt
              </Button>
            </div>
          )}
        </PageHeader>

        {createOnly && renderReceiptForm(true)}

        {!createOnly && (
          <>
        {/* Toolbar */}
        <div className="flex flex-col gap-3 max-md:flex-row max-md:flex-wrap max-md:gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative w-full min-w-0 flex-1 sm:min-w-[220px] sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              aria-label="Search goods receipts"
              placeholder="Search by GR number or supplier..."
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              className="pl-9"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('');
                  setDebouncedSearch('');
                  setPage(1);
                }}
                className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            )}
          </div>
          <CustomFieldFilters fields={customFieldFilters.fields} values={customFieldFilters.values} onChange={customFieldFilters.change} />
          <Select
            value={statusFilter}
            onValueChange={(v) => {
              setStatusFilter(v);
              setPage(1);
            }}
          >
            <SelectTrigger aria-label="Filter by status" className="w-full max-md:w-[118px] sm:w-44">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="DRAFT">Draft</SelectItem>
              <SelectItem value="POSTED">Posted</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Table Card */}
        <div className="m-flat surface-1 rounded-xl shadow-xs">
          {isLoading ? (
            <div className="p-6 space-y-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex items-center gap-4">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-4 flex-1" />
                  <Skeleton className="h-4 w-12" />
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-4 w-16" />
                </div>
              ))}
            </div>
          ) : isError ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <AlertTriangle className="h-10 w-10 text-destructive mb-3" />
              <p className="text-sm font-medium text-destructive">
                Failed to load goods receipts
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Please try refreshing the page
              </p>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <FileText className="h-12 w-12 text-muted-foreground/50 mb-3" />
              <p className="text-sm font-medium text-muted-foreground">
                No goods receipts found
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                {debouncedSearch || statusFilter !== 'all'
                  ? 'Try adjusting your filters'
                  : 'Get started by creating your first receipt'}
              </p>
              {!debouncedSearch && statusFilter === 'all' && (
                <Button
                  size="sm"
                  className="premium-button mt-4 border-0 text-primary-foreground"
                  onClick={() => navigate('/goods-receipts/new')}
                  data-testid="gr-empty-new-receipt"
                >
                  <Plus className="h-4 w-4" />
                  New Receipt
                </Button>
              )}
            </div>
          ) : (
            <>
              <Table className="text-[13px]">
                <TableHeader>
                  <TableRow className="bg-muted hover:bg-muted">
                    <TableHead className="font-semibold">GR Number</TableHead>
                    <TableHead className="font-semibold">PO Number</TableHead>
                    <TableHead className="font-semibold">Receipt Type</TableHead>
                    <TableHead className="font-semibold">Inward Shift</TableHead>
                    <TableHead className="font-semibold">Date</TableHead>
                    <TableHead className="font-semibold">Supplier</TableHead>
                    <TableHead className="font-semibold text-center">Items</TableHead>
                    <TableHead className="font-semibold text-right" data-mobile-cell="amount">Total Value</TableHead>
                    <TableHead className="font-semibold">Status</TableHead>
                    <CustomFieldHeads fields={customFieldFilters.fields} />
                    <TableHead className="font-semibold text-center">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((gr) => (
                    <TableRow key={gr.id} onOpen={() => setViewingGR(gr)}>
                      <TableCell className="whitespace-nowrap font-mono text-xs font-medium">
                        {gr.grNumber}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {gr.receiptSource === 'OUTSIDE' ? (
                          <span className="text-muted-foreground">Without PO</span>
                        ) : (
                          resolveGrPoNumber(gr.purchaseOrderId, gr.receiptSource)
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        {formatReceiptTypeLabel(gr.receiptType)}
                      </TableCell>
                      <TableCell className="text-sm">
                        {gr.receiptSource === 'OUTSIDE' ? formatInwardShiftLabel(gr.inwardShift) : '—'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {formatDateOnly(gr.grDate)}
                      </TableCell>
                      <TableCell className="font-medium max-w-[260px] truncate" title={supplierDisplayName(gr.supplierName, gr.purchaseOrder) || undefined}>
                        {gr.purchaseOrder?.oneTimeSupplierName ? (
                          <>
                            {gr.purchaseOrder.oneTimeSupplierName}
                            <span className="ml-1.5 text-xs font-normal text-muted-foreground">one-time</span>
                          </>
                        ) : (
                          gr.supplierName
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge variant="secondary">{(gr.items ?? []).length}</Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums font-medium">
                        {formatGrValue(gr.totalValue)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={gr.status} />
                      </TableCell>
                      <CustomFieldCells fields={customFieldFilters.fields} values={gr.customFields} />
                      <TableCell>
                        <div
                          className="flex items-center justify-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => setViewingGR(gr)}
                            title="View details"
                            aria-label={`View ${gr.grNumber}`}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {gr.status === 'DRAFT' && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                onClick={() => openEdit(gr)}
                                title="Edit"
                                aria-label={`Edit ${gr.grNumber}`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 dark:hover:text-emerald-300"
                                onClick={() => setPostTarget(gr)}
                                title="Post"
                                aria-label={`Post ${gr.grNumber}`}
                              >
                                <Send className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                                onClick={() => setDeleteTarget(gr)}
                                title="Delete"
                                aria-label={`Delete ${gr.grNumber}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              {/* Pagination */}
              <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground">
                  Showing{' '}
                  <span className="font-medium">
                    {(meta.page - 1) * meta.limit + 1}
                  </span>
                  –
                  <span className="font-medium">
                    {Math.min(meta.page * meta.limit, meta.total)}
                  </span>{' '}
                  of <span className="font-medium">{meta.total}</span> receipts
                </p>
                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </Button>
                  <span className="text-sm text-muted-foreground px-2">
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
            </>
          )}
        </div>
          </>
        )}
      </div>

      {/* GR Detail Dialog */}
      <Dialog
        open={!!viewingGR}
        onOpenChange={(open) => !open && setViewingGR(null)}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <DialogTitle className="flex items-center gap-3">
                  {viewingGR?.grNumber}
                  {viewingGR && <StatusBadge status={viewingGR.status} />}
                </DialogTitle>
                <DialogDescription>
                  Goods receipt details and line items
                </DialogDescription>
              </div>
              {viewingGR ? (
                <Button variant="outline" size="sm" onClick={() => handleExportReceiptDetail(viewingGR)}>
                  <Download className="mr-2 h-4 w-4" />
                  Export CSV
                </Button>
              ) : null}
            </div>
          </DialogHeader>

          {viewingGR && (
      <div className="min-w-0 space-y-4">
        {poFlow ? <P2PFlowTimeline title={`PO-linked GR flow (${poQuery.data?.poNumber ?? ''})`} steps={poFlow} /> : null}
              <div className="surface-2 grid gap-4 rounded-lg border p-4 text-sm max-md:grid-cols-2 max-md:gap-3 max-md:p-3 sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground">Supplier</span>
                  <p className="font-medium">{viewingGR.purchaseOrder?.oneTimeSupplierName ?? viewingGR.supplierName}</p>
                  {viewingGR.purchaseOrder?.oneTimeSupplierName ? (
                    <p className="text-xs text-muted-foreground">
                      One-time supplier
                      {viewingGR.purchaseOrder.oneTimeSupplierPhone ? ` · ${viewingGR.purchaseOrder.oneTimeSupplierPhone}` : ''}
                      {viewingGR.purchaseOrder.oneTimeSupplierEmail ? ` · ${viewingGR.purchaseOrder.oneTimeSupplierEmail}` : ''}
                    </p>
                  ) : null}
                </div>
                <div>
                  <span className="text-muted-foreground">Date</span>
                  <p className="font-medium">
                    {formatDateOnly(viewingGR.grDate)}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">PO Number</span>
                  <p className="font-medium">{viewingGR.receiptSource === 'OUTSIDE' ? 'Without PO' : resolveGrPoNumber(viewingGR.purchaseOrderId, viewingGR.receiptSource)}</p>
                </div>
                <div>
                  <span className="text-muted-foreground">Receipt Type</span>
                  <p className="font-medium">{formatReceiptTypeLabel(viewingGR.receiptType)}</p>
                </div>
                {viewingGR.receiptSource === 'OUTSIDE' && (
                  <div>
                    <span className="text-muted-foreground">Inward Shift</span>
                    <p className="font-medium">{formatInwardShiftLabel(viewingGR.inwardShift)}</p>
                  </div>
                )}
                {viewingGR.supplierRef && (
                  <div>
                    <span className="text-muted-foreground">Supplier Ref</span>
                    <p className="font-medium">{viewingGR.supplierRef}</p>
                  </div>
                )}
                <div>
                  <span className="text-muted-foreground">Total Value</span>
                  <p className="font-medium tabular-nums">
                    {formatGrValue(viewingGR.totalValue)}
                  </p>
                </div>
                <div className="col-span-full">
                  <CustomFieldValuesList fields={customFieldFilters.fields} values={viewingGR.customFields} />
                </div>
                {viewingGR.remarks && (
                  <div className="max-md:col-span-2 sm:col-span-2">
                    <span className="text-muted-foreground">Note on printed document</span>
                    <p className="font-medium">{viewingGR.remarks}</p>
                  </div>
                )}
              </div>

              <div className="surface-1 rounded-lg border max-md:border-0! max-md:shadow-none!">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50 hover:bg-muted/50">
                      <TableHead className="font-semibold" data-mobile-cell="hide">#</TableHead>
                      <TableHead className="font-semibold" data-mobile-cell="title">Product</TableHead>
                      <TableHead className="font-semibold text-right">Received Quantity</TableHead>
                      <TableHead className="font-semibold">UOM</TableHead>
                      <TableHead className="font-semibold">Batch</TableHead>
                      <TableHead className="font-semibold">Serial</TableHead>
                      <TableHead className="font-semibold text-right" data-mobile-cell="amount">Value</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(viewingGR.items ?? []).map((item, idx) => {
                      const product = resolveGrLineProduct(item, productMap);
                      return (
                      <TableRow key={item.id ?? `${item.productId}-${idx}`}>
                        <TableCell className="text-muted-foreground">
                          {idx + 1}
                        </TableCell>
                        <TableCell>
                          <div>
                            <p className="font-medium">{product.description}</p>
                            <p className="whitespace-nowrap text-xs text-muted-foreground font-mono">
                              {product.productCode}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {item.entryUom ? Number(item.entryQuantity) : item.quantity}
                        </TableCell>
                        <TableCell className="text-xs">
                          {item.entryUom ? (
                            <span title={`${item.quantity} ${item.uom} in stock`}>
                              {item.entryUom}
                              <span className="block text-[11px] text-muted-foreground">= {Number(item.quantity)} {item.uom}</span>
                            </span>
                          ) : (
                            item.uom
                          )}
                        </TableCell>
                        <TableCell className="text-xs">{item.batchNumber?.trim() || '—'}</TableCell>
                        <TableCell className="text-xs">{item.serialNumber?.trim() || '—'}</TableCell>
                        <TableCell className="text-right tabular-nums font-medium">
                          {Number(item.lineValue ?? 0).toFixed(2)}
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              <CommentsPanel kind="goods-receipts" recordId={viewingGR.id} />

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                {viewingGR.status === 'POSTED' ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setViewingGR(null);
                      navigate(`/returns?grId=${encodeURIComponent(viewingGR.id)}`);
                    }}
                  >
                    Create Return
                  </Button>
                ) : null}
                {viewingGR.status === 'DRAFT' ? (
                  <>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setViewingGR(null);
                      openEdit(viewingGR);
                    }}
                  >
                    <Pencil className="h-4 w-4" />
                    Edit
                  </Button>
                  <Button
                    onClick={() => {
                      setViewingGR(null);
                      setPostTarget(viewingGR);
                    }}
                  >
                    <Send className="h-4 w-4" />
                    Post Receipt
                  </Button>
                  </>
                ) : null}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Draft edits open in a full-screen editor; a new receipt opens in the page itself (above). */}
      <Sheet
        open={!createOnly && sheetOpen}
        onOpenChange={(open) => {
          if (!open) requestCloseEditor();
          else if (!createOnly) setSheetOpen(true);
        }}
      >
        <SheetContent
          side="right"
          data-testid="goods-receipt-editor"
          onEscapeKeyDown={(event) => { if (isMutating) event.preventDefault(); }}
          className="inset-0 flex h-[100dvh] w-full max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-background p-0 sm:w-full sm:max-w-none data-[state=open]:animate-none! data-[state=closed]:animate-none!"
        >
          <div className="border-b border-border bg-card px-4 py-4 pr-14 sm:px-8">
            <SheetHeader className="mx-auto w-full max-w-7xl space-y-1 text-left">
              <SheetTitle className="text-xl">
                {editingGR ? `Edit goods receipt ${editingGR.grNumber}` : 'New goods receipt'}
              </SheetTitle>
              <SheetDescription>
                {editingGR
                  ? 'Change the draft, then save it again or post it to update stock.'
                  : 'Record the items that arrived. Save as a draft, or save and post to add them to stock.'}
              </SheetDescription>
            </SheetHeader>
          </div>

          {renderReceiptForm(false)}
        </SheetContent>
      </Sheet>

      {/* Post Confirmation Dialog */}
      <AlertDialog
        open={!!postTarget}
        onOpenChange={(open) => !open && setPostTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Post Goods Receipt</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to post{' '}
              <span className="font-medium text-foreground">
                {postTarget?.grNumber}
              </span>
              ? This will increase warehouse stock for the received items and cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handlePost} disabled={postGR.isPending}>
              {postGR.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
              Post Receipt
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Goods Receipt</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete{' '}
              <span className="font-medium text-foreground">
                {deleteTarget?.grNumber}
              </span>
              ? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={handleDelete}
              disabled={deleteGR.isPending}
            >
              {deleteGR.isPending && (
                <Loader2 className="h-4 w-4 animate-spin mr-1" />
              )}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Cancel Confirmation Dialog */}
      <AlertDialog
        open={cancelConfirmOpen}
        onOpenChange={(open) => !open && setCancelConfirmOpen(false)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes?</AlertDialogTitle>
            <AlertDialogDescription>
              All the data you have entered will be lost. Are you sure you want to cancel?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>No, keep editing</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                setCancelConfirmOpen(false);
                closeEditor();
              }}
            >
              Yes, discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <BarcodeNotFoundDialog
        barcode={unknownBarcode}
        policy={unknownBarcodePolicy}
        shopId={grShopId || undefined}
        onClose={() => {
          setUnknownBarcode(null);
          setUnknownBarcodePolicy(null);
        }}
        products={productList}
        onAttached={(productId) => addScannedProduct({ id: productId })}
      />
    </AppLayout>
  );
}
