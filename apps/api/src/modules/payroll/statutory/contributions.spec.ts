import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { parseDay } from '../pay-lines';
import { adminChargeOf, esiOf, type Pf, pfAdminCharge, type PfCover, pfOf } from './contributions';

const rupees = (amount: number) => new Prisma.Decimal(amount);
const november = parseDay('2026-11-30');
const on = (cover: PfCover['cover'], employeeOn: PfCover['employeeOn'] = 'CEILING', employerOn: PfCover['employerOn'] = 'CEILING'): PfCover => ({ cover, employeeOn, employerOn });

describe('PF', () => {
  const pf = (wages: number, cover = on('PF_AND_PENSION')) => pfOf(rupees(wages), cover, PAY_LAW, november)!;
  /** Employee, pension, the company's PF and insurance. */
  const amounts = ({ employee, pension, employer, insurance }: Pf) => [employee, pension, employer, insurance].map(Number);

  it.each([
    [10_000, [1_200, 833, 367, 50]], [15_000, [1_800, 1_250, 550, 75]], [20_000, [2_400, 1_666, 734, 100]], [25_000, [3_000, 2_083, 917, 125]],
    // 18,000 and 40,000 with 3 of 30 days unpaid: the ceiling stays.
    [16_200, [1_944, 1_349, 595, 81]], [36_000, [3_000, 2_083, 917, 125]],
    [13_066.67, [1_568, 1_088, 480, 65]], [6_387.1, [766, 532, 234, 32]], [7_800, [936, 650, 286, 39]], [0, [0, 0, 0, 0]],
  ])('on %s with pension, in whole rupees', (wages, expected) => expect(amounts(pf(wages))).toEqual(expected));

  it('without pension everything the company pays is PF', () => {
    expect([35_000, 24_000].map((wages) => amounts(pf(wages, on('PF_ONLY'))))).toEqual([[3_000, 0, 3_000, 125], [2_880, 0, 2_880, 120]]);
    expect(pf(24_000, on('PF_ONLY')).pensionWages.toNumber()).toBe(0);
  });

  it('is on full pay for whoever chose it, and pension and insurance never are', () => {
    const [employee, both] = [pf(40_000, on('PF_AND_PENSION', 'FULL_PAY')), pf(40_000, on('PF_AND_PENSION', 'FULL_PAY', 'FULL_PAY'))];
    expect([employee, both].map(amounts)).toEqual([[4_800, 2_083, 917, 125], [4_800, 2_083, 2_717, 125]]);
    for (const { wages, pensionWages, insuranceWages } of [employee, both]) expect([wages, pensionWages, insuranceWages].map(Number)).toEqual([40_000, 25_000, 25_000]);
  });

  it('is on the wages in whole rupees, and says the cover and nothing else about it', () => {
    const decided = { ...on('PF_AND_PENSION'), month: november, proposed: null };
    expect(pf(13_066.67, decided)).toMatchObject({ wages: rupees(13_067), pensionWages: rupees(13_067), insuranceWages: rupees(13_067) });
    expect(pf(13_066.67, decided).cover).toEqual(on('PF_AND_PENSION'));
  });

  it('is nothing for somebody who is not in it', () => expect(pf(18_000, on('OUT'))).toBeNull());
});

describe('ESI', () => {
  const esi = (wages: number, fullMonth = wages, day = '2026-11-30') => {
    const { employee, employer } = esiOf(rupees(wages), rupees(fullMonth), PAY_LAW, parseDay(day));
    return [employee, employer].map(Number);
  };

  it.each([
    [15_000, 113, 488], [18_000, 135, 585], [21_000, 158, 683], [19_500, 147, 634], [20_000, 150, 650], [23_000, 173, 748],
    // 98.000025, and an exact rupee.
    [13_066.67, 99, 425], [13_333.33, 100, 434], [13_333.34, 101, 434],
  ])('on %s is rounded up to the next rupee', (wages, employee, employer) => expect(esi(wages)).toEqual([employee, employer]));

  it('takes nothing from somebody whose full month is at most 26 days of the lowest wage', () => {
    expect([esi(4_576), esi(4_000, 4_576), esi(4_577), esi(4_000, 18_000)]).toEqual([[0, 149], [0, 130], [35, 149], [30, 130]]);
  });

  it('lets nobody off before the law says so', () => expect(esi(4_576, 4_576, '2026-10-31')).toEqual([35, 149]));
});

describe('the admin charge of PF', () => {
  it.each([[6_387, 500], [126_387, 632], [100_100, 501], [94_227, 500], [0, 75]])('on %s is %s', (wages, charge) => {
    expect(pfAdminCharge(rupees(wages), PAY_LAW, november).toNumber()).toBe(charge);
  });

  const chargeOf = (pfWages: number, ...others: [pfWages: number, carried: number][]) =>
    adminChargeOf(rupees(pfWages), others.map(([wages, carried]) => ({ pfWages: rupees(wages), carried: rupees(carried) })), PAY_LAW, november).toNumber();

  it('of a second run of the month is what the first one does not carry', () => {
    expect([chargeOf(6_387), chargeOf(120_000, [6_387, 500])]).toEqual([500, 132]);
    // Together 94,227, so the least is carried already.
    expect(chargeOf(87_840, [6_387, 500])).toBe(0);
  });

  it('is the same for the run of HR whatever the Owner pays, and the own run of the Owner carries the rest', () => {
    // HR first: 0.5% of 119,227 is 596 and of 1,25,000 is 625. The least charge of 500 covers 50,000 together.
    expect([chargeOf(94_227), chargeOf(25_000, [94_227, 500])]).toEqual([500, 96]);
    expect([chargeOf(120_000), chargeOf(5_000, [120_000, 600])]).toEqual([600, 25]);
    expect([chargeOf(40_000), chargeOf(10_000, [40_000, 500])]).toEqual([500, 0]);
    // Nobody in the run of HR is in PF.
    expect([chargeOf(0), chargeOf(25_000, [0, 75])]).toEqual([75, 425]);
    // The Owner first, with 500. The run of HR does not count that, so the two are 404 above 596, less than the least charge.
    expect([chargeOf(25_000), chargeOf(94_227)]).toEqual([500, 500]);
  });

  it('is what is due without a member in a run without PF, and never below 0', () => {
    expect([chargeOf(0), chargeOf(0, [6_387, 632])]).toEqual([75, 0]);
  });
});
