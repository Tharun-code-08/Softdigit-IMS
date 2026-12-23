import { cn } from '@/lib/cn';
import { formatPlaceOfSupply, PLACE_OF_SUPPLY_STATES } from '@/lib/gst-states';
import { supplyTypeLabel, type GstSupplyType } from '@/lib/gst-supply-type';
import { ChoiceSelect } from '@/components/shared/choice-select';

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
  className,
}: {
  /** The place of supply in effect (a GST state code), chosen or automatic. */
  value: string | null;
  /** True while it follows the customer. */
  automatic: boolean;
  supplyType: GstSupplyType;
  /** A state code, or '' to follow the customer again. */
  onChange: (code: string) => void;
  id?: string;
  /** Extra classes on the wrapper, e.g. a form-rows size such as fr-md. */
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2 text-sm max-md:flex-col max-md:items-stretch max-md:gap-1', className)} data-testid="place-of-supply">
      <label htmlFor={id} className="font-medium text-foreground">
        Place of supply
      </label>
      <ChoiceSelect
        id={id}
        className="max-w-full sm:w-80"
        search="states"
        value={automatic ? '' : (value ?? '')}
        onValueChange={onChange}
        emptyLabel={automatic && value ? `${formatPlaceOfSupply(value)}, from the customer` : 'From the customer'}
        options={PLACE_OF_SUPPLY_STATES.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }))}
      />
      <span className="text-xs font-medium text-muted-foreground">{supplyTypeLabel(supplyType)}</span>
    </div>
  );
}
