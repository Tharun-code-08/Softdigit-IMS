import { describe, expect, it } from 'vitest';
import type { ClosingStatus } from '@/hooks/use-store-closing';
import { closingHint, countedText, dayToShow, openingHint, sentBackFor, startedToday } from './closing-rules';

const day = (id: string, closingDate: string, status: ClosingStatus = 'COMPLETED') => ({ id, closingDate: `${closingDate}T00:00:00.000Z`, status });
const today = '2027-01-02';

describe('the day that is shown', () => {
  const yesterday = day('y', '2027-01-01', 'PENDING_APPROVAL');
  const now = day('t', today, 'DRAFT');

  it('is today’s, also when it is done', () => {
    expect(dayToShow([now, yesterday], { today })?.id).toBe('t');
    expect(dayToShow([day('t', today), yesterday], { today })?.id).toBe('t');
  });

  it('is the newest that is not done with while today has not been started', () => {
    expect(dayToShow([yesterday, day('b', '2026-12-31', 'DRAFT')], { today })?.id).toBe('y');
    expect(dayToShow([day('a', '2027-01-01')], { today })).toBeNull();
  });

  it('is the one that was asked for, as long as the shop has it', () => {
    expect(dayToShow([now, yesterday], { asked: 'y', today })?.id).toBe('y');
    expect(dayToShow([now, yesterday], { asked: 'of another shop', today })?.id).toBe('t');
  });

  it('leaves today to be started also while an earlier day waits', () => {
    expect(startedToday([yesterday], today)).toBeNull();
    expect(startedToday([now, yesterday], today)?.id).toBe('t');
  });
});

describe('the cash at opening, left empty', () => {
  const counted = (closingDate: string, actualCash: string | null, status: ClosingStatus = 'COMPLETED') => ({ ...day(closingDate, closingDate, status), actualCash });
  const closed = [counted('2026-12-31', '1500.00'), counted('2026-12-30', '900.00')];

  it('is what was counted on the last day that is closed', () => {
    expect(openingHint(closed, today)).toBe('Left empty, it is the ₹1,500.00 that was counted on 31 Dec 2026.');
  });

  it('is not the count of yesterday while that day still waits', () => {
    expect(openingHint([counted('2027-01-01', '700.00', 'PENDING_APPROVAL'), ...closed], today)).toContain('₹1,500.00 that was counted on 31 Dec 2026');
  });

  it('is none while no day is closed with a count', () => {
    const none = 'Left empty, it starts with none.';
    expect([openingHint([], today), openingHint([counted('2027-01-01', '700.00', 'APPROVED'), counted('2026-12-31', null)], today)]).toEqual([none, none]);
  });
});

describe('what is said of a day', () => {
  const me = { id: 'me', mayWrite: true };
  const shifts = [{ status: 'OPEN' }, { status: 'CLOSED' }, { status: 'OPEN' }];

  it('names the open shifts while the cash cannot be counted, and only then', () => {
    expect(closingHint({ status: 'DRAFT', submittedById: null, shifts }, me)).toBe('Close the open till shifts first.');
    expect(closingHint({ status: 'REJECTED', submittedById: 'me', shifts: shifts.slice(0, 2) }, me)).toBe('Close the open till shift first.');
    expect(closingHint({ status: 'DRAFT', submittedById: null, shifts: [{ status: 'CLOSED' }] }, me)).toBeNull();
    expect(closingHint({ status: 'COMPLETED', submittedById: 'asha', shifts }, me)).toBeNull();
    expect(closingHint({ status: 'DRAFT', submittedById: null, shifts }, { id: 'me', mayWrite: false })).toBeNull();
  });

  it('tells whoever counted that somebody else approves', () => {
    expect(closingHint({ status: 'PENDING_APPROVAL', submittedById: 'me', shifts: [] }, me)).toMatch(/someone else approves/);
    expect(closingHint({ status: 'PENDING_APPROVAL', submittedById: 'asha', shifts: [] }, me)).toBeNull();
  });

  it('gives the reason it was sent back for only until it is counted again', () => {
    const reason = { rejectionReason: 'Count the coins' };
    expect(sentBackFor({ status: 'REJECTED', ...reason })).toBe('Count the coins');
    expect(sentBackFor({ status: 'REJECTED', rejectionReason: null })).toBe('');
    expect([sentBackFor({ status: 'PENDING_APPROVAL', ...reason }), sentBackFor({ status: 'COMPLETED', ...reason })]).toEqual([null, null]);
  });

  it('has the count with what it was over or short', () => {
    expect(countedText({ actualCash: '500', variance: '0' }, 'Open')).toBe('Counted ₹500.00 · matched');
    expect(countedText({ actualCash: 495, variance: '-5.00' }, 'Open')).toBe('Counted ₹495.00 · short ₹5.00');
    expect(countedText({ actualCash: null, variance: '0' }, 'Open')).toBe('Open');
  });
});
