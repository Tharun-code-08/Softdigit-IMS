import { SerialPicker } from '@/components/serials/SerialPicker';
import { useModuleUsable } from '@/hooks/use-module-config';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Ban, CheckCircle2, Loader2, Save } from '@/components/ui/icons';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { FormRows } from '@/components/shared/form-section';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CustomFieldsSection } from '@/components/shared/custom-fields-section';
import { useCustomFieldForm } from '@/hooks/use-custom-fields';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { useAuthStore } from '@/store/authStore';
import { useCreateGoodsIssue, usePostGoodsIssue, type CreateGoodsIssuePayload } from '@/hooks/use-goods-issues';
import { useSalesOrder, useSalesOrders } from '@/hooks/use-sales-orders';
import { useShops } from '@/hooks/use-shops';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { useProducts, type Product } from '@/hooks/use-products';
import { isShopOnlyUser } from '@/lib/shop-scope';
import {
  ISSUE_TYPES,
  buildBatchRemark,
  buildGiRemarks,
  type IssueType,
} from '@/lib/goods-issue';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { useFormDraft } from '@/hooks/use-form-draft';
import { DraftNotice } from '@/components/shared/draft-notice';
import { localDateString } from '@/lib/local-date';

function resolveProductStock(product: Product, activeShopId?: string): number {
  if (activeShopId) {
    return product.stockByShop?.[activeShopId] ?? 0;
  }
  return product.totalStock ?? product.currentStock ?? 0;
}

type LineDraft = {
  productId: string;
  productLabel: string;
  soQty: number;
  batch: string;
  issueQty: string;
  uom: string;
  /** B3.7d: a serialised product's serials (serials module), and whether it is one (from its product or SO line). */
  serialNumbers?: string[];
  isSerialised?: boolean;
};

function todayISO() {
  return localDateString();
}

function extractProducts(raw: unknown): Product[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as Product[];
  const source = raw as { items?: Product[]; data?: Product[] };
  return source.items ?? source.data ?? [];
}

export function GoodsIssueCreatePage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const lockedShopId = isShopOnlyUser(user) ? user!.shopId! : '';

  const [issueType, setIssueType] = useState<IssueType>('Sales Order');
  const [salesOrderId, setSalesOrderId] = useState('');
  const [shopId, setShopId] = useState(lockedShopId);
  // B3.7d: serialised products leave by serial.
  const serialsOn = useModuleUsable()('serials');
  const [giDate, setGiDate] = useState(todayISO);
  const [storageLocationId, setStorageLocationId] = useState('');
  const [notes, setNotes] = useState('');
  const [otherReason, setOtherReason] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [manualProductId, setManualProductId] = useState('');
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  // Retrying the same submission (after a timeout) replays it on the server
  // instead of creating a second draft.
  const createKeyRef = useRef<RequestKey | null>(null);

  const shopsQuery = useShops();
  const shops = shopsQuery.data ?? [];
  const locationsQuery = useStorageLocations(shopId || undefined);
  const locations = locationsQuery.data ?? [];
  const salesOrdersQuery = useSalesOrders();
  const filteredSalesOrders = useMemo(() => {
    // A fulfilled order has nothing left to ship.
    const rows = (salesOrdersQuery.data ?? []).filter((so) => so.status === 'CONFIRMED');
    return shopId ? rows.filter((so) => so.shopId === shopId) : rows;
  }, [salesOrdersQuery.data, shopId]);
  const salesOrderQuery = useSalesOrder(salesOrderId, issueType === 'Sales Order' && !!salesOrderId);
  const productsQuery = useProducts({
    shopId: shopId || undefined,
    isActive: true,
    limit: 500,
    page: 1,
  });
  const products = extractProducts(productsQuery.data);
  const stockByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const product of products) {
      map.set(product.id, resolveProductStock(product, shopId || undefined));
    }
    return map;
  }, [products, shopId]);
  const createGi = useCreateGoodsIssue();
  const postGi = usePostGoodsIssue();
  const isSubmitting = createGi.isPending || postGi.isPending;

  useEffect(() => {
    if (lockedShopId) setShopId(lockedShopId);
  }, [lockedShopId]);

  // Set while a saved draft is put back, so the effects below keep its storage location and lines.
  const restoringLocationRef = useRef(false);
  const restoredSalesOrderRef = useRef<string | null>(null);

  useEffect(() => {
    if (restoringLocationRef.current) {
      restoringLocationRef.current = false;
      return;
    }
    setStorageLocationId('');
  }, [shopId]);

  useEffect(() => {
    if (issueType !== 'Sales Order') {
      setSalesOrderId('');
      if (issueType !== 'Others') setOtherReason('');
    }
  }, [issueType]);

  useEffect(() => {
    const order = salesOrderQuery.data;
    if (!order || issueType !== 'Sales Order') return;
    // A restored draft already has this order's lines, with the quantities typed into them.
    if (restoredSalesOrderRef.current === order.id) {
      restoredSalesOrderRef.current = null;
      return;
    }
    if (!shopId) setShopId(order.shopId);
    const nextLines: LineDraft[] = (order.items ?? []).map((item) => {
      const qty = Number(item.quantity) || 0;
      const shipped = Number(item.shippedQty ?? 0) || 0;
      const remaining = Math.max(0, qty - shipped);
      const code = item.product?.productCode ?? '';
      const desc = item.product?.description ?? '';
      return {
        productId: item.productId,
        productLabel: code ? `${code} — ${desc}` : desc || item.productId,
        soQty: qty,
        batch: '',
        // Only what is still unshipped; a fully shipped line defaults to 0.
        issueQty: String(remaining),
        uom: item.uom || 'pcs',
        // B3.7d: known from the order line even when the product isn't among those loaded for the picker.
        isSerialised: item.product?.isSerialised,
      };
    });
    setLines(nextLines);
  }, [salesOrderQuery.data, issueType, shopId]);

  // What has been typed is kept as a draft on this device, so leaving for another section and
  // coming back brings it back. Cleared once the goods issue is created, or on Cancel.
  const draft = useFormDraft(
    'goods-issue',
    { issueType, salesOrderId, shopId, giDate, storageLocationId, notes, otherReason, lines },
    (saved) => {
      const nextShopId = lockedShopId || saved.shopId || '';
      if (nextShopId !== shopId) restoringLocationRef.current = true;
      restoredSalesOrderRef.current = saved.salesOrderId || null;
      setIssueType(saved.issueType ?? 'Sales Order');
      setSalesOrderId(saved.salesOrderId ?? '');
      setShopId(nextShopId);
      setGiDate(saved.giDate || todayISO());
      setStorageLocationId(saved.storageLocationId ?? '');
      setNotes(saved.notes ?? '');
      setOtherReason(saved.otherReason ?? '');
      setLines(saved.lines ?? []);
    },
  );

  function addManualLine() {
    if (manualProductId) {
      const product = products.find((p) => p.id === manualProductId);
      if (!product) return;
      if (lines.some((l) => l.productId === product.id)) {
        toast.error('Product already added');
        return;
      }
      setLines((prev) => [
        ...prev,
        {
          productId: product.id,
          productLabel: `${product.productCode} — ${product.description}`,
          soQty: 0,
          batch: '',
          issueQty: '1',
          uom: product.uom,
        },
      ]);
      setManualProductId('');
      return;
    }

    setLines((prev) => [
      ...prev,
      {
        productId: '',
        productLabel: '',
        soQty: 0,
        batch: '',
        issueQty: '1',
        uom: '',
      },
    ]);
  }

  function updateLine(index: number, patch: Partial<LineDraft>) {
    setLines((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, i) => i !== index));
  }

  const customFieldForm = useCustomFieldForm('goods-issues');

  async function submitGoodsIssue(mode: 'draft' | 'post') {
    if (!customFieldForm.validate()) return;
    if (!shopId) {
      toast.error('Select a plant before saving');
      return;
    }
    if (!giDate || giDate > todayISO()) {
      toast.error('Issue date cannot be in the future');
      return;
    }
    if (issueType === 'Others' && !otherReason.trim()) {
      toast.error('Enter the other reason for this issue');
      return;
    }
    const payloadItems = lines
      .map((line) => ({
        productId: line.productId,
        quantity: Number(line.issueQty),
        uom: line.uom,
        ...(serialsOn && (line.isSerialised ?? products.find((p) => p.id === line.productId)?.isSerialised) ? { serialNumbers: line.serialNumbers ?? [] } : {}),
      }))
      .filter((line) => line.productId && line.quantity > 0);

    if (payloadItems.length === 0) {
      toast.error('Add at least one line with an issue quantity greater than zero');
      return;
    }

    const overStock = payloadItems.find(
      (item) => item.quantity > (stockByProductId.get(item.productId) ?? 0),
    );
    if (overStock) {
      toast.error('Issue quantity cannot exceed available stock at the selected plant');
      return;
    }

    const reference =
      issueType === 'Sales Order' && salesOrderQuery.data
        ? salesOrderQuery.data.soNumber
        : undefined;
    const locationNote = storageLocationId
      ? locations.find((l) => l.id === storageLocationId)?.name
      : '';
    const remarks = [
      buildGiRemarks(reference, notes),
      locationNote ? `Storage: ${locationNote}` : '',
      buildBatchRemark(lines.filter((line) => Number(line.issueQty) > 0)),
    ]
      .filter(Boolean)
      .join('\n');

    const payload: CreateGoodsIssuePayload = {
      giDate,
      shopId,
      issueType,
      otherReason: issueType === 'Others' ? otherReason.trim() : undefined,
      remarks: remarks || undefined,
      items: payloadItems,
      ...customFieldForm.payload(),
    };
    createKeyRef.current = requestKeyFor(createKeyRef.current, payload);
    const request: CreateGoodsIssuePayload & { idempotencyKey: string } = {
      ...payload,
      idempotencyKey: createKeyRef.current.key,
    };

    try {
      const created = await createGi.mutateAsync(request);
      createKeyRef.current = null;

      if (mode === 'post') {
        try {
          await postGi.mutateAsync(created.id);
        } catch (postErr: unknown) {
          // The draft exists: open it rather than leaving the form to create
          // a second one on retry.
          toast.error(
            `${getApiErrorMessage(postErr, 'Posting failed')} — saved as draft ${created.giNumber}; post it from the list.`,
          );
          draft.clear();
          navigate(`/goods-issues?detail=${created.id}`);
          return;
        }
        toast.success(`Goods issue ${created.giNumber} created and posted`);
      } else {
        toast.success(`Draft ${created.giNumber} saved`);
      }

      draft.clear();
      navigate(`/goods-issues?detail=${created.id}`);
    } catch (err: unknown) {
      if (customFieldForm.showApiErrors(err)) return;
      toast.error(
        getApiErrorMessage(
          err,
          mode === 'post' ? 'Failed to create and post goods issue' : 'Failed to save goods issue draft',
        ),
      );
    }
  }

  const showSoTable = issueType === 'Sales Order';
  const canSubmit = !!shopId && lines.length > 0 && !isSubmitting;

  return (
    <AppLayout>
      <div className="space-y-6" {...draft.bind}>
        <PageHeader
          title="Create goods issue"
          description="Issue stock for production, maintenance, or sales orders. Saving a draft does not reduce warehouse stock; posting will reduce stock."
          className="mb-0"
        >
          <Button variant="outline" asChild className="w-full sm:w-auto">
            <Link to="/goods-issues">
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Back to Goods Issues
            </Link>
          </Button>
        </PageHeader>
        <DraftNotice draft={draft} />

        <Card className="border-border/90 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Issue Details</CardTitle>
          </CardHeader>
          <CardContent>
            <FormRows>
            <div className="fr-md">
              <Label htmlFor="gi-issue-type">Issue Type</Label>
              <Select value={issueType} onValueChange={(v) => setIssueType(v as IssueType)}>
                <SelectTrigger id="gi-issue-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ISSUE_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {issueType === 'Others' ? (
              <div className="fr-lg">
                <Label htmlFor="gi-other-reason">Other Reason *</Label>
                <Input
                  id="gi-other-reason"
                  value={otherReason}
                  onChange={(e) => setOtherReason(e.target.value)}
                  placeholder="Describe why this issue is being raised"
                />
              </div>
            ) : null}

            {showSoTable ? (
              <div className="fr-lg">
                <Label htmlFor="gi-sales-order">Sales Order</Label>
                <Select value={salesOrderId} onValueChange={setSalesOrderId}>
                  <SelectTrigger id="gi-sales-order" aria-describedby="gi-sales-order-help">
                    <SelectValue placeholder="Select sales order" />
                  </SelectTrigger>
                  <SelectContent>
                    {filteredSalesOrders.map((so) => (
                      <SelectItem key={so.id} value={so.id}>
                        {so.soNumber}
                        {so.customer?.customerName ? ` — ${so.customer.customerName}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p id="gi-sales-order-help" className="text-xs text-muted-foreground">Auto-fills items and plant from SO</p>
              </div>
            ) : null}

            <div className="fr-sm">
              <Label htmlFor="gi-date">Issue Date</Label>
              <Input
                id="gi-date"
                type="date"
                value={giDate}
                max={todayISO()}
                onChange={(e) => setGiDate(e.target.value)}
              />
            </div>

            <div className="fr-xl">
              <Label htmlFor="gi-notes">Notes</Label>
              <Textarea
                id="gi-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional notes for this issue"
              />
            </div>
            </FormRows>
          </CardContent>
        </Card>

        <Card className="border-border/90 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Issue Location</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <FormRows>
            <div className="fr-md">
              <Label htmlFor="gi-plant">Plant (Issue From) *</Label>
              <Select
                value={shopId}
                onValueChange={setShopId}
                disabled={!!lockedShopId}
              >
                <SelectTrigger id="gi-plant">
                  <SelectValue placeholder="Select plant" />
                </SelectTrigger>
                <SelectContent>
                  {shops.map((shop) => (
                    <SelectItem key={shop.id} value={shop.id}>
                      {shop.shopName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="fr-md">
              <Label htmlFor="gi-storage-location">Storage Location</Label>
              <Select
                value={storageLocationId}
                onValueChange={setStorageLocationId}
                disabled={!shopId}
              >
                <SelectTrigger id="gi-storage-location">
                  <SelectValue placeholder={shopId ? 'Select location (optional)' : 'Select a plant first'} />
                </SelectTrigger>
                <SelectContent>
                  {locations.map((loc) => (
                    <SelectItem key={loc.id} value={loc.id}>
                      {loc.code} — {loc.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!shopId && (
                <p className="text-xs text-muted-foreground">Select a plant first</p>
              )}
            </div>
            </FormRows>
            <CustomFieldsSection form={customFieldForm} />
          </CardContent>
        </Card>

        <Card className="border-border/90 shadow-xs">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <CardTitle className="text-base">Items</CardTitle>
            {!showSoTable && (
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <Select value={manualProductId} onValueChange={setManualProductId}>
                  <SelectTrigger aria-label="Product to add" className="w-full sm:w-[220px]">
                    <SelectValue placeholder="Add product" />
                  </SelectTrigger>
                  <SelectContent>
                    {products.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.productCode} — {p.description}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="button" variant="outline" size="sm" onClick={addManualLine}>
                  Add line
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  {showSoTable && <TableHead className="w-24 text-right">SO Qty</TableHead>}
                  <TableHead className="w-36">Batch</TableHead>
                  <TableHead className="w-28">Issue Qty</TableHead>
                  {!showSoTable && (
                    <TableHead className="w-16">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={showSoTable ? 4 : 4}
                      className="py-12 text-center text-sm text-muted-foreground"
                    >
                      {showSoTable
                        ? 'Select a sales order to populate items.'
                        : 'Add products to this goods issue.'}
                    </TableCell>
                  </TableRow>
                ) : (
                  lines.map((line, index) => (
                    <TableRow key={`${line.productId}-${index}`}>
                      <TableCell className="font-medium text-foreground">
                          {!showSoTable ? (
                            <Select
                              value={line.productId}
                              onValueChange={(productId) => {
                                const product = products.find((p) => p.id === productId);
                                updateLine(index, {
                                  productId,
                                  productLabel: product
                                    ? `${product.productCode} — ${product.description}`
                                    : '',
                                  uom: product?.uom ?? line.uom,
                                });
                              }}
                            >
                              <SelectTrigger aria-label={`Product, line ${index + 1}`} className="min-w-[200px]">
                                <SelectValue placeholder="Select product" />
                              </SelectTrigger>
                              <SelectContent>
                                {products.map((product) => (
                                  <SelectItem key={product.id} value={product.id}>
                                    {product.productCode} — {product.description}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            line.productLabel
                          )}
                      </TableCell>
                      {showSoTable && (
                        <TableCell className="text-right tabular-nums text-muted-foreground">{line.soQty}</TableCell>
                      )}
                      <TableCell>
                        <Input
                          aria-label={`Batch, line ${index + 1}`}
                          value={line.batch}
                          onChange={(e) => updateLine(index, { batch: e.target.value })}
                          placeholder="Optional"
                          title="Recorded in the issue remarks"
                          className="h-9"
                        />
                      </TableCell>
                      <TableCell>
                        <div className="relative max-w-28">
                          <Input
                            type="number"
                            min={0}
                            step="any"
                            inputMode="decimal"
                            aria-label={`Issue quantity, line ${index + 1}`}
                            value={line.issueQty}
                            onChange={(e) => updateLine(index, { issueQty: e.target.value })}
                            className={cn(
                              'h-9 min-w-20 pr-8 text-right tabular-nums',
                              Number(line.issueQty) >
                                (stockByProductId.get(line.productId) ?? 0) &&
                                'border-destructive focus-visible:ring-destructive/30',
                            )}
                          />
                          {Number(line.issueQty) >
                            (stockByProductId.get(line.productId) ?? 0) && (
                            <Ban
                              className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-red-500"
                              aria-hidden
                            />
                          )}
                        </div>
                        {serialsOn && shopId && (line.isSerialised ?? products.find((p) => p.id === line.productId)?.isSerialised) ? (
                          <SerialPicker
                            className="mt-1 w-56"
                            productId={line.productId}
                            shopId={shopId}
                            quantity={Number(line.issueQty) || 0}
                            value={line.serialNumbers ?? []}
                            onChange={(serialNumbers) => updateLine(index, { serialNumbers })}
                            label={`Serials issued, line ${index + 1}`}
                          />
                        ) : null}
                        <p
                          className={cn(
                            'mt-1 text-xs font-medium tabular-nums',
                            (stockByProductId.get(line.productId) ?? 0) === 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-muted-foreground',
                          )}
                        >
                          Avail: {stockByProductId.get(line.productId) ?? 0}
                        </p>
                      </TableCell>
                      {!showSoTable && (
                        <TableCell>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            aria-label={`Remove line ${index + 1}`}
                            onClick={() => removeLine(index)}
                          >
                            Remove
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {!isSubmitting && !canSubmit
              ? 'Choose a plant and add at least one item to save this goods issue.'
              : 'Save as draft to review later, or create and post to issue stock immediately.'}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              type="button"
              onClick={() => {
                const hasData = lines.some((l) => l.productId || Number(l.issueQty) > 0) || notes.trim() || otherReason.trim();
                if (hasData) {
                  setCancelConfirmOpen(true);
                } else {
                  draft.clear();
                  navigate('/goods-issues');
                }
              }}
            >
              Cancel
            </Button>
            <Button
              variant="outline"
              onClick={() => submitGoodsIssue('draft')}
              disabled={!canSubmit}
              className="gap-2"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save as draft
            </Button>
            <Button onClick={() => submitGoodsIssue('post')} disabled={!canSubmit} className="gap-2">
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              Create and post
            </Button>
          </div>
        </div>
      </div>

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
                draft.clear();
                navigate('/goods-issues');
              }}
            >
              Yes, discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
