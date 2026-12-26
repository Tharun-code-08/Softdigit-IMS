import { parseDay } from '../payroll/pay-lines';
import type { LawKey, LawValues } from './law-values';

const row = <K extends LawKey>(state: string, key: K, from: string, value: LawValues[K], source: string) =>
  ({ state, key, validFrom: parseDay(from), value, source, checkedOn: parseDay('2026-12-23') });

const bands = { upTo: [21_000, 30_000, 45_000, 60_000, 75_000], cutMonths: [8, 1] };

/** The rows for pay as the migrations write them: test/hr-pay-setup.e2e-spec.ts compares each one with the database. */
export const PAY_LAW = [
  row('', 'PF_CEILING', '2026-09-17', { monthly: 25_000 }, 'Labour Ministry S.O. 5109(E)'),
  row('', 'PF_RATE', '2025-11-21', { employee: 12, employer: 12 }, 'S.O. 3582(E) of 1 July 2026'),
  row('', 'PF_PENSION', '2026-06-29', { percent: 8.33, untilAge: 58 }, "S.O. 3580(E); Employees' Pension Scheme 2026"),
  row('', 'PF_INSURANCE', '2026-06-29', { percent: 0.5 }, 'S.O. 3581(E)'),
  row('', 'PF_ADMIN', '2018-06-01', { percent: 0.5, least: 500, leastWithoutMembers: 75 }, 'EPFO, FAQ on the wage ceiling, autumn 2026'),
  row('', 'PF_PEOPLE', '2025-11-21', { people: 20 }, 'Code on Social Security 2020'),
  row('', 'PF_DUE', '2026-06-29', { day: 15 }, "Employees' Provident Funds Scheme 2026"),
  row('', 'ESI_DUE', '2026-11-21', { day: 15 }, 'ESI (General) Regulations 2026'),
  row('', 'INCOME_TAX_DUE', '2026-04-01', { day: 7, march: '04-30' }, 'Income-tax Rules 2026'),
  row('', 'ESI_CEILING', '2026-11-21', { monthly: 21_000, withDisability: 25_000 }, 'S.O. 6339(E)'),
  row('', 'ESI_RATE', '2026-05-08', { employee: 0.75, employer: 3.25 }, 'Social Security (Central) Rules 2026'),
  row('', 'ESI_NO_SHARE', '2026-11-21', { daily: 176, days: 26 }, 'S.O. 6338(E)'),
  row('', 'ESI_PEOPLE', '2025-11-21', { people: 10 }, 'Code on Social Security 2020'),
  row('', 'WAGES_ALLOWANCES', '2025-11-21', { percent: 50 }, 'Code on Social Security 2020, s. 2(88)'),
  row('', 'DEDUCTIONS_LIMIT', '2025-11-21', { percent: 50 }, 'Code on Wages 2019, s. 18(3)'),
  row('TN', 'ADVANCE_LIMITS', '1900-01-01', { months: 2, cuts: 12, part: 3 }, 'Tamil Nadu Shops and Establishments Rules 1948, r. 13'),
  row('TN', 'PAY_DAY', '1900-01-01', { latest: 5 }, 'Tamil Nadu Shops and Establishments Act 1947, s. 32(1)'),
  row('TN', 'PT_TOWN', '2018-04-01', { ...bands, amounts: [0, 135, 315, 690, 1025, 1250], payBy: ['09-30', '03-31'], notFor: ['Coimbatore', 'Salem'] }, 'Tamil Nadu Urban Local Bodies Rules 2023'),
  row('TN', 'PT_CHENNAI', '2024-10-01', { ...bands, amounts: [0, 180, 425, 930, 1025, 1250], payBy: ['09-30', '03-31'] }, 'Greater Chennai Corporation, notice of 30 December 2024'),
  row('TN', 'PT_VILLAGE', '1900-01-01', { ...bands, amounts: [0, 60, 150, 300, 450, 600], payBy: ['09-15', '02-15'] }, 'Tamil Nadu Panchayats Act 1994, ch. IX-A; G.O. (Ms) 8 of 2000'),
  row('TN', 'PT_LATE_CUT', '2023-04-12', { days: 15 }, 'Tamil Nadu Urban Local Bodies Rules 2023'),
  row('', 'PT_LIMIT', '1900-01-01', { yearly: 2500 }, 'Constitution, as state laws restate it'),
  row('TN', 'LWF_AMOUNT', '2022-12-02', { employee: 20, employer: 40 }, 'Tamil Nadu Gazette Extraordinary 538 of 2022'),
  row('TN', 'LWF_WHO', '2018-03-14', { people: 5, days: 30, supervisorUpTo: 15_000 }, 'Tamil Nadu Labour Welfare Fund Act 1972'),
  row('TN', 'LWF_DATES', '2021-01-01', { month: 12, payBy: '01-31' }, 'Labour Welfare Board, notices for 2021 and 2025'),
  row('', 'LEAVER_PAY', '2025-11-21', { workingDays: 2 }, 'Code on Wages 2019, s. 17(2)'),
  row('TN', 'LEAVE_DAY_PAY', '1900-01-01', { months: 3 }, 'Tamil Nadu Shops and Establishments Act 1947'),
  row('', 'TAX_FREE_PAY', '2026-04-01', { yearly: 1_275_000 }, 'Own sum from the Income-tax Act 2025 and the Finance Act 2026'),
];
