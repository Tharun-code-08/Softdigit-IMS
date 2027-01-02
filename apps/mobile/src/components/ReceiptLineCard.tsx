import { Beside } from '@/components/Beside';
import { DetailField } from '@/components/DetailField';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { LineHeader } from '@/components/LineHeader';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { Button, Card } from '@/components/ui';
import type { StorageLocation } from '@/hooks/use-storage-locations';
import type { FieldErrors } from '@/lib/errors';
import { formatMoney } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { parseQuantity } from '@/lib/quantity';
import type { ReceiptLine } from '@/lib/receipt-form';

/** One line of a goods receipt: how much came, at which rate, and where it is put. */
export function ReceiptLineCard({ line, waiting = 0, shopId, places, placeHint, errors, disabled, onChange, onRemove, onSplit }: {
  line: ReceiptLine;
  /** So much of it waits on this phone in other receipts for the same order. It is not in what is still to come. */
  waiting?: number;
  shopId: string;
  /** The storage areas of the shop. The first is where everything goes that says nothing else. */
  places: readonly StorageLocation[];
  /** Why there is none to choose. */
  placeHint?: string;
  errors: FieldErrors;
  disabled: boolean;
  onChange: (patch: Partial<ReceiptLine>) => void;
  onRemove: () => void;
  /** A second line of the same product, for another batch. */
  onSplit: () => void;
}) {
  const { label, uom, quantity, purchaseRate, expiry, expiryDate, batchNumber, storageLocationId, remainingQty, serialised, serials = [] } = line;
  const value = (parseQuantity(quantity) || 0) * (Number(purchaseRate) || 0);
  return (
    <Card>
      <LineHeader title={label} detail={remainingQty === undefined ? null : `Still to come on the order: ${remainingQty}${waiting > 0 ? `. ${waiting} more wait${waiting === 1 ? 's' : ''} on this phone.` : ''}`} onRemove={disabled ? undefined : onRemove} />
      <Beside>
        <TextField label={uom ? `Received quantity (${uom})` : 'Received quantity'} keyboardType="decimal-pad" value={quantity} onChange={(text) => onChange({ quantity: text })} error={errors.quantity} disabled={disabled} accessibilityLabel={`Received quantity of ${label}`} />
        <TextField label="Purchase rate" keyboardType="decimal-pad" value={purchaseRate} onChange={(text) => onChange({ purchaseRate: text })} error={errors.purchaseRate} disabled={disabled} accessibilityLabel={`Purchase rate of ${label}`} />
      </Beside>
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
      <DetailField label="Total value" value={formatMoney(value)} />
      {disabled ? null : <Button label="Add another batch of this" variant="ghost" size="sm" onPress={onSplit} />}
    </Card>
  );
}
