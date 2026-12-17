/**
 * Parcel timings at the till: the meal or tea slot a sale is for. The till picks the slot from the clock (the one
 * running now, else the next one) and the cashier can change it.
 */
export type ParcelSlot = {
  id: string;
  label: string;
  /** Minutes after midnight, local time; the slot runs from start to end inclusive. */
  start: number;
  end: number;
};

const at = (hour: number, minute = 0) => hour * 60 + minute;

export const PARCEL_SLOTS: readonly ParcelSlot[] = [
  { id: 'early-tea', label: 'Early morning tea, bun, biscuit', start: at(3), end: at(3, 15) },
  { id: 'breakfast', label: 'Breakfast', start: at(5), end: at(6) },
  { id: 'morning-tea', label: 'Morning tea', start: at(9, 45), end: at(10) },
  { id: 'lunch', label: 'Lunch', start: at(12, 30), end: at(13, 30) },
  { id: 'afternoon-tea', label: 'Afternoon tea, snacks', start: at(14, 45), end: at(15) },
  { id: 'evening-tea', label: 'Evening tea', start: at(17, 45), end: at(18) },
  { id: 'dinner', label: 'Dinner', start: at(20), end: at(21) },
  { id: 'night-tea', label: 'Night tea', start: at(22), end: at(22, 15) },
];

/** 750 → "12:30 PM". */
export function clockLabel(minutes: number): string {
  const hour24 = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${hour24 < 12 ? 'AM' : 'PM'}`;
}

/** "12:30 PM – 1:30 PM". */
export function slotTimes(slot: ParcelSlot): string {
  return `${clockLabel(slot.start)} – ${clockLabel(slot.end)}`;
}

/** "Lunch (12:30 PM – 1:30 PM)", as kept on the sale and printed on the receipt. */
export function slotSummary(slot: ParcelSlot): string {
  return `${slot.label} (${slotTimes(slot)})`;
}

/**
 * The slot for a moment: the one running now, else the next one to start (after the last slot of the day, the first
 * one tomorrow). `running` says which.
 */
export function slotAt(date: Date): { slot: ParcelSlot; running: boolean } {
  const now = date.getHours() * 60 + date.getMinutes();
  const current = PARCEL_SLOTS.find((slot) => now >= slot.start && now <= slot.end);
  if (current) return { slot: current, running: true };
  return { slot: PARCEL_SLOTS.find((slot) => slot.start > now) ?? PARCEL_SLOTS[0], running: false };
}

export function slotById(id: string | null | undefined): ParcelSlot | null {
  return PARCEL_SLOTS.find((slot) => slot.id === id) ?? null;
}
