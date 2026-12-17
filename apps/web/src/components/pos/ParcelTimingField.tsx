import { useEffect, useState } from 'react';
import { Clock } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { clockLabel, PARCEL_SLOTS, slotAt, slotById, slotTimes, type ParcelSlot } from '@/lib/parcel-timings';

const AUTO = 'auto';

/** The time now, refreshed every 15 seconds. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/**
 * The parcel timing of a sale: follows the clock until the cashier picks a slot. `manualId` is the picked slot, or
 * null to follow the clock; `onChange` reports the slot in use whenever it changes.
 */
export function ParcelTimingField({
  manualId,
  onManualChange,
  onChange,
}: {
  manualId: string | null;
  onManualChange: (id: string | null) => void;
  onChange: (slot: ParcelSlot) => void;
}) {
  const now = useNow();
  const auto = slotAt(now);
  const slot = slotById(manualId) ?? auto.slot;
  const minutesNow = now.getHours() * 60 + now.getMinutes();

  useEffect(() => {
    onChange(slot);
  }, [slot, onChange]);

  return (
    <div className="space-y-2" data-testid="pos-parcel-timing">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="pos-parcel-timing">Timing</Label>
        <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums" data-testid="pos-parcel-clock">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {clockLabel(minutesNow)}
        </span>
      </div>
      <select
        id="pos-parcel-timing"
        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
        value={manualId ?? AUTO}
        onChange={(event) => onManualChange(event.target.value === AUTO ? null : event.target.value)}
      >
        <option value={AUTO}>Automatic: {auto.slot.label} ({slotTimes(auto.slot)})</option>
        {PARCEL_SLOTS.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label} ({slotTimes(option)})
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground" data-testid="pos-parcel-status">
        {manualId
          ? `Picked by hand: ${slot.label}.`
          : auto.running
            ? `${slot.label} is on now, picked from the clock.`
            : `Between timings: the next one, ${slot.label} at ${clockLabel(slot.start)}, is picked.`}
      </p>
    </div>
  );
}
