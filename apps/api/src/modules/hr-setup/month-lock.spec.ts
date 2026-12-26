import { formatDay, parseDay } from '../payroll/pay-lines';
import { closedSentence, isMonthDone, openDaysOf } from './month-lock';

const TODAY = parseDay('2027-03-10');
const open = (closeFrom: string | null, locked: string[] | null = null) => {
  const { open: first, payFrom } = openDaysOf({ closeFrom, locked }, TODAY);
  return [formatDay(first), formatDay(payFrom)];
};

describe('the first day that can still change', () => {
  it('is the first of last month for a company that does not close its months', () => {
    expect(open(null)).toEqual(['2027-02-01', '2027-02-01']);
  });

  it('is earlier while an older month waits to be closed: otherwise it could never be put right', () => {
    expect(open('2026-12-01')).toEqual(['2026-12-01', '2026-12-01']);
    expect(open('2026-12-01', ['2026-12-01'])).toEqual(['2027-01-01', '2027-01-01']);
  });

  it('is never later than the first of last month, but unpaid leave is paid only after the closed months', () => {
    expect(open('2026-12-01', ['2027-01-01', '2026-12-01', '2027-02-01'])).toEqual(['2027-02-01', '2027-03-01']);
    expect(open('2027-04-01')).toEqual(['2027-02-01', '2027-02-01']);
  });
});

describe('a month whose days are done with', () => {
  const done = (closeFrom: string | null, locked: string[] | null, month: string) => isMonthDone({ closeFrom, locked }, parseDay(month), TODAY);
  it('is closed, or lies before the first one that is closed', () => {
    expect([done('2026-12-01', ['2026-12-01'], '2026-12-01'), done('2026-12-01', null, '2026-12-01'), done('2027-01-01', null, '2026-12-01')]).toEqual([true, false, true]);
  });
  it('can no longer change, where nobody closes months', () => {
    expect([done(null, null, '2027-01-01'), done(null, null, '2027-02-01')]).toEqual([true, false]);
  });
});

it('says what to do about a closed day', () => {
  expect(closedSentence({ month: '2026-12-01', isPaid: false })).toBe('December 2026 is closed. Open the month again first, under Month close.');
  expect(closedSentence({ month: '2026-12-01', isPaid: true })).toBe('December 2026 is closed and paid. Change the paid day under Month close instead.');
  expect(closedSentence({ month: '2026-12-01', isPaid: true, isPaidToOthers: true })).toBe('December 2026 is closed and paid. Change the paid day under Month close instead.');
  expect(closedSentence({ month: '2026-12-01', isPaid: false, isPaidToOthers: true })).toBe('December 2026 is closed, and paid to others already, so it stays closed. Once this person is paid for it too, the day can be changed under Month close.');
  // Everybody who was paid is hidden.
  expect(closedSentence({ month: '2026-12-01', isPaid: true, onlyOwnerKnows: true })).toBe('December 2026 is closed. Only the Owner can open this month again now.');
  expect(closedSentence({ month: '2026-12-01', isPaid: false, onlyOwnerKnows: true })).toBe('December 2026 is closed. Open the month again first, under Month close.');
});
