import { parseDay } from '../pay-lines';
import { dueOfId } from './due-kinds';
import { takenBefore } from './due-rules';

it('only the half-year in which the new payroll began misses what was taken before', () => {
  const before = (id: string, firstMonth: string | null) => takenBefore(dueOfId(id)!, { firstMonth: firstMonth ? parseDay(firstMonth) : null });
  expect(before('PROFESSIONAL-2026-10', '2027-01-01')).toEqual(parseDay('2027-01-01'));
  // It began with the half-year itself, in the one before, or in the one after.
  for (const first of ['2026-10-01', '2026-09-01', '2027-04-01', null]) expect(before('PROFESSIONAL-2026-10', first)).toBeNull();
  for (const id of ['PF-2026-12', 'WELFARE-2026-12', 'INCOME-2026-12']) expect(before(id, '2027-01-01')).toBeNull();
});
