import { Prisma } from '@prisma/client';
import { entry } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import { payOf } from './deductions';
import { openOf } from './finished';
import { amountOf, missedOf, numberOf, pfFrom } from './month.testing';
import type { Slip } from './person-run';
import { hashOf, linesOf, netsOf, Runs, type Told } from './run.testing';
import type { MonthInput } from './typed-inputs';

/** Everybody here is in PF with pension and in ESI, and free from professional tax, unless a test says otherwise. The first month is November 2026. */
const basic = (amount = 18_000, from = '2026-01-01', more: Parameters<typeof entry>[3] = {}) => entry('basic', amount, from, more);
const unpaid = (days: number) => numberOf('UNPAID_DAYS', days);
const LEAVE_OUT: MonthInput = { ...unpaid(0), kind: 'LEAVE_OUT', number: null };
const TAXED = { isFree: false, choices: [{ halfYear: parseDay('2026-10-01'), amount: 1_250, proposed: null, notBefore: null }] };
/** November and December are approved. `first`: what is typed for November before that. */
function twoMonths(told: Told = {}, first?: MonthInput): Runs {
  const runs = new Runs({ entries: [basic()], ...told });
  if (first) runs.type('2026-11', first);
  runs.finish('2026-11', '2026-12-01');
  runs.finish('2026-12', '2027-01-01');
  return runs;
}
const raise = (runs: Runs, amount = 20_000, on = '2027-01-10') => { runs.entries = [...runs.entries, basic(amount, '2026-11-01', { on })]; };
/** The run of HR of a month is finished without the person. */
const finishedWithout = (runs: Runs, ...months: string[]) => { for (const month of months) runs.finished.push({ id: month, month: monthStart(month), ownerOnly: false }); };

type Result = ReturnType<Runs['calculate']>;
const slipsOf = (result: Result): Slip[] => {
  if (!result || 'problem' in result) throw new Error(JSON.stringify(result));
  return result.slips;
};
const nets = (result: Result) => netsOf(slipsOf(result));
const pointsOf = (result: Result) => (result && 'points' in result ? result.points.map(({ code, text }) => [code, text]) : result);
const problemOf = (result: Result) => (result && 'problem' in result ? [result.problem.code, result.problem.text] : result);
/** "2160 1499 661 90; 135 585" for each month that a payslip has a row for. */
const rowsOf = ({ statutory }: Slip) => Object.fromEntries(statutory.map(({ month, pf, esi }) => [monthText(month), `${pf?.employee} ${pf?.pension} ${pf?.employer} ${pf?.insurance}; ${esi?.employee} ${esi?.employer}`]));
const detailOf = (slip: Slip, of: string) => slip.lines.map(({ detail }) => detail).filter((detail) => detail?.of === of);

describe('a month that was paid too little', () => {
  it('a raise that is entered late comes as arrears, with PF and without ESI', () => {
    const runs = twoMonths();
    raise(runs);
    const result = runs.calculate('2027-01');
    const [slip] = slipsOf(result);
    expect(nets(result)).toEqual(['2027-01 20970.00']);
    expect(linesOf([slip])).toEqual([
      'Basic pay 20000.00', 'Arrears for November 2026 2000.00', 'Arrears for December 2026 2000.00',
      'PF 2400.00', 'PF for November 2026 240.00', 'PF for December 2026 240.00', 'ESI 150.00',
    ]);
    expect(rowsOf(slip)).toEqual({ '2027-01': '2400 1666 734 100; 150 650', '2026-11': '240 167 73 10; 0 0', '2026-12': '240 167 73 10; 0 0' });
    expect(detailOf(slip, 'ARREARS')[0]).toEqual({
      of: 'ARREARS', should: '20000.00', paid: '18000.00', givenUp: '0.00', counts: '2000.00', forPt: '2000.00', taxable: '2000.00', withOwners: false,
      parts: [{ componentId: 'basic', kind: 'BASIC', name: 'Basic pay', amount: '2000.00' }],
    });
    expect(detailOf(slip, 'PF')[1]).toEqual({ of: 'PF', percent: 12, wages: '20000.00', on: 'WAGES', before: '2160.00' });
    // The wages of January are its own pay alone.
    expect(slip.statutory[0].wages.toNumber()).toBe(20_000);
    runs.finish('2027-01', '2027-01-31');
    expect(nets(runs.calculate('2027-02'))).toEqual(['2027-02 17450.00']);
  });

  it('a raise that was known at the approval costs ESI, and one that was entered after it does not', () => {
    const esi = (approvedOn: string) => {
      const runs = new Runs({ entries: [basic()] });
      runs.finish('2026-11', '2026-12-01', { approvedOn });
      raise(runs, 20_000, '2026-12-03');
      return rowsOf(slipsOf(runs.calculate('2026-12'))[0])['2026-11'];
    };
    expect([esi('2026-12-04'), esi('2026-12-02')]).toEqual(['240 167 73 10; 15 65', '240 167 73 10; 0 0']);
  });

  it('a day that was unpaid by mistake costs both', () => {
    const runs = twoMonths({}, unpaid(1));
    runs.type('2026-11', unpaid(0));
    const [slip] = slipsOf(runs.calculate('2027-01'));
    expect(rowsOf(slip)['2026-11']).toBe('72 50 22 3; 4 19');
    expect(netsOf([slip])).toEqual(['2027-01 16229.00']);
    // With the raise as well, ESI is still only on the day.
    raise(runs);
    const [both] = slipsOf(runs.calculate('2027-01'));
    expect([linesOf([both])[1], rowsOf(both)['2026-11']]).toEqual(['Arrears for November 2026 2600.00', '312 217 95 13; 4 19']);
  });

  it('a month for which nothing was paid takes its cover from a payslip of 0', () => {
    const runs = new Runs({ entries: [basic()] });
    runs.finish('2026-11', '2026-12-01');
    runs.type('2026-12', unpaid(31)).finish('2026-12', '2027-01-01');
    runs.type('2026-12', unpaid(0));
    const [slip] = slipsOf(runs.calculate('2027-01'));
    expect(linesOf([slip])).toContain('Arrears for December 2026 18000.00');
    expect(rowsOf(slip)['2026-12']).toBe('2160 1499 661 90; 135 585');
  });

  it('counts with its parts: a refunded bill moves neither the limit nor a tax', () => {
    const runs = twoMonths({ entries: [basic(), entry('bills', 500, '2026-01-01')] });
    runs.entries = [...runs.entries, entry('bills', 1_000, '2026-12-01', { on: '2027-01-05' })];
    const [slip] = slipsOf(runs.calculate('2027-01'));
    expect(linesOf([slip])).toContain('Arrears for December 2026 500.00');
    expect(detailOf(slip, 'ARREARS')).toMatchObject([{ counts: '0.00', forPt: '0.00', taxable: '0.00' }]);
    expect(payOf(slip.lines.filter(({ type }) => type === 'EARNING')).toNumber()).toBe(18_000);
  });

  it('a bonus counts for income tax, and not for professional tax', () => {
    const runs = twoMonths({ entries: [basic(), entry('bonus', 100, '2026-12-01', { on: '2026-01-01' })] });
    runs.entries = [...runs.entries, entry('bonus', 600, '2026-12-01', { on: '2027-01-05' })];
    expect(detailOf(slipsOf(runs.calculate('2027-01'))[0], 'ARREARS')).toMatchObject([{ counts: '500.00', forPt: '0.00', taxable: '500.00' }]);
  });

  it('a part that counts in another way since then changes nothing for it', () => {
    const runs = twoMonths({ entries: [basic(), entry('phone', 300, '2026-01-01')] }, unpaid(3));
    const { parts } = runs.company(null);
    runs.told.company = { parts: new Map([...parts, ['phone', { ...parts.get('phone')!, reducedForUnpaid: true, wageGroup: 'NEVER' }]]) };
    expect(linesOf(slipsOf(runs.calculate('2027-01')))).toEqual(['Basic pay 18000.00', 'Phone 300.00', 'PF 2160.00', 'ESI 135.00']);
  });
});

describe('a month that was paid too much', () => {
  it('is booked once and taken once, and PF and ESI of it stay', () => {
    const runs = twoMonths();
    runs.type('2026-11', unpaid(1));
    const [slip] = slipsOf(runs.calculate('2027-01'));
    expect(linesOf([slip])).toEqual(['Basic pay 18000.00', 'PF 2160.00', 'ESI 135.00', 'Overpaid in November 2026 600.00']);
    expect(Object.keys(rowsOf(slip))).toEqual(['2027-01']);
    expect(['2027-01', '2027-02', '2027-03'].map((month) => netsOf(runs.finish(month, `${month}-28`))[0])).toEqual(['2027-01 15105.00', '2027-02 15705.00', '2027-03 15705.00']);
    expect(runs.debts).toMatchObject([{ kind: 'OVERPAID', month: monthStart('2026-11'), amount: new Prisma.Decimal(600), parts: [{ componentId: 'basic', kind: 'BASIC', amount: '600.00' }] }]);
  });

  it('comes back when the day was worked after all, without PF and ESI', () => {
    const runs = twoMonths();
    runs.type('2026-11', unpaid(1)).finish('2027-01', '2027-01-31');
    runs.type('2026-11', unpaid(0));
    const [slip] = slipsOf(runs.calculate('2027-02'));
    expect(netsOf([slip])).toEqual(['2027-02 16305.00']);
    expect(rowsOf(slip)['2026-11']).toBe('0 0 0 0; 0 0');
    expect(detailOf(slip, 'ARREARS')).toMatchObject([{ should: '18000.00', paid: '17400.00' }]);
  });

  it('what does not fit waits for the next month', () => {
    const runs = twoMonths();
    runs.type('2026-11', unpaid(15));
    const [january, february] = ['2027-01', '2027-02'].map((month) => runs.finish(month, `${month}-28`));
    expect([linesOf(january).at(-1), linesOf(february).at(-1)]).toEqual(['Overpaid in November 2026 6705.00', 'Overpaid in November 2026 2295.00']);
    expect([...netsOf(january), ...netsOf(february)]).toEqual(['2027-01 9000.00', '2027-02 13410.00']);
    expect([detailOf(january[0], 'OVERPAID'), detailOf(february[0], 'OVERPAID')]).toMatchObject([[{ open: '9000.00', left: '2295.00', found: true }], [{ open: '2295.00', left: '0.00', found: false }]]);
  });

  it('what was given up is never paid a second time', () => {
    const runs = twoMonths();
    runs.type('2026-11', unpaid(1)).type('2027-01', amountOf('COURT_ORDER', 9_000)).finish('2027-01', '2027-01-31');
    const [debt] = runs.debts;
    expect(openOf(debt, runs.slips).toNumber()).toBe(600);
    debt.payments.push({ how: 'GIVEN_UP', amount: new Prisma.Decimal(600) });
    const settled = () => linesOf(slipsOf(runs.calculate('2027-02'))).filter((line) => /Arrears|Overpaid/.test(line));
    expect(settled()).toEqual([]);
    runs.type('2026-11', unpaid(0));
    expect(settled()).toEqual([]);
    runs.entries = [...runs.entries, basic(20_000, '2026-11-01', { on: '2027-02-10' }), basic(18_000, '2026-12-01', { on: '2027-02-11' })];
    expect(settled()).toEqual(['Arrears for November 2026 2000.00']);
    expect(detailOf(slipsOf(runs.calculate('2027-02'))[0], 'ARREARS')).toMatchObject([{ should: '20000.00', paid: '17400.00', givenUp: '600.00' }]);
  });

  it('says how it is made up by part, and a part can go the other way', () => {
    const parts = (was: [number, number], is: [number, number]) => {
      const lines = ([pay, house]: [number, number], from: string, on = from) => [basic(pay, from, { on }), entry('house', house, from, { on })];
      const runs = twoMonths({ entries: lines(was, '2026-01-01') });
      runs.entries = [...runs.entries, ...lines(is, '2026-11-01', '2027-01-05'), ...lines(was, '2026-12-01', '2027-01-06')];
      const [slip] = slipsOf(runs.calculate('2027-01'));
      return [...detailOf(slip, 'ARREARS'), ...detailOf(slip, 'OVERPAID')].map((detail) => (detail && 'parts' in detail ? [detail.of, ...detail.parts.map(({ name, amount }) => `${name} ${amount}`)] : []));
    };
    expect(parts([18_700, 5_000], [18_000, 5_100])).toEqual([['OVERPAID', 'Basic pay 700.00', 'Housing -100.00']]);
    expect(parts([18_000, 5_100], [18_700, 5_000])).toEqual([['ARREARS', 'Basic pay 700.00', 'Housing -100.00']]);
  });
});

describe('a month that is paid', () => {
  const of = (runs: Runs) => problemOf(runs.calculate('2027-01'));

  it('stops the payslip when it cannot be worked out again', () => {
    const gone = twoMonths();
    gone.entries = [basic(18_000, '2026-12-01')];
    expect(of(gone)).toEqual(['OLD_MONTH', 'November 2026 cannot be worked out again: No pay is set for November 2026.']);
    const hourly = twoMonths().type('2027-01', numberOf('HOURS', 200));
    hourly.entries = [...hourly.entries, basic(90, '2026-11-10', { on: '2027-01-05', payType: 'HOURLY' })];
    expect(of(hourly)).toEqual(['OLD_MONTH', expect.stringMatching(/^November 2026 cannot be worked out again: The pay changes between per month and per hour on 10 November 2026/)]);
  });

  it('is not worked out by what the record says today', () => {
    const runs = twoMonths();
    for (const more of [{ notPaidFrom: monthStart('2027-02') }, { exitDate: parseDay('2027-01-31') }]) {
      runs.more = more;
      expect(nets(runs.calculate('2027-01'))).toEqual(['2027-01 15705.00']);
    }
    // Marked for a month that is paid, or a last day in one: in no run, and nothing is taken back.
    for (const more of [{ notPaidFrom: monthStart('2026-12') }, { exitDate: parseDay('2026-12-10'), status: 'EXITED' as const }]) {
      runs.more = more;
      expect(runs.calculate('2027-01')).toBeNull();
    }
  });
});

describe('a month that no run has paid', () => {
  it('gets a payslip of its own with the next run, once its own run is finished', () => {
    const late = new Runs({ entries: [basic()], more: { joiningDate: parseDay('2026-11-28') } });
    expect(nets(late.calculate('2026-12'))).toEqual(['2026-12 15705.00']);
    finishedWithout(late, '2026-11');
    const result = late.calculate('2026-12');
    expect(nets(result)).toEqual(['2026-11 1570.00', '2026-12 15705.00']);
    expect(rowsOf(slipsOf(result)[0])).toEqual({ '2026-11': '216 150 66 9; 14 59' });
    expect(pointsOf(result)).toEqual([['MISSED_MONTH', 'November 2026 was not paid yet and is in this run: ₹1,570 for 28 to 30 November.']]);
  });

  it('is also one of which somebody was left out, and an advance is taken from the oldest payslip alone', () => {
    const runs = new Runs({ entries: [basic()] }).type('2026-11', LEAVE_OUT, 'wants to settle the leave first');
    const out = runs.calculate('2026-11');
    expect(out).toMatchObject({ slips: [] });
    expect(pointsOf(out)).toEqual([['LEFT_OUT', 'Left out of this run: wants to settle the leave first. November 2026 comes with the next run.']]);
    expect(out && 'points' in out && out.points[0].others?.text).toBe('Left out of this run. November 2026 comes with the next run.');
    runs.finish('2026-11', '2026-12-01');
    runs.advance('advance', 4_000, 4_000, '2026-11');
    expect(nets(runs.calculate('2026-12'))).toEqual(['2026-11 11705.00', '2026-12 15705.00']);
  });

  it('takes PF that was missed, and typed once more for the next month it is missing no longer', () => {
    const runs = new Runs({ entries: [basic()], more: { pfCovers: [pfFrom('2026-10', 'OUT')] } });
    runs.finish('2026-11', '2026-12-01');
    runs.more = {};
    runs.type('2026-12', missedOf('2026-11', 'PF/12')).type('2026-12', LEAVE_OUT);
    expect(runs.finish('2026-12', '2027-01-01')).toEqual([]);
    runs.type('2027-01', missedOf('2026-11', 'PF/12'));
    expect(problemOf(runs.calculate('2027-01'))).toEqual(['INPUT_DOES_NOT_FIT', 'PF of November 2026 is typed, but nothing is missing for that month any more. Take it out.']);
    const slips = slipsOf(runs.takeOut('2027-01', 'PF_MISSED').calculate('2027-01'));
    expect(slips.map((slip) => [monthText(slip.month), ...linesOf([slip]).filter((line) => line.startsWith('PF of'))])).toEqual([['2026-12', 'PF of November 2026 2160.00'], ['2027-01']]);
  });

  it('takes the professional tax, and no payslip after it does', () => {
    const runs = twoMonths({ more: TAXED });
    runs.type('2027-01', LEAVE_OUT).finish('2027-01', '2027-02-01');
    const both = slipsOf(runs.calculate('2027-02'));
    expect(both.map(({ statutory }) => statutory.map(({ taxes }) => Number(taxes.professionalTax)))).toEqual([[1_250], [0]]);
    expect(netsOf(both)).toEqual(['2027-01 14455.00', '2027-02 15705.00']);
  });
});

it('the taxes stand on the row of the month of the payslip, never on that of an earlier one', () => {
  const runs = twoMonths({ more: TAXED });
  raise(runs);
  const [slip] = slipsOf(runs.calculate('2027-01'));
  expect(slip.statutory.map(({ month, taxes }) => [monthText(month), Number(taxes.professionalTax)])).toEqual([['2027-01', 1_250], ['2026-11', 0], ['2026-12', 0]]);
});

describe('somebody who had left and came back', () => {
  const awayFrom = (from: string, to: string, left: string | null, backOn: string) => [{ from: parseDay(from), to: parseDay(to), left: left ? parseDay(left) : null, backOn: parseDay(backOn) }];
  const LEFT = awayFrom('2026-12-12', '2027-01-31', '2026-12-11', '2027-02-01');
  const HOURLY = { payType: 'HOURLY' } as const;

  it('is asked for the days of each month, and is paid by itself for none', () => {
    const runs = new Runs({ entries: [basic()], away: LEFT });
    runs.finish('2026-11', '2026-12-01');
    expect(problemOf(runs.calculate('2026-12'))).toEqual([
      'SAY_DAYS', 'Asha Rao had left on 11 December 2026, and that was taken back on 1 February 2027. 12 to 31 December 2026 lie after it. Type the unpaid days: 20 when none of these was worked, 0 when all were.',
    ]);
    expect(problemOf(runs.calculate('2026-12', { tellsFacts: false }))).toEqual(['SAY_DAYS', 'Say whether December 2026 is paid for Asha Rao: type the unpaid days.']);
    finishedWithout(runs, '2026-12');
    runs.type('2027-01', unpaid(31));
    expect(problemOf(runs.calculate('2027-01'))).toEqual(['SAY_DAYS', expect.stringMatching(/^December 2026: Asha Rao had left/)]);
    runs.type('2026-12', unpaid(20));
    const result = runs.calculate('2027-01');
    // 11 of 31 days are 6,387.10, less PF 766 and ESI 48.
    expect(nets(result)).toEqual(['2026-12 5573.10', '2027-01 0.00']);
    expect(slipsOf(result).map(({ holdsMonth }) => holdsMonth)).toEqual([true, true]);
  });

  it('is asked nothing while the last day itself stays, such as with another reason for it', () => {
    const runs = new Runs({ entries: [basic()], away: awayFrom('2026-12-12', '2026-12-19', '2026-12-11', '2026-12-20'), more: { exitDate: parseDay('2026-12-11') } });
    expect(nets(runs.calculate('2026-12'))).toEqual(['2026-12 5573.10']);
  });

  it('says the hours when paid by the hour', () => {
    const runs = new Runs({ entries: [basic(90, '2026-01-01', HOURLY)], away: LEFT, more: HOURLY });
    expect(problemOf(runs.calculate('2026-12'))).toEqual(['SAY_DAYS', expect.stringMatching(/Type the hours: 0 when none of these days was worked\.$/)]);
    expect(nets(runs.type('2026-12', numberOf('HOURS', 0)).calculate('2026-12'))).toEqual(['2026-12 0.00']);
  });

  it('and so does whoever was marked as not paid through payroll', () => {
    const runs = new Runs({ entries: [basic()], away: awayFrom('2026-11-01', '2027-01-31', null, '2027-02-03') });
    finishedWithout(runs, '2026-11', '2026-12');
    expect(problemOf(runs.calculate('2027-01'))).toEqual([
      'SAY_DAYS',
      'November 2026: Asha Rao was not paid through payroll from November 2026 on, and that was changed on 3 February 2027. 1 to 30 November 2026 lie before that. Type the unpaid days: 30 when none of these was worked, 0 when all were.',
    ]);
  });
});

describe('what the Owner has', () => {
  it('stays there: arrears of a month of the own run come with the own run, also for somebody who is shown again', () => {
    const runs = new Runs({ entries: [basic()], isHidden: true });
    runs.finish('2026-11', '2026-12-01', { ownerOnly: true });
    runs.isHidden = false;
    raise(runs, 20_000, '2026-12-10');
    expect(linesOf(slipsOf(runs.calculate('2026-12')))).toEqual(['Basic pay 20000.00', 'PF 2400.00', 'ESI 150.00']);
    const [own] = slipsOf(runs.calculate('2026-12', { ownerOnly: true }));
    expect([own.holdsMonth, linesOf([own])]).toEqual([false, ['Arrears for November 2026 2000.00', 'PF for November 2026 240.00']]);
    expect(own.statutory.map(({ month }) => monthText(month))).toEqual(['2026-11']);
    // Pay that was too much is not looked for there.
    raise(runs, 17_000, '2026-12-12');
    expect(runs.calculate('2026-12', { ownerOnly: true })).toBeNull();
  });

  it('and waits while somebody who is shown again is left out, also when the month cannot be worked out again', () => {
    const runs = new Runs({ entries: [basic()], isHidden: true });
    runs.finish('2026-11', '2026-12-01', { ownerOnly: true });
    runs.isHidden = false;
    raise(runs, 20_000, '2026-12-10');
    const own = () => runs.calculate('2026-12', { ownerOnly: true });
    expect(nets(own())).toEqual(['2026-12 1760.00']);
    runs.type('2026-12', LEAVE_OUT);
    expect(own()).toBeNull();
    runs.takeOut('2026-12', 'LEAVE_OUT').entries = [];
    expect(problemOf(own())).toMatchObject(['OLD_MONTH', expect.any(String)]);
    expect(runs.type('2026-12', LEAVE_OUT).calculate('2026-12', { ownerOnly: true })).toBeNull();
  });

  it('counts for HR as paid, and the line says that the Owner had a part in it', () => {
    const runs = new Runs({ entries: [basic()] });
    runs.finish('2026-11', '2026-12-01');
    runs.isHidden = true;
    raise(runs, 20_000, '2026-12-10');
    runs.finish('2026-12', '2027-01-01', { ownerOnly: true });
    runs.isHidden = false;
    expect(linesOf(slipsOf(runs.calculate('2027-01')))).toEqual(['Basic pay 20000.00', 'PF 2400.00', 'ESI 150.00']);
    runs.entries = [...runs.entries, basic(20_500, '2026-11-01', { on: '2027-01-10' }), basic(20_000, '2026-12-01', { on: '2027-01-11' })];
    const [slip] = slipsOf(runs.calculate('2027-01'));
    expect(linesOf([slip])).toEqual(['Basic pay 20000.00', 'Arrears for November 2026 500.00', 'PF 2400.00', 'PF for November 2026 60.00', 'ESI 150.00']);
    expect(detailOf(slip, 'ARREARS')).toMatchObject([{ should: '20500.00', paid: '20000.00', withOwners: true }]);
  });

  it('a month of somebody who is shown again and whom no run has paid comes with the next run of HR, once', () => {
    const runs = new Runs({ entries: [basic()], isHidden: true });
    finishedWithout(runs, '2026-11');
    expect(runs.calculate('2026-12')).toBeNull();
    runs.isHidden = false;
    expect(netsOf(runs.finish('2026-12', '2027-01-01'))).toEqual(['2026-11 15705.00', '2026-12 15705.00']);
    expect(nets(runs.calculate('2027-01'))).toEqual(['2027-01 15705.00']);
  });

  it('a draft of the Owner\'s that keeps the place is the one that pays the month', () => {
    const runs = new Runs({ entries: [basic()] });
    finishedWithout(runs, '2026-11');
    runs.ownersDrafts = ['2026-11'];
    expect(nets(runs.calculate('2026-12'))).toEqual(['2026-12 15705.00']);
    expect(nets(runs.calculate('2026-11', { ownerOnly: true }))).toEqual(['2026-11 15705.00']);
  });
});

describe('a run that is finished', () => {
  it('stays what it was, also once later runs have taken something for the same months', () => {
    const runs = twoMonths();
    runs.advance('advance', 9_000, 3_000, '2027-01').type('2026-11', unpaid(15));
    const january = runs.finish('2027-01', '2027-02-01', { id: 'january' });
    const again = () => hashOf(slipsOf(runs.calculate('2027-01', { id: 'january' })));
    expect(again()).toEqual(hashOf(january));
    for (const month of ['2027-02', '2027-03']) runs.finish(month, `${month}-28`);
    expect(again()).toEqual(hashOf(january));
  });

  it('gives the same amounts once more after it went back to draft', () => {
    const runs = twoMonths();
    runs.type('2026-11', unpaid(1));
    const before = netsOf(runs.finish('2027-01', '2027-02-01', { id: 'january' }));
    runs.sendBack('january');
    expect(runs.debts).toEqual([]);
    expect(netsOf(runs.finish('2027-01', '2027-02-02'))).toEqual(before);
    expect(runs.debts).toMatchObject([{ kind: 'OVERPAID', amount: new Prisma.Decimal(600) }]);
  });
});

describe('what somebody has to look at', () => {
  it('days that changed after the payment', () => {
    const points = (exitDate: string | null, joiningDate: string, days?: number) => {
      const runs = twoMonths({ more: { exitDate: exitDate ? parseDay(exitDate) : null } });
      if (days) runs.type('2026-12', unpaid(days));
      runs.more = { joiningDate: parseDay(joiningDate) };
      return pointsOf(runs.calculate('2027-01'));
    };
    expect(points('2026-12-11', '2024-03-04')).toEqual([[
      'EMPLOYED_CHANGED', 'December 2026 was paid for 1 to 11 December. By the record it is 1 to 31 December now, and pay does not follow by itself. Type the difference as an earning.',
    ]]);
    expect(points(null, '2026-12-12')).toEqual([[
      'EMPLOYED_CHANGED', 'December 2026 was paid for 1 to 31 December. By the record it is 12 to 31 December now, and pay does not follow by itself. Put the unpaid days of December 2026 right: 11 more.',
    ]]);
    // Once that is done, nobody asks again.
    expect([points(null, '2026-12-12', 11), points(null, '2024-03-04')]).toEqual([[], []]);
  });

  it('arrears that are typed and found', () => {
    const runs = twoMonths().type('2027-01', amountOf('ARREARS_BY_HAND', 4_000));
    raise(runs);
    expect(pointsOf(runs.calculate('2027-01'))).toEqual([['ARREARS_TWICE', 'Arrears of ₹4,000 are typed, and ₹4,000 were found for November 2026 and December 2026. Is it the same money?']]);
  });

  it('a change that begins before the months that are looked at', () => {
    const runs = new Runs({ entries: [basic()] });
    for (let at = 0; at < 14; at += 1) {
      const month = monthText(new Date(Date.UTC(2026, 10 + at, 1)));
      runs.finish(month, `${month}-28`);
    }
    raise(runs, 20_000, '2028-01-15');
    const result = runs.calculate('2028-01');
    expect(pointsOf(result)).toEqual([['TOO_FAR_BACK', 'The pay changed from 1 November 2026 on. Only the months from January 2027 on are worked out again: type the rest as arrears.']]);
    expect(linesOf(slipsOf(result)).filter((line) => line.startsWith('Arrears'))).toHaveLength(12);
  });
});

it('an advance gets the room that is left, and a deduction after it waits', () => {
  const runs = twoMonths({ more: TAXED });
  runs.advance('advance', 36_000, 6_000, '2027-01').type('2027-01', amountOf('DEDUCTION', 2_000, 'damage'));
  const [slip] = runs.finish('2027-01', '2027-02-01');
  expect(linesOf([slip])).toEqual(['Basic pay 18000.00', 'PF 2160.00', 'ESI 135.00', 'Professional tax 1250.00', 'Advance of 3 November 2026 5455.00', 'Damage 0.00']);
  expect(netsOf([slip])).toEqual(['2027-01 9000.00']);
  expect(detailOf(slip, 'ADVANCE')).toEqual([{ of: 'ADVANCE', givenOn: '2026-11-03', open: '36000.00', asked: '6000.00', left: '30545.00' }]);
  expect(runs.debts.find(({ kind }) => kind === 'OTHER')).toMatchObject({ month: monthStart('2027-01'), amount: new Prisma.Decimal(2_000) });
});
