import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { lastDayOfOldPart } from './old-deductions';
import type { PartFacts } from './pay-parts';

const pf: PartFacts = { name: 'PF', type: 'DEDUCTION', kind: 'OLD_STATUTORY', wageGroup: null };
const january = monthStart('2027-01');

describe('a typed PF, ESI, tax or advance deduction beside the new payroll', () => {
  it('ends on the day before the first month', () => {
    for (const from of ['2026-01-01', '2026-12-01', '2026-12-31']) expect(lastDayOfOldPart(pf, parseDay(from), january)).toEqual(parseDay('2026-12-31'));
  });

  it('cannot start in the first month or later', () => {
    for (const from of ['2027-01-01', '2027-03-15']) {
      expect(() => lastDayOfOldPart(pf, parseDay(from), january)).toThrow(expect.objectContaining({
        status: 409, response: { code: 'OLD_PART', message: '"PF" ends on 31 December 2026: from January 2027 on the new payroll takes PF, ESI, taxes and advances by itself.' },
      }));
    }
  });

  it('goes on without a first month, and so does every other part', () => {
    expect(lastDayOfOldPart(pf, january, null)).toBeNull();
    for (const kind of ['UNION', null] as const) expect(lastDayOfOldPart({ ...pf, kind }, january, january)).toBeNull();
  });
});
