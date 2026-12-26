import { parseDay } from '../pay-lines';
import { booked, slipOf } from './books.testing';
import { mustKnowText, problemText } from './books-text';

const day = parseDay('2027-01-31');

it.each([
  [{ code: 'NO_ACCOUNT', names: ['PF Payable'] }, 'No account in the books for PF Payable, or one that takes no entries. Choose it on Pay setup.'],
  [{ code: 'NO_ACCOUNT', names: ['PF Payable', 'Bonus', 'Union fee'] }, 'No account in the books for PF Payable, Bonus and Union fee, or one that takes no entries. Choose it on Pay setup.'],
  [{ code: 'PERIOD_CLOSED', day, period: 'January 2027', state: 'LOCKED' }, 'January 2027 is locked in the books, so nothing can be entered on 31 January 2027. Ask for the month to be opened in Accounting.'],
  [{ code: 'PERIOD_CLOSED', day, period: 'January 2027', state: 'CLOSED' }, 'January 2027 is closed for good in the books. Ask your accountant.'],
  [{ code: 'PERIOD_CLOSED', day, period: null, state: 'NONE' }, 'No financial year in the books holds 31 January 2027. Ask for it to be added in Accounting.'],
] as const)('says what stops an entry: %j', (problem, text) => {
  expect(problemText(problem.code === 'NO_ACCOUNT' ? { ...problem, names: [...problem.names] } : problem)).toBe(text);
});

describe('who approves has to know', () => {
  const NAMES: Record<string, string> = { a: 'Asha Rao', b: 'Bala Kumar', c: 'Chitra' };
  const at = (id: string, shopId: string) => slipOf(id, 100, [booked('BASIC', 100)], [0, 0], [{ shopId, days: 1 }]);
  const text = (ownerOnly: boolean, ...slips: ReturnType<typeof at>[]) => mustKnowText({ ownerOnly }, slips, (id) => NAMES[id]);
  const OWN = 'Your own run goes into the books too. Everybody who can open the books sees its totals, and later each payment on its own, but no name.';
  const ALONE = 'Everybody who can open the books sees that pay there, with PF, ESI and taxes, but without a name.';

  it('when the entry is the pay of one person', () => {
    const one = 'This entry is the pay of one person. Everybody who can open the books sees it, with PF, ESI and taxes, but without a name.';
    expect([text(false, at('a', 'A')), text(true, at('a', 'A')), text(false, at('a', 'A'), slipOf('b', 0, []))]).toEqual([one, one, one]);
  });

  it('when somebody is alone in a shop, by name', () => {
    expect(text(false, at('a', 'A'), at('b', 'B'), at('c', 'B'))).toBe(`Asha Rao is the only one of this run in a shop. ${ALONE}`);
    expect(text(false, at('a', 'A'), at('b', 'B'))).toBe(`Asha Rao and Bala Kumar are each the only one of this run in a shop. ${ALONE}`);
  });

  it('when it is the run of the Owner alone', () => {
    expect(text(true, at('a', 'A'), at('b', 'A'))).toBe(OWN);
    expect(text(true, at('a', 'A'), at('b', 'A'), at('c', 'B'))).toBe(`${OWN} Chitra is the only one of this run in a shop. ${ALONE}`);
  });

  it('else nothing', () => {
    expect([text(false, at('a', 'A'), at('b', 'A')), text(true), text(true, slipOf('b', 0, []))]).toEqual([null, null, null]);
  });
});
