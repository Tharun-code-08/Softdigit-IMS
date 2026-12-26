import { Prisma } from '@prisma/client';
import { type AtShop, clearedBy, entryOf, entryText, isNotThere, type Kept, piecesOf, standsAt } from './due-entry';
import { dueOfId } from './due-kinds';
import { NO_PARTS } from './due-rules';

const D = (amount: Prisma.Decimal.Value) => new Prisma.Decimal(amount);
const at = (shopId: string, amount: Prisma.Decimal.Value): AtShop => ({ shopId, amount: D(amount) });
const read = (amounts: readonly AtShop[]) => Object.fromEntries(amounts.map(({ shopId, amount }) => [shopId, amount.toFixed(2)]));

/** January: PF of 9,000 at shop A and 4,476 at B. The entry of the run has 500 for the admin charge, at A. */
const january = (more: Partial<Parameters<typeof entryOf>[0]> = {}) => {
  const amounts = entryOf({ kind: 'PF', stands: [at('A', 9_000), at('B', 4_476), at('A', 500)], admin: { due: D(500), stands: D(500), shopId: 'A' }, earlier: [], amount: D(13_976), charges: D(0), mainShop: 'A', ...more });
  return { amounts, total: amounts.reduce((sum, { amount }) => sum.plus(amount), D(0)).toFixed(2), lines: amounts.map(({ line, shopId, amount }) => [line, shopId, amount.toFixed(2)]) };
};
const kept = ({ amounts }: ReturnType<typeof january>): Kept => amounts.map(({ line, shopId, amount }) => ({ line, shopId, amount: amount.toFixed(2) }));

describe('the entry of a paid due', () => {
  it('clears what each shop owes', () => {
    expect(january()).toMatchObject({ lines: [['PF', 'A', '9500.00'], ['PF', 'B', '4476.00']], total: '13976.00' });
  });

  it('has interest and fee as a cost of their own, and what goes to the bank is all of it', () => {
    expect(january({ charges: D(150) })).toMatchObject({ lines: [['PF', 'A', '9500.00'], ['PF', 'B', '4476.00'], ['DUES_CHARGES', 'A', '150.00']], total: '14126.00' });
    expect(january({ amount: D(0), charges: D(150) })).toMatchObject({ lines: [['DUES_CHARGES', 'A', '150.00']], total: '150.00' });
  });

  it('of a part goes by what is open at each shop, and the last one clears it to the paisa', () => {
    const first = january({ amount: D(5_000) });
    expect(first.lines).toEqual([['PF', 'A', '3398.68'], ['PF', 'B', '1601.32']]);
    const rest = [['PF', 'A', '6101.32'], ['PF', 'B', '2874.68']];
    expect(january({ amount: D(8_976), earlier: [{ amount: D(5_000), kept: kept(first) }] }).lines).toEqual(rest);
    // The same after a payment that made no entry.
    expect(january({ amount: D(8_976), earlier: [{ amount: D(5_000), kept: null }] }).lines).toEqual(rest);
  });

  it('brings in what the runs have too little of the admin charge, once', () => {
    // 132 more, so 14,108 are paid: 9,632 less the 132 at A.
    const first = january({ admin: { due: D(632), stands: D(500), shopId: 'A' }, amount: D(14_108) });
    expect(first).toMatchObject({ lines: [['PF', 'A', '9500.00'], ['PF', 'B', '4476.00'], ['EMPLOYER_PF', 'A', '132.00']], total: '14108.00' });
    const earlier = [{ amount: D(14_108), kept: kept(first) }];
    // It rises to 700 later, and these 68 are all that is still owed: a cost, and nothing on the other account.
    expect(january({ admin: { due: D(700), stands: D(500), shopId: 'A' }, amount: D(68), earlier }).lines).toEqual([['EMPLOYER_PF', 'A', '68.00']]);
    expect(january({ admin: { due: D(632), stands: D(500), shopId: 'A' }, amount: D(0), charges: D(10), earlier }).lines).toEqual([['DUES_CHARGES', 'A', '10.00']]);
  });

  it('takes back what the runs have too much of the admin charge', () => {
    const stands = [at('A', 9_000), at('B', 4_476), at('A', 632)];
    expect(january({ stands, admin: { due: D(500), stands: D(632), shopId: 'A' } })).toMatchObject({ lines: [['PF', 'A', '9632.00'], ['PF', 'B', '4476.00'], ['EMPLOYER_PF', 'A', '-132.00']], total: '13976.00' });
  });

  it('leaves what is paid too much at the main shop', () => {
    expect(january({ amount: D(14_000) }).lines).toEqual([['PF', 'A', '9524.00'], ['PF', 'B', '4476.00']]);
    expect(january({ kind: 'ESI', stands: [], admin: { due: D(0), stands: D(0), shopId: 'A' }, amount: D(720) }).lines).toEqual([['ESI', 'A', '720.00']]);
  });

  it('takes nothing from a shop where too much was paid while only a part is paid', () => {
    expect(read(clearedBy(new Map([['A', D(-100)], ['B', D(600)]]), D(200), 'A'))).toEqual({ B: '200.00' });
    expect(read(clearedBy(new Map([['A', D(-100)], ['B', D(600)]]), D(500), 'A'))).toEqual({ A: '-100.00', B: '600.00' });
  });
});

describe('what a payslip has at each shop', () => {
  const [days, credited] = [[{ shopId: 'A', days: 10 }, { shopId: 'B', days: 21 }], [at('A', 32.26), at('B', 67.75)]];
  const all = [{ id: 'PF-2026-12', amount: D(33.33) }, { id: 'PF-2027-01', amount: D(66.68) }];
  it('is split by the days for an older due, and the newest takes the rest', () => {
    expect(all.map(({ id }) => read(standsAt(credited, days, all, id)))).toEqual([{ A: '10.75', B: '22.58' }, { A: '21.51', B: '45.17' }]);
  });
  it('is as the entry has it when it is for one due, and nothing for another one', () => {
    expect(read(standsAt(credited, days, [{ id: 'PF-2027-01', amount: D(100.01) }], 'PF-2027-01'))).toEqual({ A: '32.26', B: '67.75' });
    expect(standsAt(credited, days, all, 'PF-2027-02')).toEqual([]);
  });
});

it('a due that no run has in the books is named, and tax that no pay took is no run', () => {
  const tax = (more: object) => ({ due: dueOfId('PROFESSIONAL-2026-10')!, parts: { ...NO_PARTS(), pt: [{ employeeId: 'asha', isOwners: false, halfYear: new Date(), place: { id: 'p', name: 'Madurai' }, income: null, tax: D(690), isTaken: true, lateDay: null, ...more }] } });
  expect([{ payslipId: 's', isBooked: false }, { payslipId: 's', isBooked: true }, {}].map((more) => isNotThere(false, tax(more)))).toEqual([true, false, false]);
  expect(piecesOf('PROFESSIONAL_TAX', tax({ payslipId: 's', isBooked: true }).parts)).toEqual([{ payslipId: 's', isBooked: true, amount: D(690) }]);
  // Of a charge that only the Owner knows others hear nothing.
  const charge = { due: dueOfId('PF-2027-01')!, parts: NO_PARTS(), adminNotBooked: 'OWNER' as const };
  expect([isNotThere(true, charge), isNotThere(false, charge)]).toEqual([true, false]);
});

it('says what was paid and for when, and nobody', () => {
  expect(['PF-2027-01', 'PROFESSIONAL-2026-10', 'WELFARE-2026-12', 'INCOME-2027-02'].map((id) => entryText(dueOfId(id)!))).toEqual([
    'PF for January 2027', 'Professional tax for the half-year from October 2026', 'Welfare fund for 2026', 'Income tax on pay paid in February 2027',
  ]);
});
