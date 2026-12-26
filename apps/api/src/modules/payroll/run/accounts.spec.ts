import type { AccountLine } from '../../employees/bank-accounts';
import { parseDay } from '../pay-lines';
import { accountsOn, newAccounts, type Reviewed } from './accounts';

const sealed = { hint: '2222', kekId: 'k1', wrappedKey: 'wrapped', ciphertext: 'sealed' };
/** An account. `from`: null for the one that was in the record before accounts had a first day. */
const line = (id: string, from: string | null, entered: string, more: Partial<AccountLine> = {}): AccountLine =>
  ({ id, way: 'BANK', validFrom: from ? parseDay(from) : null, holder: 'Asha', ifsc: null, upiId: null, sealed, applied: true, enteredAt: new Date(`${entered}T09:30:00Z`), ...more });
const upi = (id: string, from: string | null, entered: string, upiId: string | null = 'asha@bank') => line(id, from, entered, { way: 'UPI', holder: null, sealed: null, upiId });
const old = line('old', null, '2026-12-25');

const reviewed = (on: string, due: string): Reviewed => ({ at: new Date(`${on}T12:00:00Z`), on: parseDay(on), due: parseDay(due) });
const [december, january, february] = [reviewed('2027-01-03', '2027-01-05'), reviewed('2027-02-02', '2027-02-05'), reviewed('2027-03-02', '2027-03-05')];
const namesOf = (lines: AccountLine[]) => lines.map(({ id }) => id);

describe('the accounts of a day', () => {
  const on = (...lines: AccountLine[]) => namesOf(accountsOn(lines, parseDay('2027-02-05')));

  it('are the bank account, and then the UPI ID', () => expect(on(upi('upi', null, '2026-12-25'), old)).toEqual(['old', 'upi']));

  it('are none when a line says so, or has only a name', () => {
    expect(on(old, line('ended', '2027-02-01', '2027-01-20', { sealed: null, holder: null }))).toEqual([]);
    expect(on(line('name', null, '2026-12-25', { sealed: null }))).toEqual([]);
  });
});

describe('an account that the last review was not about', () => {
  /** In the runs of January, February and March, each with the review of the month before. */
  const inThreeRuns = (...lines: AccountLine[]) =>
    ([[december, '2027-02-05'], [january, '2027-03-05'], [february, '2027-04-05']] as const).map(([before, day]) => namesOf(newAccounts(lines, before, parseDay(day))));

  it('is new in the first run that pays to it, also when it was entered long before', () => {
    expect(inThreeRuns(old, line('new', '2027-02-10', '2027-01-20'))).toEqual([[], ['new'], []]);
  });

  it('is new in the next run when it was entered after the review, also for a day before the pay was due', () => {
    expect(inThreeRuns(old, line('new', '2027-02-03', '2027-02-03'))).toEqual([['new'], ['new'], []]);
  });

  it('is looked for in each way', () => {
    expect(inThreeRuns(old, upi('upi', '2027-02-10', '2027-01-20'))).toEqual([[], ['upi'], []]);
    expect(inThreeRuns(old, line('new', '2027-02-10', '2027-01-20'), upi('upi', '2027-02-10', '2027-01-20'))).toEqual([[], ['new', 'upi'], []]);
  });

  it('is never the one of before, whenever the server took it over, and never a line that says there is none', () => {
    expect(inThreeRuns(line('old', null, '2027-02-20'))).toEqual([[], [], []]);
    expect(inThreeRuns(old, line('ended', '2027-02-10', '2027-01-20', { sealed: null }))).toEqual([[], [], []]);
  });
});
