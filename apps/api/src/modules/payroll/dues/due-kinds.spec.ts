import { parseDay } from '../pay-lines';
import { dueId, dueInHistory, dueOf, dueOfId, named } from './due-kinds';

it('the id of a due names what it is and the month, and nothing else is one', () => {
  expect(dueOfId('PF-2027-01')).toMatchObject({ kind: 'PF', period: parseDay('2027-01-01') });
  for (const id of ['PF-2027-13', 'pf-2027-01', 'INCOME_TAX-2027-01', 'PF-2027-01-01', '']) expect(dueOfId(id)).toBeNull();
});

it('a line of the change history leads back to its due', () => {
  const due = dueOf('ESI', parseDay('2027-01-20'));
  expect([dueId(due), dueInHistory([...named(due), { field: 'amount', to: '100.00' }])]).toEqual(['ESI-2027-01', due]);
  expect(dueInHistory([{ field: 'month', to: '2027-01' }])).toBeNull();
});
