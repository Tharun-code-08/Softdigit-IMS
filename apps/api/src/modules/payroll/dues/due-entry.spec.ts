import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { parseDay } from '../pay-lines';
import { aloneText, type AtShop, chargeEntryOf, chargeOf, clearedBy, courseOf, entryOf, entryText, type Kept, standsAt, totalsOf } from './due-entry';
import { dueOfId } from './due-kinds';
import { type Charge, type DueFacts, type LoadedDues, NO_PARTS } from './due-rules';

const D = (amount: Prisma.Decimal.Value) => new Prisma.Decimal(amount);
const at = (shopId: string, amount: Prisma.Decimal.Value): AtShop => ({ shopId, amount: D(amount) });
const read = (amounts: readonly AtShop[]) => Object.fromEntries(amounts.map(({ shopId, amount }) => [shopId, amount.toFixed(2)]));

const charge = (amount: Prisma.Decimal.Value, isBooked = true): Charge => ({ isOwners: false, isBooked, amount: D(amount), shopId: 'A' });
/** January: PF of 9,000 at shop A and 4,476 at B. The entry of the run has 500 for the admin charge, at A. */
const january = (more: Partial<Parameters<typeof entryOf>[0]> = {}) => {
  const amounts = entryOf({ kind: 'PF', stands: { booked: [at('A', 9_000), at('B', 4_476)], notBooked: [] }, noPay: D(0), charges: [charge(500)], admin: D(500), paid: [], amount: D(13_976), interest: D(0), mainShop: 'A', ...more });
  return { amounts, total: amounts.reduce((sum, { amount }) => sum.plus(amount), D(0)).toFixed(2), lines: amounts.map(({ line, shopId, amount }) => [line, shopId, amount.toFixed(2)]) };
};
/** The same month: what the entry of the charge has to be. */
const settled = (more: Partial<Parameters<typeof chargeEntryOf>[0]> = {}, isWaiting = false) =>
  chargeEntryOf({ kind: 'PF', stands: { booked: [at('A', 9_000), at('B', 4_476)], notBooked: [] }, noPay: D(0), charges: [charge(500)], admin: D(500), paid: [], mainShop: 'A', ...more }, isWaiting).map(({ line, shopId, amount }) => [line, shopId, amount.toFixed(2)]);
const kept = ({ amounts }: ReturnType<typeof january>): Kept => amounts.map(({ line, shopId, amount }) => ({ line, shopId, amount: amount.toFixed(2) }));

describe('the entry of a paid due', () => {
  it('clears what each shop owes', () => {
    expect(january()).toMatchObject({ lines: [['PF', 'A', '9500.00'], ['PF', 'B', '4476.00']], total: '13976.00' });
  });

  it('has interest and fee as a cost of their own, and what goes to the bank is all of it', () => {
    expect(january({ interest: D(150) })).toMatchObject({ lines: [['PF', 'A', '9500.00'], ['PF', 'B', '4476.00'], ['DUES_CHARGES', 'A', '150.00']], total: '14126.00' });
    expect(january({ amount: D(0), interest: D(150) })).toMatchObject({ lines: [['DUES_CHARGES', 'A', '150.00']], total: '150.00' });
  });

  it('of a part goes by what is open at each shop, and the last one clears it to the paisa', () => {
    const first = january({ amount: D(5_000) });
    expect(first.lines).toEqual([['PF', 'A', '3398.68'], ['PF', 'B', '1601.32']]);
    const rest = [['PF', 'A', '6101.32'], ['PF', 'B', '2874.68']];
    expect(january({ amount: D(8_976), paid: [{ amount: D(5_000), kept: kept(first) }] }).lines).toEqual(rest);
    // The same after a payment that made no entry.
    expect(january({ amount: D(8_976), paid: [{ amount: D(5_000), kept: null }] }).lines).toEqual(rest);
  });

  it('leaves what the runs have too little or too much of the admin charge to an entry of its own', () => {
    // 132 more are due than the run has, so 14,108 are paid.
    const first = january({ admin: D(632), amount: D(14_108) });
    expect(first.lines).toEqual([['PF', 'A', '9632.00'], ['PF', 'B', '4476.00']]);
    const paid = [{ amount: D(14_108), kept: kept(first) }];
    expect(settled({ admin: D(632), paid })).toEqual([['EMPLOYER_PF', 'A', '132.00'], ['PF', 'A', '-132.00']]);
    // It rises to 700 later: 68 are still owed, and the entry has all of the 200.
    const more = january({ admin: D(700), amount: D(68), paid });
    expect(more.lines).toEqual([['PF', 'A', '68.00']]);
    for (const all of [paid, [...paid, { amount: D(68), kept: kept(more) }]]) expect(settled({ admin: D(700), paid: all })).toEqual([['EMPLOYER_PF', 'A', '200.00'], ['PF', 'A', '-200.00']]);
    // The other way round 632 stand, and 500 are due.
    const less = january({ charges: [charge(632)] });
    expect(less.lines).toEqual([['PF', 'A', '9500.00'], ['PF', 'B', '4476.00']]);
    expect(settled({ charges: [charge(632)], paid: [{ amount: D(13_976), kept: kept(less) }] })).toEqual([['EMPLOYER_PF', 'A', '-132.00'], ['PF', 'A', '132.00']]);
  });

  it('moves what is left at one shop to the one where it is missing, once all is paid, and leaves the rest where it is', () => {
    const paid = [{ amount: D(13_976), kept: kept(january()) }];
    // The run is approved again, and its charge stands at B now.
    const atB = { ...charge(500), shopId: 'B' };
    expect(settled({ paid })).toEqual([]);
    expect(settled({ charges: [atB], paid })).toEqual([['PF', 'B', '500.00'], ['PF', 'A', '-500.00']]);
    // Nobody is approved: nothing says where it belongs.
    expect(settled({ stands: { booked: [], notBooked: [] }, charges: [], admin: D(0), paid }, true)).toEqual([]);
    // Paid too much stays at the main shop.
    expect(settled({ stands: { booked: [at('A', 9_000)], notBooked: [] }, paid })).toEqual([['PF', 'A', '4476.00'], ['PF', 'B', '-4476.00']]);
  });

  it('counts a difference that an older server put into the payment itself', () => {
    // 500 and 500 were booked where 700 is due, and the payment took 300 back.
    const old: Kept = [{ line: 'PF', shopId: 'A', amount: '10000.00' }, { line: 'PF', shopId: 'B', amount: '4476.00' }, { line: 'EMPLOYER_PF', shopId: 'A', amount: '-300.00' }];
    const paid = [{ amount: D(14_176), kept: old }];
    expect(settled({ charges: [charge(500), charge(500)], admin: D(700), paid })).toEqual([]);
    // One of the runs is approved again with 200, or is not there any more.
    expect(settled({ charges: [charge(500), charge(200)], admin: D(700), paid })).toEqual([['EMPLOYER_PF', 'A', '300.00'], ['PF', 'A', '-300.00']]);
    expect(settled({ charges: [charge(500)], paid })).toEqual([['EMPLOYER_PF', 'A', '300.00'], ['PF', 'A', '-300.00']]);
    // With no run at all the cost is nothing again.
    expect(settled({ stands: { booked: [], notBooked: [] }, charges: [], admin: D(0), paid }, true)).toEqual([['EMPLOYER_PF', 'A', '300.00'], ['PF', 'A', '-300.00']]);
  });

  it('of the charge follows arrears that a later run brought and lost again', () => {
    // 100,000 with a charge of 500, and arrears of 40,000 that make it 700. Only the charge is looked at.
    const paid = [{ amount: D(700), kept: [{ line: 'PF' as const, shopId: 'A', amount: '700.00' }] }];
    const none = { stands: { booked: [], notBooked: [] }, paid };
    expect(settled({ ...none, admin: D(700) })).toEqual([['EMPLOYER_PF', 'A', '200.00'], ['PF', 'A', '-200.00']]);
    // Without the arrears 500 stay as cost, and 200 as paid too much.
    expect(settled(none)).toEqual([]);
  });

  it('without an entry clears what did not stand in the books, and not what a later run put there', () => {
    const before = [{ amount: D(13_976), kept: null }];
    const of = (more: number) => ({ stands: { booked: [at('B', more)], notBooked: [at('A', 9_000), at('B', 4_476)] }, charges: [charge(500, false)], paid: before, amount: D(more) });
    expect([2_000, 1_000].map((more) => january(of(more)).lines)).toEqual([[['PF', 'B', '2000.00']], [['PF', 'B', '1000.00']]]);
  });

  it('takes what a run without an entry carries for entered by hand, as far as it is due, and nothing more', () => {
    // 8,820 of shares, and twice 500 where 500 is due.
    const twice = { stands: { booked: [], notBooked: [at('A', 4_410), at('B', 4_410)] }, charges: [charge(500, false), charge(500, false)] };
    const { lines, amounts } = january({ ...twice, amount: D(9_320) });
    expect(lines).toEqual([['PF', 'A', '4910.00'], ['PF', 'B', '4410.00']]);
    expect(settled({ ...twice, paid: [{ amount: D(9_320), kept: amounts.map(({ line, shopId, amount }) => ({ line, shopId, amount: amount.toFixed(2) })) }] })).toEqual([]);
    // 24,500 and 500 were paid before the start. A later run brings 2,450 at B, and with it the charge is 550.
    const more = { stands: { booked: [at('B', 2_450)], notBooked: [at('A', 14_700), at('B', 9_800)] }, charges: [charge(500, false)], admin: D(550) };
    const before = { amount: D(25_000), kept: null };
    const now = january({ ...more, paid: [before], amount: D(2_500) });
    expect(now.lines).toEqual([['PF', 'B', '2450.00'], ['PF', 'A', '50.00']]);
    expect(settled({ ...more, paid: [before, { amount: D(2_500), kept: kept(now) }] })).toEqual([['EMPLOYER_PF', 'A', '50.00'], ['PF', 'A', '-50.00']]);
    expect(chargeOf(more.charges, D(550), [before], 'A')).toMatchObject({ notBooked: [{ shopId: 'A', amount: D(500) }], difference: D(50) });
  });

  it('leaves what is paid too much at the main shop', () => {
    expect(january({ amount: D(14_000) }).lines).toEqual([['PF', 'A', '9524.00'], ['PF', 'B', '4476.00']]);
    expect(january({ kind: 'ESI', stands: { booked: [], notBooked: [] }, charges: [], admin: D(0), amount: D(720) }).lines).toEqual([['ESI', 'A', '720.00']]);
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

describe('what is still open', () => {
  const read = ({ booked, notBooked, noPay, stays }: ReturnType<typeof courseOf>) => [booked, notBooked, noPay, ...stays].map(Number);
  const tax = (amount: number): Kept => [{ line: 'PROFESSIONAL_TAX', shopId: 'A', amount: `${amount}` }];

  it('of tax that no pay took is paid last, and is named at the payment that has it', () => {
    // 690 that a run took, and 690 that none took.
    const totals = { booked: D(690), notBooked: D(0), noPay: D(690) };
    expect(read(courseOf(totals, [], 'PROFESSIONAL_TAX'))).toEqual([690, 0, 690]);
    expect(read(courseOf(totals, [{ amount: D(1_380), kept: tax(1_380) }], 'PROFESSIONAL_TAX'))).toEqual([0, 0, 0, 690]);
    expect(read(courseOf(totals, [690, 400].map((amount) => ({ amount: D(amount), kept: tax(amount) })), 'PROFESSIONAL_TAX'))).toEqual([0, 0, 290, 0, 400]);
    // A later pay has taken it.
    expect(read(courseOf({ ...totals, booked: D(1_380), noPay: D(0) }, [{ amount: D(1_380), kept: tax(1_380) }], 'PROFESSIONAL_TAX'))).toEqual([0, 0, 0, 0]);
  });

  it('a payment without an entry takes first what does not stand in the books', () => {
    expect(read(courseOf({ booked: D(1_000), notBooked: D(13_976), noPay: D(0) }, [{ amount: D(13_976), kept: null }], 'PF'))).toEqual([1_000, 0, 0, 0]);
  });

  it('of a due is told by the run of each part', () => {
    const facts = (parts: object[]): DueFacts => ({
      due: dueOfId('PROFESSIONAL-2026-10')!, owners: new Set(), hasOwnersRun: false, isShown: true, approved: 'ALL', open: null, kept: null, waits: false,
      parts: { ...NO_PARTS(), pt: parts.map((part) => ({ employeeId: 'asha', isOwners: false, halfYear: parseDay('2026-10-01'), place: { id: 'p', name: 'Madurai' }, income: null, tax: D(690), isTaken: true, lateDay: null, ...part })) },
    });
    const loaded: LoadedDues = { law: PAY_LAW, pfSince: null, esiSince: null, firstMonth: null, hiddenSince: null, hidden: [], kindOfPlace: () => null, dues: new Map() };
    const totals = totalsOf(facts([{ payslipId: 's', isBooked: false, tax: D(690) }, { payslipId: 't', isBooked: true, tax: D(1_250) }, { isTaken: false, tax: D(300) }]), loaded, []);
    expect(Object.fromEntries(Object.entries(totals).map(([key, amount]) => [key, amount.toNumber()]))).toEqual({ booked: 1_250, notBooked: 690, noPay: 300 });
  });
});

it('names whose pay can be read from a payment', () => {
  const [asha, bala, chitra] = [['asha', 'Asha', ['B']], ['bala', 'Bala', ['A']], ['chitra', 'Chitra', ['A']]].map(([employeeId, name, shops]) => ({ employeeId: employeeId as string, name: name as string, shops: shops as string[] }));
  expect([aloneText([asha, asha]), aloneText([asha, bala, chitra]), aloneText([bala, chitra])]).toEqual(['It is for one person, so their pay can be worked out from it.', 'Asha is the only one of it in a shop, so that pay can be worked out from it.', null]);
  expect(aloneText([asha, bala])).toMatch(/^Asha and Bala are each the only one of it in a shop/);
});

it('says what was paid and for when, and nobody', () => {
  expect(['PF-2027-01', 'PROFESSIONAL-2026-10', 'WELFARE-2026-12', 'INCOME-2027-02'].map((id) => entryText(dueOfId(id)!))).toEqual([
    'PF for January 2027', 'Professional tax for the half-year from October 2026', 'Welfare fund for 2026', 'Income tax on pay paid in February 2027',
  ]);
});
