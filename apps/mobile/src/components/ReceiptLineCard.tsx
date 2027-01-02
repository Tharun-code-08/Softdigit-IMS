import { View } from 'react-native';
import { Beside } from '@/components/Beside';
import { DetailField } from '@/components/DetailField';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { Fold } from '@/components/kit/Fold';
import { useMarkedSpot } from '@/components/kit/MarkedSpots';
import { Words } from '@/components/kit/Parts';
import { LineHeader } from '@/components/LineHeader';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { Button, Card } from '@/components/ui';
import type { StorageLocation } from '@/hooks/use-storage-locations';
import type { FieldErrors } from '@/lib/errors';
import { formatDate, formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { boxWords, lineValue, neededBy, type ReceiptLine } from '@/lib/receipt-form';

/**
 * One line of a goods receipt: how much came, at which rate, and where it is put. Against an order it is counted up from nothing, so the number stands by itself
 * and the rest folds away.
 */
export function ReceiptLineCard({ line, entered, waiting = 0, isForOrder, shopId, places, placeHint, errors, looks, isLooked, disabled, onChange, onAllCame, onRemove, onSplit }: {
  line: ReceiptLine;
  /** Of the product, on all its lines. */
  entered: number;
  /** So much of it waits on this phone in other receipts for the same order. It is not in what is still to come. */
  waiting?: number;
  isForOrder: boolean;
  shopId: string;
  /** The storage areas of the shop. The first is where everything goes that says nothing else. */
  places: readonly StorageLocation[];
  /** Why there is none to choose. */
  placeHint?: string;
  errors: FieldErrors;
  /** Counts up each time the form goes to what is wrong. */
  looks: number;
  /** The page goes to this line. */
  isLooked: boolean;
  disabled: boolean;
  onChange: (patch: Partial<ReceiptLine>) => void;
  /** Left out where nobody knows how many are to come. */
  onAllCame?: () => void;
  /** Left out where nothing can be taken out. */
  onRemove?: () => void;
  /** A second line of the same product, for another batch. */
  onSplit: () => void;
}) {
  const { label, uom, quantity, purchaseRate, expiry, expiryDate, batchNumber, storageLocationId, remainingQty, serialised, serials = [] } = line;
  const spot = useMarkedSpot(isLooked);
  const waits = waiting > 0 ? `${waiting} more wait${waiting === 1 ? 's' : ''} on this phone.` : '';
  const count = remainingQty === undefined ? null : isForOrder ? [`${entered} of ${remainingQty} ${uom}`, waits].filter(Boolean).join('. ') : `Still to come on the order: ${remainingQty}`;
  const boxes = boxWords(line);

  const number = <TextField label={uom ? `Received quantity (${uom})` : 'Received quantity'} keyboardType="decimal-pad" value={quantity} onChange={(text) => onChange({ quantity: text })} error={errors.quantity} disabled={disabled} accessibilityLabel={`Received quantity of ${label}`} />;
  const rate = <TextField label="Purchase rate" keyboardType="decimal-pad" value={purchaseRate} onChange={(text) => onChange({ purchaseRate: text })} error={errors.purchaseRate} disabled={disabled} accessibilityLabel={`Purchase rate of ${label}`} />;
  const rest = (
    <>
      {expiry === 'NONE' ? null : (
        <DayField
          label={expiry === 'MANDATORY' ? 'Expiry date (needed to post)' : 'Expiry date (optional)'}
          value={expiryDate}
          onChange={(day) => onChange({ expiryDate: day })}
          min={companyToday()}
          isOptional={expiry !== 'MANDATORY'}
          error={errors.expiryDate}
          disabled={disabled}
        />
      )}
      <TextField label="Batch number" placeholder="Optional" autoCapitalize="characters" value={batchNumber} onChange={(text) => onChange({ batchNumber: text })} error={errors.batchNumber} disabled={disabled} accessibilityLabel={`Batch number of ${label}`} />
      <SelectField
        label="Storage area"
        required
        placeholder="Choose the storage area"
        value={storageLocationId || (places[0]?.id ?? '')}
        options={places.map(({ id, name, code }) => ({ value: id, label: name || code }))}
        onChange={(id) => onChange({ storageLocationId: id })}
        hint={placeHint}
        error={errors.storageLocationId}
        disabled={disabled}
      />
      {serialised ? (
        <MarkedGroup error={errors.serialNumbers}>
          <SerialLineButton label={label} quantity={quantity} mode="in" productId={line.productId} shopId={shopId || undefined} value={serials} onChange={(numbers) => onChange({ serials: numbers })} disabled={disabled} />
        </MarkedGroup>
      ) : null}
      {boxes ? <DetailField label="Received as" value={boxes} /> : null}
      <DetailField label="Total value" value={formatMoney(lineValue(line))} />
      {disabled ? null : <Button label="Add another batch of this" variant="ghost" size="sm" onPress={onSplit} />}
    </>
  );
  const head = <LineHeader title={label} detail={count} onRemove={disabled ? undefined : onRemove} />;
  if (!isForOrder) {
    return (
      <View ref={spot} collapsable={false}>
        <Card>
          {head}
          <Beside>
            {number}
            {rate}
          </Beside>
          {rest}
        </Card>
      </View>
    );
  }

  const needs = neededBy(line);
  const isWrongInside = Object.keys(errors).some((name) => name !== 'quantity');
  const place = places.find(({ id }) => id === storageLocationId);
  const summary = [purchaseRate.trim() ? `Rate ${formatMoney(Number(purchaseRate))}` : 'No rate', expiryDate ? `expires ${formatDate(expiryDate)}` : '', batchNumber, place ? place.name || place.code : ''].filter(Boolean).join(' · ');
  return (
    <View ref={spot} collapsable={false}>
      <Card>
        {head}
        {number}
        {disabled || !onAllCame ? null : <Button label="All came" variant="secondary" size="sm" onPress={onAllCame} accessibilityLabel={`All of ${label} came`} />}
        {boxes ? <Words tone="muted">{boxes}</Words> : null}
        {/* It opens by itself each time something in it is asked for: what is closed cannot be scrolled to. */}
        <Fold title="Rate, batch and storage area" summary={summary} statuses={needs ? [{ label: `Needed before posting: ${needs}`, tone: 'warning' }] : []} opens={isWrongInside ? `wrong ${looks}` : needs ? `needs ${isLooked ? looks : ''}` : false}>
          {rate}
          {rest}
        </Fold>
      </Card>
    </View>
  );
}
