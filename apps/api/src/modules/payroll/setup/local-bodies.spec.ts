import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { formatDay, parseDay } from '../pay-lines';
import { assertAmounts, bodyOf, halfYears, professionalTax, startAmounts } from './local-bodies';

const today = parseDay('2026-12-24');
const TOWN = [0, 135, 315, 690, 1025, 1250];

describe('professional tax of a place', () => {
  it.each([
    ['TOWN', TOWN, ['09-30', '03-31']],
    ['CHENNAI', [0, 180, 425, 930, 1025, 1250], ['09-30', '03-31']],
    ['VILLAGE', [0, 60, 150, 300, 450, 600], ['09-15', '02-15']],
  ] as const)('%s: its bands, the amounts to start with, and when it is taken and paid', (kind, amounts, payBy) => {
    expect(professionalTax(PAY_LAW, kind, today)).toMatchObject({ upTo: [21_000, 30_000, 45_000, 60_000, 75_000], amounts, cutMonths: [8, 1], payBy });
    expect(startAmounts(PAY_LAW, { kind, name: 'Madurai' }, today)).toEqual(amounts);
  });

  it('Chennai has its own amounts from 1 October 2024 on', () => {
    const chennai = { kind: 'CHENNAI', name: 'Chennai' } as const;
    expect(startAmounts(PAY_LAW, chennai, parseDay('2024-10-01'))).not.toBeNull();
    expect([professionalTax(PAY_LAW, 'CHENNAI', parseDay('2024-09-30')), startAmounts(PAY_LAW, chennai, parseDay('2024-09-30'))]).toEqual([null, null]);
  });

  it('is Chennai by its kind or by its name, whatever is sent with it', () => {
    const chennai = { kind: 'CHENNAI', name: 'Chennai' };
    for (const name of ['Chennai', ' CHENNAI ', 'chennai']) expect(bodyOf({ kind: 'TOWN', name })).toEqual(chennai);
    expect(bodyOf({ kind: 'CHENNAI', name: '' })).toEqual(chennai);
    expect(bodyOf({ kind: 'TOWN', name: 'Chennai Road' })).toEqual({ kind: 'TOWN', name: 'Chennai Road' });
  });

  it('a town whose amounts are not certain starts without any, however its name is written', () => {
    for (const name of ['Coimbatore City', 'SALEM']) expect(startAmounts(PAY_LAW, { kind: 'TOWN', name }, today)).toBeNull();
    expect(startAmounts(PAY_LAW, { kind: 'VILLAGE', name: 'Salem' }, today)).toEqual([0, 60, 150, 300, 450, 600]);
  });

  it('takes six amounts in whole rupees that never fall, up to half of what the law allows for a year', () => {
    for (const amounts of [TOWN, [0, 0, 0, 0, 0, 0], [1250, 1250, 1250, 1250, 1250, 1250]]) expect(() => assertAmounts(amounts, 2500)).not.toThrow();
    const refusal = (message: string) => expect.objectContaining({ status: 400, response: { message, details: { field: 'amounts' } } });
    const refused = (...amounts: number[]) => () => assertAmounts(amounts, 2500);
    for (const amounts of [TOWN.slice(1), [...TOWN, 1250]]) expect(refused(...amounts)).toThrow(refusal('Enter six amounts, one for each band.'));
    for (const amount of [135.5, -1, NaN]) expect(refused(amount, 315, 315, 690, 1025, 1250)).toThrow(refusal('Enter whole rupees, 0 or more.'));
    expect(refused(0, 315, 135, 690, 1025, 1250)).toThrow(refusal('An amount cannot be lower than the one before it.'));
    expect(refused(0, 135, 315, 690, 1025, 1251)).toThrow(refusal('An amount can be at most 1,250 rupees for a half-year.'));
  });

  it.each([
    ['2026-12-24', ['2027-04-01', '2026-10-01']],
    ['2027-03-31', ['2027-04-01', '2026-10-01']],
    ['2027-04-01', ['2027-10-01', '2027-04-01', '2026-10-01']],
  ])('on %s the half-years from %j on can be confirmed', (day, starts) => expect(halfYears(parseDay(day)).map(formatDay)).toEqual(starts));
});
