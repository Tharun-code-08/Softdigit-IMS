import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import type { PricedEntry } from '../pay-amounts';
import { entry, PARTS } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import type { PayCompany, PayPerson } from './cover-facts';
import { decisions, fullMonth } from './pay-view';

const may = monthStart('2027-05');

describe('the decisions about a person', () => {
  const states = (...months: string[]) => decisions(months.map((month) => ({ month: monthStart(month) })), may).map(({ month, state }) => `${monthText(month)} ${state}`);

  it('are shown with the one that holds, the newest first', () => {
    expect(states('2027-01', '2027-04', '2027-07')).toEqual(['2027-07 COMING', '2027-04 CURRENT', '2027-01 PAST']);
    expect(states()).toEqual([]);
  });

  it('the first one holds before its month too', () => expect(states('2027-08', '2027-07')).toEqual(['2027-08 COMING', '2027-07 CURRENT']));
});

describe('the pay of a whole month', () => {
  const company = { parts: PARTS, law: PAY_LAW } as unknown as PayCompany;
  const of = (entries: PricedEntry[], more: Partial<PayPerson> = {}, on = '2027-01-15') => fullMonth({ joiningDate: null, exitDate: null, entries, ...more } as PayPerson, company, parseDay(on));
  const basic = entry('basic', 20_000, '2026-01-01');

  it('is that of the day, with what counts of it', () => {
    expect(of([basic, entry('rent', 40, '2026-12-01', { unit: 'PERCENT' }), entry('travel', '32000.505', '2026-12-01')]))
      .toEqual({ wholeMonth: { day: '2027-01-15', pay: '60000.51', wages: '30000.25', hours: null }, withoutKind: [] });
  });

  it('is that of the joining day before it, and of the last day after it', () => {
    const [joiningDate, exitDate] = [parseDay('2027-02-01'), parseDay('2026-12-20')];
    expect(of([entry('basic', 18_000, '2027-02-01')], { joiningDate }).wholeMonth).toMatchObject({ day: '2027-02-01', pay: '18000.00' });
    expect(of([entry('basic', 18_000, '2026-01-01', { ends: ['2026-12-20', '2026-12-10'] })], { exitDate }).wholeMonth).toMatchObject({ day: '2026-12-20', pay: '18000.00' });
  });

  it('says how many hours it has as soon as something is paid per hour', () => {
    expect(of([entry('basic', 90, '2026-01-01', { payType: 'HOURLY' })]).wholeMonth).toEqual({ day: '2027-01-15', pay: '18720.00', wages: '18720.00', hours: 208 });
  });

  it('is not told without pay, and while a part has no kind', () => {
    expect(of([])).toEqual({ wholeMonth: null, withoutKind: [] });
    expect(of([basic, entry('special', 2_000, '2026-01-01')])).toEqual({ wholeMonth: null, withoutKind: ['Special pay'] });
  });
});
