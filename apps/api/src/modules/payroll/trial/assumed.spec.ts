import { Prisma } from '@prisma/client';
import { entry } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { amountOf, CHENNAI, COMPANY, IN_BOTH, january, MADURAI, november, numberOf, personWith, REGISTERED, shopIn, shopsIn } from '../month/month.testing';
import { type MonthPerson, type PersonMonth, personMonth } from '../month/person-month';
import { esiProposal, pfProposal, type Proposal } from '../statutory/covers';
import { assumed, companyNotes, type Propose } from './assumed';

type Proposed = ReturnType<Propose>;
const NOTHING: Proposed = { pf: null, esi: null };
const proposal = <K>(cover: K | null, until: string | null = null): Proposal<K> => ({ cover, until: until ? parseDay(until) : null, why: 'x' });
const basic = entry('basic', 18_000, '2026-01-01');
const [SALARY, PARTS_PAGE] = ['/hr/employees/asha?tab=salary', '/hr/payroll/components'];

function tryOut(person: MonthPerson, company = COMPANY, proposed: Proposed | Propose = NOTHING, tellsFacts = true, month = november) {
  const { said, ...rest } = assumed(person, company, month, typeof proposed === 'function' ? proposed : () => proposed, tellsFacts);
  const result = personMonth(rest.person, rest.company, month);
  return { said, result, lines: result && 'lines' in result ? result.lines.map(({ name, amount }) => `${name} ${amount.toFixed(2)}`) : null };
}

describe('what a month on trial does with what is still open', () => {
  it('a deduction of the payroll of before is left out without a word, from the pay and from what is typed', () => {
    const { said, lines } = tryOut(personWith([basic, entry('pf', 1_800, '2026-01-01')], [amountOf('DEDUCTION', 100, 'pf')]));
    expect(said).toEqual([]);
    expect(lines).toEqual(['Basic pay 18000.00']);
  });

  it('an earning without a kind counts in full', () => {
    const { said, result, lines } = tryOut(personWith([basic, entry('special', 2_000, '2026-01-01')], [], IN_BOTH), REGISTERED);
    expect(said).toEqual([{ code: 'PART_NOT_SET', text: 'Special pay has no kind yet. Here it counts in full for PF and ESI.', link: PARTS_PAGE }]);
    // 12% of 20,000 and 0.75% of it.
    expect(lines).toEqual(['Basic pay 18000.00', 'Special pay 2000.00', 'PF 2400.00', 'ESI 150.00']);
    expect((result as PersonMonth).notes).toEqual([]);
  });

  it('and with that kind the server proposes PF and ESI, which nobody has decided yet', () => {
    const entries = [entry('basic', 12_000, '2026-01-01'), entry('special', 3_000, '2026-01-01')];
    const person = personWith(entries);
    const { parts: _parts, ...company } = REGISTERED;
    const member = { ...person, dateOfBirth: null, disabilityFrom: null, entries, pf: [], esi: [] };
    const propose: Propose = (parts) => ({ pf: pfProposal(member, { ...company, parts }, november.start), esi: esiProposal(member, { ...company, parts }, november.start) });
    // With the parts as they are nobody can say it.
    expect(propose(REGISTERED.parts)).toMatchObject({ pf: { cover: null }, esi: { cover: null } });
    const { said, lines } = tryOut(person, REGISTERED, propose);
    expect(said.map(({ text }) => text)).toEqual([
      'Special pay has no kind yet. Here it counts in full for PF and ESI.', 'Not decided yet. Worked out in PF and in the pension scheme, as proposed.', 'Not decided yet. Worked out in ESI, as proposed.',
    ]);
    // 12% and 0.75% of 15,000, the second one up to the next rupee: 13,087.00 is left.
    expect(lines).toEqual(['Basic pay 12000.00', 'Special pay 3000.00', 'PF 1800.00', 'ESI 113.00']);
  });

  it('so does one that is only typed for the month', () => {
    const { said, lines } = tryOut(personWith([basic], [amountOf('EARNING', 500, 'special')]));
    expect(said.map(({ code }) => code)).toEqual(['PART_NOT_SET']);
    expect(lines).toEqual(['Basic pay 18000.00', 'Special pay 500.00']);
  });

  it('a deduction without a kind is left out, and one per hour too', () => {
    const parts = new Map([...COMPANY.parts].map(([id, part]) => [id, id === 'damage' ? { ...part, kind: null } : part]));
    const { said, lines } = tryOut(personWith([basic, entry('damage', 100, '2026-01-01'), entry('union', 1, '2026-01-01', { payType: 'HOURLY' })]), { ...COMPANY, parts });
    expect(said).toEqual([
      { code: 'PART_NOT_SET', text: 'Damage has no kind yet, so it is left out here.', link: PARTS_PAGE },
      { code: 'HOURLY_DEDUCTION', text: 'Union fee is typed per hour, so it is left out here.', link: SALARY },
    ]);
    expect(lines).toEqual(['Basic pay 18000.00']);
  });

  it.each([
    ['PF_AND_PENSION', 'IN', 'in PF and in the pension scheme, as proposed', 'in ESI, as proposed', ['PF 2160.00', 'ESI 135.00']],
    ['PF_ONLY', 'UNTIL_PERIOD_END', 'in PF, without the pension scheme, as proposed', 'in ESI, as proposed', ['PF 2160.00', 'ESI 135.00']],
    ['OUT', 'OUT', 'without PF, as proposed', 'without ESI, as proposed', []],
    [null, null, 'without PF', 'without ESI', []],
  ] as const)('PF and ESI that nobody has decided are taken as proposed: %s and %s', (pf, esi, pfWay, esiWay, taken) => {
    const { said, lines } = tryOut(personWith([basic]), REGISTERED, { pf: proposal(pf), esi: proposal(esi, esi === 'UNTIL_PERIOD_END' ? '2027-03-31' : null) });
    expect(said).toEqual([pfWay, esiWay].map((way) => ({ code: 'NOT_DECIDED', text: `Not decided yet. Worked out ${way}.`, link: SALARY })));
    expect(lines).toEqual(['Basic pay 18000.00', ...taken]);
  });

  it('what is decided stays, whatever is proposed', () => {
    const { said, lines } = tryOut(personWith([basic], [], IN_BOTH), REGISTERED, { pf: proposal('OUT'), esi: proposal('OUT') });
    expect(said).toEqual([]);
    expect(lines).toEqual(['Basic pay 18000.00', 'PF 2160.00', 'ESI 135.00']);
  });

  it('whoever may not know the facts hears the same, whether one of them is open or both', () => {
    const both = tryOut(personWith([basic]), REGISTERED, NOTHING, false).said;
    expect(both).toEqual([{ code: 'NOT_DECIDED', text: 'Something about Asha Rao is not decided yet. The Owner and HR see what it is.', link: SALARY }]);
    expect(tryOut(personWith([basic], [], { esiCovers: IN_BOTH.esiCovers }), REGISTERED, NOTHING, false).said).toEqual(both);
  });

  describe('with professional tax', () => {
    /** Asha with 18,000, whose January is the first month. With `last`, what she was paid in the tax year before. */
    const taxed = (place: typeof MADURAI | null, last: number | null, tellsFacts = true) => {
      const amount = (value: number) => new Prisma.Decimal(value);
      const totals = { firstMonth: monthStart('2027-01'), pay: amount(162_000), payWithoutBonus: amount(162_000), lastYearPay: last === null ? null : amount(last), ptFirstHalf: null, ptSecondHalf: null };
      const shop = shopIn(place);
      return tryOut(personWith([basic], [], { isFree: false, totals }), { ...COMPANY, firstMonth: january.start, defaultShopId: shop.id, shops: shopsIn(shop) }, NOTHING, tellsFacts, january);
    };
    const UNTOLD = { code: 'NOT_DECIDED', text: 'Something about Asha Rao is not decided yet. The Owner and HR see what it is.', link: SALARY };

    it('it is taken by the rule, or as it is proposed', () => {
      expect(taxed(MADURAI, 216_000)).toMatchObject({ said: [], lines: ['Basic pay 18000.00', 'Professional tax 1250.00'] });
      // ₹57,000 in half a year.
      expect(taxed(CHENNAI, 114_000)).toMatchObject({
        said: [{ code: 'NOT_DECIDED', text: 'Not decided yet. Worked out with ₹930 of professional tax, as proposed.', link: SALARY }], lines: ['Basic pay 18000.00', 'Professional tax 930.00'],
      });
      expect(taxed(CHENNAI, 114_000, false)).toMatchObject({ said: [UNTOLD], lines: ['Basic pay 18000.00', 'Professional tax 930.00'] });
    });

    it('it is left out where nothing is proposed, with the reason', () => {
      const without = ['Basic pay 18000.00'];
      expect(taxed(MADURAI, null)).toMatchObject({
        said: [{ code: 'PT_NOT_DECIDED', text: 'Nobody has chosen the professional tax for October 2026 to March 2027 yet. Worked out without professional tax.', link: SALARY }], lines: without,
      });
      expect(taxed(MADURAI, null, false)).toMatchObject({ said: [UNTOLD], lines: without });
      const place = { code: 'PLACE_NOT_CONFIRMED', text: 'T. Nagar has no town or village yet. Worked out without professional tax.', link: '/hr/payroll/setup' };
      for (const tellsFacts of [true, false]) expect(taxed(null, 216_000, tellsFacts)).toMatchObject({ said: [place], lines: without });
    });
  });

  it('any other problem stays, and there is no result', () => {
    expect(tryOut(personWith([])).result).toMatchObject({ problem: { code: 'NO_PAY_LINES' } });
    expect(tryOut(personWith([basic], [numberOf('EXTRA_HOURS', 2)])).result).toMatchObject({ problem: { code: 'HOURS_MISSING' } });
  });

  it('somebody who does not work here in the month is left alone', () => {
    const person = personWith([basic], [], { joiningDate: parseDay('2026-12-01') });
    expect(assumed(person, REGISTERED, november, () => NOTHING)).toEqual({ person, company: REGISTERED, said: [] });
  });

  it('nothing of what was handed in is changed', () => {
    const person = personWith([basic, entry('special', 2_000, '2026-01-01'), entry('pf', 1_800, '2026-01-01')]);
    const [lines, special] = [[...person.lines], { ...REGISTERED.parts.get('special') }];
    assumed(person, REGISTERED, november, () => NOTHING);
    expect([person.lines, person.pfCovers, REGISTERED.parts.get('special')]).toEqual([lines, [], special]);
  });
});

it.each([
  [null, null, ['Worked out without PF and ESI.']], [null, true, ['Worked out without PF.']], [false, null, ['Worked out without ESI.']], [true, false, []],
])('says what nobody has said about the company: %s and %s', (pfRegistered, esiRegistered, notes) => {
  expect(companyNotes({ pfRegistered, esiRegistered })).toEqual(notes);
});
