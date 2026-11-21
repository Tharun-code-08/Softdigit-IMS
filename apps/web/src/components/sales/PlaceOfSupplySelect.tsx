import { formatPlaceOfSupply, PLACE_OF_SUPPLY_STATES } from '@/lib/gst-states';
import { supplyTypeLabel, type GstSupplyType } from '@/lib/gst-supply-type';

/**
 * Where the goods go (the GST place of supply) and the GST it means. Left on the first option it follows
 * the customer: their GSTIN state, else the state in their address, else the shop's own.
 */
export function PlaceOfSupplySelect({
  value,
  automatic,
  supplyType,
  onChange,
  id = 'place-of-supply',
}: {
  /** The place of supply in effect (a GST state code), chosen or automatic. */
  value: string | null;
  /** True while it follows the customer. */
  automatic: boolean;
  supplyType: GstSupplyType;
  /** A state code, or '' to follow the customer again. */
  onChange: (code: string) => void;
  id?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="place-of-supply">
      <label htmlFor={id} className="font-medium text-foreground">
        Place of supply
      </label>
      <select
        id={id}
        className="h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm"
        value={automatic ? '' : (value ?? '')}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{automatic && value ? `${formatPlaceOfSupply(value)}, from the customer` : 'From the customer'}</option>
        {PLACE_OF_SUPPLY_STATES.map((s) => (
          <option key={s.code} value={s.code}>
            {s.name} ({s.code})
          </option>
        ))}
      </select>
      <span className="text-xs font-medium text-muted-foreground">{supplyTypeLabel(supplyType)}</span>
    </div>
  );
}
