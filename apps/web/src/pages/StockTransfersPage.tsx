import { SerialPicker } from '@/components/serials/SerialPicker';
import { useModuleUsable } from '@/hooks/use-module-config';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftRight, Eye, Pencil, Plus, Send, Trash2 } from '@/components/ui/icons';
import { toast } from 'sonner';
import { formatRegionalDate } from '@/lib/format-money';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { FormRows } from '@/components/shared/form-section';
import { DraftNotice } from '@/components/shared/draft-notice';
import { useFormDraft } from '@/hooks/use-form-draft';
import { StatusBadge } from '@/components/StatusBadge';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { CommentOnCreate } from '@/components/comments/CommentOnCreate';
import { useCommentOnCreate } from '@/hooks/use-comment-on-create';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  useCreateStockTransfer,
  useDeleteStockTransfer,
  usePostStockTransfer,
  useStockTransfers,
  useUpdateStockTransfer,
  type StockTransfer,
  type StockTransferLine,
} from '@/hooks/use-stock-transfers';
import { useProducts, type Product } from '@/hooks/use-products';
import { ProductPicker } from '@/components/products/ProductPicker';
import { useShops } from '@/hooks/use-shops';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { getApiErrorMessage } from '@/lib/api-error';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { localDateString } from '@/lib/local-date';
import { useAuthStore } from '@/store/authStore';
import { GUEST_HOUSE_TEMPLATE, useBusinessTemplate } from '@/hooks/use-business-template';
import { combineSplitQty, splitForInput, splitQtyUnit } from '@/lib/split-qty';
import { useConfirm } from '@/hooks/use-confirm';

function todayISO() {
  return localDateString();
}

function extractProducts(raw: unknown): Product[] {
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

/** The transfer list, the new-transfer form (`createOnly`), or that form filled with a draft to change (`edit`, at /stock-transfers/:id/edit). */
export function StockTransfersPage({ createOnly = false, edit = false }: { createOnly?: boolean; edit?: boolean }) {
  const navigate = useNavigate();
  const params = useParams();
  /** The draft being changed; a posted transfer has moved stock and cannot be. */
  const editingId = createOnly && edit ? (params.id ?? null) : null;
  const { data: transfers = [], refetch } = useStockTransfers();
  const [viewing, setViewing] = useState<StockTransfer | null>(null);
  const comment = useCommentOnCreate('stock-transfers', createOnly && !editingId, true);
  const createTransfer = useCreateStockTransfer();
  const updateTransfer = useUpdateStockTransfer();
  const deleteTransfer = useDeleteStockTransfer();
  const postTransfer = usePostStockTransfer();
  const { confirm, confirmDialog } = useConfirm();
  /** Set once the draft being edited has filled the form: its number, for the title. */
  const [editingNumber, setEditingNumber] = useState<string | null>(null);
  const { data: shops = [] } = useShops();

  // The signed-in person's plant is where a transfer starts from by default.
  const user = useAuthStore((s) => s.user);
  const [fromShopId, setFromShopId] = useState(() => user?.shopId ?? '');
  // B3.7d: serialised products move by serial.
  const serialsOn = useModuleUsable()('serials');
  // The guest house till types kg and l quantities in two parts (kg + g, l + ml).
  const { template: businessTemplate } = useBusinessTemplate();
  const guestHouse = businessTemplate === GUEST_HOUSE_TEMPLATE;
  /** The kg/l two-part quantity as typed, per line and unit; the combined total lands in `quantity`. */
  const [splitQty, setSplitQty] = useState<Record<string, { main: string; sub: string }>>({});
  const [toShopId, setToShopId] = useState('');
  const [fromStorageLocationId, setFromStorageLocationId] = useState('');
  const [toStorageLocationId, setToStorageLocationId] = useState('');
  const [transferDate, setTransferDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<StockTransferLine[]>([
    { productId: '', quantity: 1, uom: '' },
  ]);
  // A new transfer keeps what has been typed as a draft on this device, so leaving for another
  // section and coming back brings it back. Cleared once the transfer is created.
  const draft = useFormDraft(
    createOnly && !editingId ? 'stock-transfer' : null,
    { fromShopId, toShopId, fromStorageLocationId, toStorageLocationId, transferDate, notes, lines },
    (saved) => {
      setFromShopId(saved.fromShopId ?? user?.shopId ?? '');
      setToShopId(saved.toShopId ?? '');
      setFromStorageLocationId(saved.fromStorageLocationId ?? '');
      setToStorageLocationId(saved.toStorageLocationId ?? '');
      setTransferDate(saved.transferDate || todayISO());
      setNotes(saved.notes ?? '');
      setLines(saved.lines?.length ? saved.lines : [{ productId: '', quantity: 1, uom: '' }]);
    },
  );
  // Retrying the same create or post (after a timeout) replays it on the server
  // instead of creating a second transfer or failing with "already posted".
  const createKeyRef = useRef<RequestKey | null>(null);
  const postKeysRef = useRef(new Map<string, string>());

  // Editing: the draft fills the form. One posted in the meantime goes back to the list.
  useEffect(() => {
    if (!editingId) return;
    let cancelled = false;
    setEditingNumber(null);
    api
      .get(`/stock-transfers/${editingId}`)
      .then((res) => {
        if (cancelled) return;
        const detail = apiData<{
          transferNumber: string;
          status: string;
          fromShopId: string;
          toShopId: string;
          fromStorageLocationId?: string | null;
          toStorageLocationId?: string | null;
          transferDate: string;
          notes?: string | null;
          items: { productId: string; quantity: number | string; uom: string; serialNumbers?: string[] }[];
        }>(res);
        if (detail.status !== 'DRAFT') {
          toast.error(`${detail.transferNumber} is posted, so it can no longer be edited`);
          navigate('/stock-transfers');
          return;
        }
        setFromShopId(detail.fromShopId);
        setToShopId(detail.toShopId);
        setFromStorageLocationId(detail.fromStorageLocationId ?? '');
        setToStorageLocationId(detail.toStorageLocationId ?? '');
        setTransferDate(String(detail.transferDate).slice(0, 10));
        setNotes(detail.notes ?? '');
        setSplitQty({});
        setLines(
          detail.items.length
            ? detail.items.map((item) => ({ productId: item.productId, quantity: Number(item.quantity), uom: item.uom, ...(item.serialNumbers?.length ? { serialNumbers: item.serialNumbers } : {}) }))
            : [{ productId: '', quantity: 1, uom: '' }],
        );
        setEditingNumber(detail.transferNumber);
      })
      .catch((error) => {
        if (cancelled) return;
        toast.error(getApiErrorMessage(error, 'Could not load the transfer'));
        navigate('/stock-transfers');
      });
    return () => {
      cancelled = true;
    };
  }, [editingId, navigate]);

  const { data: fromLocations = [] } = useStorageLocations(fromShopId || undefined);
  const { data: toLocations = [] } = useStorageLocations(toShopId || undefined);
  const { data: productsRaw } = useProducts({
    // The picker shows the from-plant's stock; without a plant chosen yet, the
    // workspace catalog so Add line works from the first keystroke.
    shopId: fromShopId || user?.shopId || undefined,
    isActive: true,
    limit: 500,
    page: 1,
  });
  const products = useMemo(() => extractProducts(productsRaw), [productsRaw]);

  const swapShops = () => {
    setFromShopId(toShopId);
    setToShopId(fromShopId);
    setFromStorageLocationId(toStorageLocationId);
    setToStorageLocationId(fromStorageLocationId);
    setLines([{ productId: '', quantity: 1, uom: '' }]);
  };

  const updateLine = (index: number, patch: Partial<StockTransferLine>) => {
    setLines((prev) =>
      prev.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    );
  };

  const onProductSelect = (index: number, productId: string) => {
    const product = products.find((p) => p.id === productId);
    updateLine(index, {
      productId,
      uom: product?.uom ?? '',
    });
    // Like the purchase order: the next empty line opens itself, for the guest house till.
    setLines((prev) => {
      const last = prev[prev.length - 1];
      const trailingBlank = last && !last.productId;
      return guestHouse && !trailingBlank ? [...prev, { productId: '', quantity: 1, uom: '' }] : prev;
    });
  };

  /** The guest house's two-part quantity (kg + g, l + ml): what is typed stays, 1000 of the small unit carries, and the combined total lands in `quantity`. */
  const setSplitQuantity = (index: number, line: StockTransferLine, mainRaw: string, subRaw: string) => {
    const next = combineSplitQty(mainRaw, subRaw);
    setSplitQty((prev) => ({ ...prev, [splitKeyFor(line)]: { main: next.main, sub: next.sub } }));
    updateLine(index, { quantity: next.total });
  };

  const splitKeyFor = (line: StockTransferLine) => {
    const units = guestHouse ? splitQtyUnit(line.uom) : null;
    return units ? `${line.productId}:${units.main}` : '';
  };

  const onCreate = async () => {
    if (!fromShopId || !toShopId) {
      toast.error('Select from and to plants');
      return;
    }
    if (fromShopId === toShopId) {
      toast.error('From and to plants must differ');
      return;
    }
    const validLines = lines
      .filter((l) => l.productId && l.quantity > 0 && l.uom)
      .map(({ serialNumbers, ...l }) => (serialsOn && products.find((p) => p.id === l.productId)?.isSerialised ? { ...l, serialNumbers: serialNumbers ?? [] } : l));
    if (validLines.length === 0) {
      toast.error('Add at least one line');
      return;
    }
    if (!transferDate || transferDate > todayISO()) {
      toast.error('Transfer date cannot be in the future');
      return;
    }
    if (editingId) {
      try {
        // Cleared fields are sent empty, so the draft loses them too.
        await updateTransfer.mutateAsync({
          id: editingId,
          fromShopId,
          toShopId,
          fromStorageLocationId: fromStorageLocationId || null,
          toStorageLocationId: toStorageLocationId || null,
          transferDate,
          notes,
          items: validLines,
        });
        toast.success(`${editingNumber ?? 'Stock transfer'} updated`);
        navigate('/stock-transfers');
      } catch (error) {
        toast.error(getApiErrorMessage(error, 'Failed to update transfer'));
      }
      return;
    }
    const payload = {
      fromShopId,
      toShopId,
      fromStorageLocationId: fromStorageLocationId || undefined,
      toStorageLocationId: toStorageLocationId || undefined,
      transferDate,
      notes: notes || undefined,
      items: validLines,
    };
    createKeyRef.current = requestKeyFor(createKeyRef.current, payload);
    try {
      const created = await createTransfer.mutateAsync({ ...payload, idempotencyKey: createKeyRef.current.key });
      createKeyRef.current = null;
      await comment.send(created.id);
      toast.success('Stock transfer created');
      draft.clear();
      navigate('/stock-transfers');
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to create transfer'));
    }
  };

  // B3.7d: a draft whose serialised lines have no serials yet (made from a material request, say) asks for them first.
  const [postSerials, setPostSerials] = useState<{ id: string; transferNumber: string; fromShopId: string; lines: { itemId: string; productId: string; label: string; quantity: number; serialNumbers: string[] }[] } | null>(null);
  // Opens the serial panel with every serialised line of a draft (`always`, after a failed post), or only when one of
  // them lacks its serials. What the user typed in the panel before is kept.
  const openSerials = async (id: string, always: boolean, typed?: { itemId: string; serialNumbers: string[] }[]) => {
    const detail = apiData<{ id: string; transferNumber: string; fromShopId: string; status: string; items: { id: string; productId: string; quantity: number | string; serialNumbers?: string[]; product?: { productCode?: string; description?: string; isSerialised?: boolean } }[] }>(await api.get(`/stock-transfers/${id}`));
    // Only a draft can still take serials (one posted meanwhile, by someone else say, is done).
    if (detail.status !== 'DRAFT') {
      setPostSerials(null);
      return false;
    }
    const lines = detail.items.filter((item) => item.product?.isSerialised);
    if (!lines.length) return false;
    if (!always && lines.every((item) => (item.serialNumbers ?? []).length === Number(item.quantity))) return false;
    const kept = new Map((typed ?? []).map((line) => [line.itemId, line.serialNumbers]));
    setPostSerials({
      id,
      transferNumber: detail.transferNumber,
      fromShopId: detail.fromShopId,
      lines: lines.map((item) => ({ itemId: item.id, productId: item.productId, label: `${item.product?.productCode ?? ''} ${item.product?.description ?? ''}`.trim(), quantity: Number(item.quantity), serialNumbers: kept.get(item.id) ?? item.serialNumbers ?? [] })),
    });
    return true;
  };
  const onPost = async (id: string, lines?: { itemId: string; serialNumbers: string[] }[]) => {
    if (serialsOn && !lines) {
      try {
        if (await openSerials(id, false)) return;
      } catch (error) {
        toast.error(getApiErrorMessage(error, 'Could not load the transfer'));
        return;
      }
    }
    const idempotencyKey = postKeysRef.current.get(id) ?? requestKeyFor(null, id).key;
    postKeysRef.current.set(id, idempotencyKey);
    try {
      await postTransfer.mutateAsync({ id, idempotencyKey, lines });
      postKeysRef.current.delete(id);
      setPostSerials(null);
      toast.success('Transfer posted');
      refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to post transfer'));
      // A serial no longer in stock (sold or moved since the draft was made) can be swapped here, on any line. The
      // source shop may track serials while the user's own shop does not, so a refusal about serials opens it too.
      if (serialsOn || /serial/i.test(getApiErrorMessage(error, ''))) await openSerials(id, true, lines).catch(() => false);
    }
  };

  const onDelete = async (transfer: StockTransfer) => {
    const ok = await confirm({
      title: `Delete ${transfer.transferNumber}?`,
      description: 'This draft has not moved any stock. Deleting it removes it for good.',
      confirmLabel: 'Delete transfer',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await deleteTransfer.mutateAsync(transfer.id);
      if (viewing?.id === transfer.id) setViewing(null);
      toast.success(`${transfer.transferNumber} deleted`);
      refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to delete transfer'));
    }
  };

  if (createOnly) {
    return (
      <AppLayout active="Stock Transfers">
        <div className="create-page-shell space-y-6 p-4 max-md:space-y-4 max-md:p-0 sm:p-6" {...draft.bind}>
          <PageHeader
            title={editingId ? `Edit ${editingNumber ?? 'stock transfer'}` : 'New stock transfer'}
            description={editingId ? 'Change this draft before it is posted. Nothing has moved yet.' : 'Move stock between plants and storage locations.'}
            className="m-head-inline"
          >
            <Button variant="outline" onClick={() => navigate('/stock-transfers')}>
              Back
            </Button>
          </PageHeader>
          {/* What is entered after this is another transfer. After Back it is still the same one. */}
          {editingId ? null : <DraftNotice draft={draft} onDiscard={() => { createKeyRef.current = null; draft.discard(); comment.clear(); }} />}

          <Card>
            <CardHeader>
              <CardTitle>Transfer details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <FormRows>
                <div className="fr-pair">
                  <div className="fr-md">
                    <Label htmlFor="transfer-from-plant">From plant</Label>
                    <Select value={fromShopId} onValueChange={setFromShopId}>
                      <SelectTrigger id="transfer-from-plant">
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
                    <Label htmlFor="transfer-from-storage">From storage (optional)</Label>
                    <Select
                      value={fromStorageLocationId || '__none__'}
                      onValueChange={(v) =>
                        setFromStorageLocationId(v === '__none__' ? '' : v)
                      }
                    >
                      <SelectTrigger id="transfer-from-storage">
                        <SelectValue placeholder="Any / default" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Default</SelectItem>
                        {fromLocations
                          .filter((loc) => loc.isActive)
                          .map((loc) => (
                            <SelectItem key={loc.id} value={loc.id}>
                              {loc.name || loc.code}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="fr-md max-md:gap-0!">
                  <span aria-hidden="true" />
                  <div>
                    <Button type="button" variant="outline" onClick={swapShops}>
                      <ArrowLeftRight className="mr-2 h-4 w-4" />
                      Swap from / to
                    </Button>
                  </div>
                </div>
                <div className="fr-pair">
                  <div className="fr-md">
                    <Label htmlFor="transfer-to-plant">To plant</Label>
                    <Select value={toShopId} onValueChange={setToShopId}>
                      <SelectTrigger id="transfer-to-plant">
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
                    <Label htmlFor="transfer-to-storage">To storage (optional)</Label>
                    <Select
                      value={toStorageLocationId || '__none__'}
                      onValueChange={(v) => setToStorageLocationId(v === '__none__' ? '' : v)}
                    >
                      <SelectTrigger id="transfer-to-storage">
                        <SelectValue placeholder="Any / default" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Default</SelectItem>
                        {toLocations
                          .filter((loc) => loc.isActive)
                          .map((loc) => (
                            <SelectItem key={loc.id} value={loc.id}>
                              {loc.name || loc.code}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="fr-sm">
                  <Label htmlFor="transfer-date">Transfer date</Label>
                  <Input
                    id="transfer-date"
                    type="date"
                    value={transferDate}
                    max={todayISO()}
                    onChange={(e) => setTransferDate(e.target.value)}
                  />
                </div>
                <div className="fr-xl">
                  <Label htmlFor="transfer-notes">Notes</Label>
                  <Input id="transfer-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>
              </FormRows>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium leading-none">Lines</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setLines((prev) => [...prev, { productId: '', quantity: 1, uom: '' }])
                    }
                  >
                    Add line
                  </Button>
                </div>
                {!fromShopId ? (
                  <p className="text-sm text-muted-foreground">
                    Pick the plant to move from first.
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Product</TableHead>
                        <TableHead className="text-right">Qty</TableHead>
                        <TableHead>UOM</TableHead>
                        <TableHead className="w-10" data-mobile-cell="corner"><span className="sr-only">Remove</span></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lines.map((line, index) => (
                        <TableRow key={index}>
                          <TableCell>
                            <ProductPicker
                              products={products}
                              value={line.productId}
                              ariaLabel={`Product, line ${index + 1}`}
                              className="min-w-[200px]"
                              onSelect={(p) => onProductSelect(index, p.id)}
                            />
                          </TableCell>
                          <TableCell>
                            {(() => {
                              const units = guestHouse ? splitQtyUnit(line.uom) : null;
                              if (!units) {
                                return (
                                  <Input
                                    type="number"
                                    min="0.0001"
                                    step="any"
                                    inputMode="decimal"
                                    aria-label={`Quantity, line ${index + 1}`}
                                    className="min-w-20 text-right tabular-nums"
                                    value={line.quantity}
                                    onChange={(e) =>
                                      updateLine(index, { quantity: Number(e.target.value) })
                                    }
                                  />
                                );
                              }
                              const key = `${line.productId}:${units.main}`;
                              const parts = splitQty[key] ?? splitForInput(line.quantity);
                              return (
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1">
                                    <div className="relative min-w-[72px] flex-1">
                                      <Input
                                        type="number"
                                        min={0}
                                        step="any"
                                        inputMode="decimal"
                                        aria-label={`Quantity in ${units.main}, line ${index + 1}`}
                                        className="h-9 w-full min-w-0 pr-6 text-right tabular-nums"
                                        value={parts.main}
                                        placeholder="0"
                                        onChange={(e) => setSplitQuantity(index, line, e.target.value, parts.sub)}
                                      />
                                      <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-medium text-muted-foreground">{units.main}</span>
                                    </div>
                                    <div className="relative min-w-[64px] flex-1">
                                      <Input
                                        type="number"
                                        min={0}
                                        step="any"
                                        inputMode="decimal"
                                        aria-label={`Extra in ${units.sub}, line ${index + 1}`}
                                        className="h-9 w-full min-w-0 pr-6 text-right tabular-nums"
                                        value={parts.sub}
                                        placeholder="0"
                                        title={`The ${units.sub} part; 1000 ${units.sub} = 1 ${units.main}`}
                                        onChange={(e) => setSplitQuantity(index, line, parts.main, e.target.value)}
                                      />
                                      <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-medium text-muted-foreground">{units.sub}</span>
                                    </div>
                                  </div>
                                  <p className="text-[10px] text-muted-foreground">= {line.quantity} {units.main}</p>
                                </div>
                              );
                            })()}
                            {serialsOn && fromShopId && products.find((p) => p.id === line.productId)?.isSerialised ? (
                              <SerialPicker
                                className="mt-1 w-56"
                                productId={line.productId}
                                shopId={fromShopId}
                                quantity={line.quantity}
                                value={line.serialNumbers ?? []}
                                onChange={(serialNumbers) => updateLine(index, { serialNumbers })}
                                label={`Serials moved, line ${index + 1}`}
                              />
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <Input
                              aria-label={`Unit, line ${index + 1}`}
                              className="min-w-16"
                              value={line.uom}
                              onChange={(e) => updateLine(index, { uom: e.target.value })}
                            />
                          </TableCell>
                          <TableCell className="text-center">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="text-destructive"
                              aria-label={`Remove line ${index + 1}`}
                              title="Delete this line"
                              onClick={() => {
                                setLines((prev) => prev.filter((_, i) => i !== index));
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>

              {editingId ? null : <CommentOnCreate comment={comment} />}

              <div className="m-sticky-actions">
                <Button
                  onClick={onCreate}
                  disabled={editingId ? updateTransfer.isPending || !editingNumber : createTransfer.isPending || comment.sending}
                >
                  {editingId ? 'Save changes' : 'Save draft transfer'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout active="Stock Transfers">
      <div className="space-y-6">
        <PageHeader title="Stock transfers" description="Inter-plant stock movements.">
          <Button onClick={() => navigate('/stock-transfers/new')}>
            <Plus className="mr-2 h-4 w-4" />
            New transfer
          </Button>
        </PageHeader>

        <Card>
          <CardHeader>
            <CardTitle>Transfers</CardTitle>
          </CardHeader>
          {postSerials ? (
          <Card data-testid="transfer-post-serials">
            <CardHeader>
              <CardTitle>Serials moving on {postSerials.transferNumber}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {postSerials.lines.map((line, index) => (
                <div key={line.itemId} className="grid gap-2 sm:grid-cols-[14rem_1fr]">
                  <p>
                    {line.label}
                    <span className="block text-xs text-muted-foreground">{line.quantity} to move</span>
                  </p>
                  <SerialPicker
                    productId={line.productId}
                    shopId={postSerials.fromShopId}
                    quantity={line.quantity}
                    value={line.serialNumbers}
                    onChange={(serialNumbers) => setPostSerials((current) => (current ? { ...current, lines: current.lines.map((row, rowIndex) => (rowIndex === index ? { ...row, serialNumbers } : row)) } : current))}
                    label={`Serials moving, ${line.label}`}
                  />
                </div>
              ))}
              <div className="flex gap-2">
                <Button disabled={postTransfer.isPending} onClick={() => void onPost(postSerials.id, postSerials.lines.map((line) => ({ itemId: line.itemId, serialNumbers: line.serialNumbers })))}>
                  Post with these serials
                </Button>
                <Button variant="ghost" onClick={() => setPostSerials(null)}>
                  Cancel
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : null}
        <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Number</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead>To</TableHead>
                  <TableHead className="text-right">Lines</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transfers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                      No stock transfers yet. Use New transfer to move stock between plants.
                    </TableCell>
                  </TableRow>
                ) : (
                  transfers.map((transfer) => (
                    <TableRow key={transfer.id} onOpen={() => setViewing(transfer)}>
                      <TableCell className="whitespace-nowrap font-medium">{transfer.transferNumber}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatRegionalDate(transfer.transferDate)}
                      </TableCell>
                      <TableCell>{transfer.fromShop?.shopName ?? transfer.fromShopId}</TableCell>
                      <TableCell>{transfer.toShop?.shopName ?? transfer.toShopId}</TableCell>
                      <TableCell className="text-right tabular-nums">{transfer.itemCount ?? '-'}</TableCell>
                      <TableCell>
                        <StatusBadge status={transfer.status} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`View ${transfer.transferNumber}`}
                          onClick={() => setViewing(transfer)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        {transfer.status === 'DRAFT' ? (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Edit ${transfer.transferNumber}`}
                              title="Edit this draft"
                              onClick={() => navigate(`/stock-transfers/${transfer.id}/edit`)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              aria-label={`Delete ${transfer.transferNumber}`}
                              title="Delete this draft"
                              onClick={() => void onDelete(transfer)}
                              disabled={deleteTransfer.isPending}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void onPost(transfer.id)}
                              disabled={postTransfer.isPending}
                            >
                              <Send className="mr-1 h-3.5 w-3.5" />
                              Post
                            </Button>
                          </>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!viewing} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          {viewing ? (
            <>
              <DialogHeader>
                <DialogTitle>{viewing.transferNumber}</DialogTitle>
                <DialogDescription>
                  {formatRegionalDate(viewing.transferDate)} · {viewing.fromShop?.shopName ?? viewing.fromShopId} to{' '}
                  {viewing.toShop?.shopName ?? viewing.toShopId}
                </DialogDescription>
              </DialogHeader>
              <div className="min-w-0 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={viewing.status} />
                  {viewing.status === 'DRAFT' ? (
                    <>
                      <Button size="sm" variant="outline" onClick={() => navigate(`/stock-transfers/${viewing.id}/edit`)}>
                        <Pencil className="mr-1 h-3.5 w-3.5" />
                        Edit
                      </Button>
                      <Button size="sm" variant="outline" className="text-destructive" onClick={() => void onDelete(viewing)} disabled={deleteTransfer.isPending}>
                        <Trash2 className="mr-1 h-3.5 w-3.5" />
                        Delete
                      </Button>
                    </>
                  ) : null}
                </div>
                {viewing.notes ? <p className="whitespace-pre-wrap text-sm text-foreground">{viewing.notes}</p> : null}
                <CommentsPanel kind="stock-transfers" recordId={viewing.id} />
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </AppLayout>
  );
}
