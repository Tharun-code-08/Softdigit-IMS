import { useEffect } from 'react';
import type { Href } from 'expo-router';
import { Beside } from '@/components/Beside';
import { FormSection } from '@/components/FormSection';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { LineHeader } from '@/components/LineHeader';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductPicker } from '@/components/ProductPicker';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { Button, Card, EmptyState, Muted, Screen } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import type { Product } from '@/hooks/use-products';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { postStockTransfer, useRefreshStockTransfers, type StockTransfer } from '@/hooks/use-stock-transfers';
import { useStorageLocations } from '@/hooks/use-storage-locations';
import { useUndo } from '@/hooks/use-undo';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { knownStock } from '@/lib/product-record';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { parseQuantity } from '@/lib/quantity';
import { backAt, lineName } from '@/lib/queued-form';
import { emptyTransfer, isEmptyTransfer, sentFrom, swapped, TRANSFER_LINE_MARKS, transferBody, transferProblems, transferWarning, withProduct, type StockTransferBody, type TransferFormValues, type TransferLineDraft } from '@/lib/stock-transfer-form';
import { isLostShop } from '@/lib/working-shop';

/**
 * Stock › New stock transfer, laid out as on the web: from and to, the day, and the lines. It is saved as a draft, to be posted from
 * its page. Both shops have to be open to the person: the server takes no other transfer.
 */
export default function NewStockTransferScreen() {
  const isReadOnly = useReadOnlyPlan();
  const isOnline = useIsOnline();
  const { shops, shopId: workingShop } = useShopScope();
  const hasSerials = useSerialsOn();
  const refreshTransfers = useRefreshStockTransfers();

  const form = useCreateForm<TransferFormValues, StockTransferBody, StockTransfer>({
    form: 'stock-transfer-new',
    start: () => emptyTransfer(workingShop, companyToday()),
    isEmpty: isEmptyTransfer,
    send: postStockTransfer,
    route: (id) => `/stock-transfers/${id}` as Href,
    what: 'transfer',
    saved: (transfer) => (transfer ? `Transfer ${transfer.transferNumber} saved as a draft` : 'Transfer saved as a draft'),
    onSaved: refreshTransfers,
    names: { items: 'lines' },
    lines: { lines: TRANSFER_LINE_MARKS },
  });
  const { values, set, fillOver, locked } = form;
  const { fromShopId, toShopId, lines } = values;
  useShopOfForm({ shops, shopId: workingShop }, { current: fromShopId, isFresh: form.isFresh, locked }, (id) => fillOver({ fromShopId: id }));
  const isToLost = !locked && isLostShop(shops, toShopId);
  useEffect(() => {
    if (isToLost) fillOver({ toShopId: '', toStorageLocationId: '' });
  }, [isToLost, fillOver]);
  const fromPlaces = (useStorageLocations(fromShopId || undefined).data ?? []).filter(({ isActive }) => isActive);
  const toPlaces = (useStorageLocations(toShopId || undefined).data ?? []).filter(({ isActive }) => isActive);
  const offerUndo = useUndo(!locked);

  const plants = (without?: string) => shops.filter(({ id }) => id !== without).map(({ id, shopName }) => ({ value: id, label: shopName }));
  const placesOf = (places: typeof fromPlaces) => [{ value: '', label: 'Default' }, ...places.map(({ id, name, code }) => ({ value: id, label: name || code }))];
  const idOf = ({ productId }: TransferLineDraft) => productId;
  const changeLine = (productId: string, patch: Partial<TransferLineDraft>) => set((now) => ({ lines: now.lines.map((line) => (line.productId === productId ? { ...line, ...patch } : line)) }));
  function removeLine(line: TransferLineDraft, at: number) {
    set((now) => ({ lines: now.lines.filter(({ productId }) => productId !== line.productId) }));
    offerUndo('Line removed', () => set((now) => ({ lines: backAt(now.lines, line, at, idOf) })));
  }
  const add = (product: Product) =>
    set((now) => ({ lines: withProduct(now.lines, { productId: product.id, label: lineName(product), uom: product.uom, available: knownStock(product, now.fromShopId), serialised: hasSerials && Boolean(product.isSerialised) }) }));
  const save = () => form.submit(transferBody(values), transferProblems(values, companyToday()));

  // While an unfinished save is on the screen it is settled first, also by who has one shop left.
  if (shops.length === 1 && form.isFresh) {
    return (
      <PermissionGate permission="stock_transfer:create">
        <Screen><EmptyState icon="swap-horizontal-outline" title="You need a second shop" message="Stock moves between two shops that you may use, and you have one." /></Screen>
      </PermissionGate>
    );
  }

  const warning = transferWarning(values);
  const reason = isReadOnly ? READ_ONLY_MESSAGE : isOnline ? null : 'You’re offline. The transfer is kept on this phone until you’re connected.';
  return (
    <PermissionGate permission="stock_transfer:create">
      <FormPage form={form} hidesKeyboard foot={<>{warning && !locked ? <Muted>{warning}</Muted> : null}<SaveFooter {...form.foot} label="Save draft transfer" onSave={() => void save()} reason={reason} /></>}>
        <FormSection title="Transfer details" hint="Move stock between plants and storage locations.">
          <SelectField label="From plant" required placeholder="Select plant" {...form.field('fromShopId')} options={plants()} onChange={(id) => (id === fromShopId ? undefined : set((now) => sentFrom(now, id)))} />
          <SelectField label="From storage (optional)" placeholder="Any / default" {...form.field('fromStorageLocationId')} options={placesOf(fromPlaces)} disabled={!fromShopId || locked} />
          <Button label="Swap from / to" variant="secondary" icon="swap-vertical" size="sm" disabled={locked} onPress={() => set(swapped)} />
          <SelectField label="To plant" required placeholder="Select plant" {...form.field('toShopId')} options={plants(fromShopId)} onChange={(id) => set({ toShopId: id, toStorageLocationId: '' })} />
          <SelectField label="To storage (optional)" placeholder="Any / default" {...form.field('toStorageLocationId')} options={placesOf(toPlaces)} disabled={!toShopId || locked} />
          <DayField label="Transfer date" {...form.field('transferDate')} max={companyToday()} />
          <TextField label="Notes" multiline {...form.field('notes')} />
        </FormSection>

        <MarkedGroup error={form.field('lines').error}>
          <FormSection title={`Lines (${lines.length})`} hint={fromShopId ? undefined : 'Choose the from plant to add products.'}>
            {lines.map((line, index) => {
              const { productId, label, uom, quantity, available, serialised, serials = [] } = line;
              const errors = form.lineErrors('lines')(index);
              return (
                <Card key={productId}>
                  <LineHeader title={label} detail={available === null ? null : `Available: ${available} ${uom}`} onRemove={locked ? undefined : () => removeLine(line, index)} />
                  <Beside>
                    <TextField
                      label={uom ? `Quantity (${uom})` : 'Quantity'}
                      keyboardType="decimal-pad"
                      value={quantity}
                      onChange={(text) => changeLine(productId, { quantity: text })}
                      error={errors.quantity}
                      hint={available !== null && parseQuantity(quantity) > available ? `This phone shows ${available} to send.` : undefined}
                      disabled={locked}
                      accessibilityLabel={`Quantity of ${label}`}
                    />
                  </Beside>
                  {serialised ? (
                    <MarkedGroup error={errors.serialNumbers}>
                      <SerialLineButton label={label} quantity={quantity} mode="out" productId={productId} shopId={fromShopId || undefined} value={serials} onChange={(numbers) => changeLine(productId, { serials: numbers })} disabled={locked} />
                    </MarkedGroup>
                  ) : null}
                </Card>
              );
            })}
            {locked || !fromShopId ? null : <ProductPicker shopId={fromShopId} placeholder="Add a product: search by code or name" onPick={add} />}
          </FormSection>
        </MarkedGroup>
      </FormPage>
    </PermissionGate>
  );
}
