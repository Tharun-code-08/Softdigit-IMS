import { describe, expect, it } from 'vitest';
import { PARCEL_SLOTS, slotAt, slotSummary } from './parcel-timings';

const at = (hour: number, minute = 0) => new Date(2026, 11, 17, hour, minute);

describe('parcel timings', () => {
  it('has the eight timings from the board, in English, with lunch at 12:30 PM – 1:30 PM', () => {
    expect(PARCEL_SLOTS.map(slotSummary)).toEqual([
      'Early morning tea, bun, biscuit (3:00 AM – 3:15 AM)',
      'Breakfast (5:00 AM – 6:00 AM)',
      'Morning tea (9:45 AM – 10:00 AM)',
      'Lunch (12:30 PM – 1:30 PM)',
      'Afternoon tea, snacks (2:45 PM – 3:00 PM)',
      'Evening tea (5:45 PM – 6:00 PM)',
      'Dinner (8:00 PM – 9:00 PM)',
      'Night tea (10:00 PM – 10:15 PM)',
    ]);
  });

  it('picks the timing running now, ends included', () => {
    expect(slotAt(at(12, 30))).toEqual({ slot: expect.objectContaining({ id: 'lunch' }), running: true });
    expect(slotAt(at(13, 30))).toEqual({ slot: expect.objectContaining({ id: 'lunch' }), running: true });
    expect(slotAt(at(5, 40)).slot.id).toBe('breakfast');
  });

  it('between timings, picks the next one; after the last, the first of tomorrow', () => {
    expect(slotAt(at(12, 0))).toEqual({ slot: expect.objectContaining({ id: 'lunch' }), running: false });
    expect(slotAt(at(13, 31)).slot.id).toBe('afternoon-tea');
    expect(slotAt(at(23, 0)).slot.id).toBe('early-tea');
    expect(slotAt(at(0, 5)).slot.id).toBe('early-tea');
  });
});
