import type { HrEsiCover, HrEsiCoverKind } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import type { PricedEntry } from '../pay-amounts';
import { entry, PARTS } from '../pay-entries.testing';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import type { PayCompany, PayPerson } from './cover-facts';
import { decisions, fullMonth, inOrOut } from './pay-view';

const may = monthStart('2027-05');
const cover = (month: string, kind: HrEsiCoverKind, until?: string) => ({ month: monthStart(month), cover: kind, until: until ? parseDay(until) : null }) as HrEsiCover;

describe('the decisions about a person', () => {
  const states = (...months: string[]) => decisions(months.map((month) => ({ month: monthStart(month) })), may).map(({ month, state }) => `${monthText(month)} ${state}`);

  it('are shown with the one that holds, the newest first', () => {
    expect(states('2027-01', '2027-04', '2027-07')).toEqual(['2027-07 COMING', '2027-04 CURRENT', '2027-01 PAST']);
    expect(states()).toEqual([]);
  });

  it('the first one holds before its month too', () => expect(states('2027-08', '2027-07')).toEqual(['2027-08 COMING', '2027-07 CURRENT']));
});

describe('ESI as in or out', () => {
  const shown = (...covers: HrEsiCover[]) => inOrOut(covers, may).map(({ month, cover: kind, until }) => `${monthText(month)} ${kind}${until ? ` ${formatDay(until)}` : ''}`);

  it.each<[string, HrEsiCover[], string[]]>([
    ['stays in until a day to come', [cover('2027-04', 'UNTIL_PERIOD_END', '2027-09-30'), cover('2027-01', 'IN')], ['2027-01 IN']],
    ['comes in only until a day to come', [cover('2027-04', 'UNTIL_PERIOD_END', '2027-09-30')], ['2027-04 IN']],
    ['is out since that day', [cover('2027-01', 'IN'), cover('2027-03', 'UNTIL_PERIOD_END', '2027-03-31')], ['2027-01 IN', '2027-04 OUT']],
    ['is out since that day, and HR has said so too', [cover('2027-01', 'UNTIL_PERIOD_END', '2027-03-31'), cover('2027-05', 'OUT')], ['2027-01 IN', '2027-04 OUT']],
    ['came in again before it', [cover('2027-01', 'UNTIL_PERIOD_END', '2027-03-31'), cover('2027-03', 'IN')], ['2027-01 IN']],
    ['went out before it', [cover('2027-01', 'UNTIL_PERIOD_END', '2027-03-31'), cover('2027-03', 'OUT')], ['2027-01 IN', '2027-03 OUT']],
    ['will be out', [cover('2027-01', 'IN'), cover('2027-07', 'OUT')], ['2027-01 IN']],
    ['stays in until a day to come, and is out from then on', [cover('2027-04', 'UNTIL_PERIOD_END', '2027-09-30'), cover('2027-10', 'OUT')], ['2027-04 IN']],
    ['is decided only for a month to come', [cover('2027-07', 'IN'), cover('2027-08', 'OUT')], ['2027-07 IN']],
  ])('somebody who %s', (_, covers, months) => expect(shown(...covers)).toEqual(months));
});

describe('the pay of a whole month', () => {
  const company = { parts: PARTS, law: PAY_LAW } as unknown as PayCompany;
  const of = (entries: PricedEntry[], more: Partial<PayPerson> = {}, on = '2027-01-15') => fullMonth({ joiningDate: null, exitDate: null, entries, ...more } as PayPerson, company, parseDay(on));
  const basic = entry('basic', 20_000, '2026-01-01');

  it('is that of the day, with what counts of it', () => {
    expect(of([basic, entry('rent', 40, '2026-12-01', { unit: 'PERCENT' }), entry('travel', '32000.505', '2026-12-01')]))
      .toEqual({ wholeMonth: { day: '2027-01-15', pay: '60000.51', wages: '30000.25' }, withoutKind: [] });
  });

  it('is that of the joining day before it, and of the last day after it', () => {
    const [joiningDate, exitDate] = [parseDay('2027-02-01'), parseDay('2026-12-20')];
    expect(of([entry('basic', 18_000, '2027-02-01')], { joiningDate }).wholeMonth).toMatchObject({ day: '2027-02-01', pay: '18000.00' });
    expect(of([entry('basic', 18_000, '2026-01-01', { ends: ['2026-12-20', '2026-12-10'] })], { exitDate }).wholeMonth).toMatchObject({ day: '2026-12-20', pay: '18000.00' });
  });

  it('is not told without pay, and while a part has no kind', () => {
    expect(of([])).toEqual({ wholeMonth: null, withoutKind: [] });
    expect(of([basic, entry('special', 2_000, '2026-01-01')])).toEqual({ wholeMonth: null, withoutKind: ['Special pay'] });
  });
});
