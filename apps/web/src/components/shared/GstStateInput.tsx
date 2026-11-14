import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { formatPlaceOfSupply, partyGstStateCode, PLACE_OF_SUPPLY_STATES } from '@/lib/gst-states';

/**
 * A free-text state field that suggests the GST state names and says which GST state the party is in:
 * its GSTIN's, else the state typed here. Sales to it are supplied there (CGST + SGST or IGST).
 */
export function GstStateInput({
  value,
  taxId,
  onChange,
  id,
}: {
  value: string;
  /** The party's GSTIN, which decides its GST state when it has one. */
  taxId?: string | null;
  onChange: (value: string) => void;
  id?: string;
}) {
  const listId = useId();
  const fromGstin = partyGstStateCode({ taxId, state: null });
  const state = fromGstin ?? partyGstStateCode({ state: value });
  return (
    <>
      <Input id={id} list={listId} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="address-level1" />
      <datalist id={listId}>
        {PLACE_OF_SUPPLY_STATES.map((s) => (
          <option key={s.code} value={s.name} />
        ))}
      </datalist>
      <p className="text-xs text-muted-foreground" data-testid="gst-state-hint">
        {state ? `GST state: ${formatPlaceOfSupply(state)}${fromGstin ? ' (from the GSTIN)' : ''}` : value.trim() ? 'Not a GST state name' : 'GST state: none'}
      </p>
    </>
  );
}
