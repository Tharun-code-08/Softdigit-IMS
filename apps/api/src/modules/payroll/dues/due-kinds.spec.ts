import { parseDay } from '../pay-lines';
import { monthText } from '../pay-months';
import { DUE_KINDS, dueId, dueInHistory, dueOf, dueOfId, named, salaryMonthsOf } from './due-kinds';

it('the id of a due names what it is and the month, and nothing else is one', () => {
  expect(dueOfId('PF-2027-01')).toMatchObject({ kind: 'PF', period: parseDay('2027-01-01') });
  expect(['PROFESSIONAL-2026-10', 'WELFARE-2026-12', 'INCOME-2027-01'].map((id) => dueOfId(id)?.kind)).toEqual(['PROFESSIONAL_TAX', 'WELFARE_FUND', 'INCOME_TAX']);
  // A half-year begins in April or October.
  for (const id of ['PF-2027-13', 'pf-2027-01', 'INCOME_TAX-2027-01', 'PF-2027-01-01', 'PROFESSIONAL-2027-01', '']) expect(dueOfId(id)).toBeNull();
});

it('a line of the change history leads back to its due', () => {
  for (const kind of DUE_KINDS) {
    const due = dueOf(kind, parseDay('2027-04-20'));
    expect(dueOfId(dueId(due))).toEqual(due);
    expect(dueInHistory([...named(due), { field: 'amount', to: '100.00' }])).toEqual(due);
  }
  expect(dueInHistory([{ field: 'month', to: '2027-01' }])).toBeNull();
});

it('the months whose pay can hold something of a due', () => {
  const months = (id: string) => salaryMonthsOf(dueOfId(id)!).map(monthText);
  expect([months('PF-2027-01'), months('WELFARE-2026-12')]).toEqual([['2027-01'], ['2026-12']]);
  expect(months('PROFESSIONAL-2026-10')).toEqual(['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
  expect(months('INCOME-2027-01')).toEqual(['2026-12', '2027-01']);
});
