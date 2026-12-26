import { formatDay, parseDay } from '../payroll/pay-lines';
import { closedSentence, openDaysOf } from './month-lock';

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

it('says what to do about a closed day', () => {
  expect(closedSentence({ month: '2026-12-01', isPaid: false })).toBe('December 2026 is closed. Open the month again first, under Month close.');
  expect(closedSentence({ month: '2026-12-01', isPaid: true })).toBe('December 2026 is closed and paid. Change the paid day under Month close instead.');
});
