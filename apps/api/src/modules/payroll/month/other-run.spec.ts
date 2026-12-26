import { entry } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import { amountOf, numberOf } from './month.testing';
import type { Slip } from './person-run';
import { linesOf, netsOf, Runs, type Told } from './run.testing';

/** Everybody here is in PF with pension and in ESI, and free from professional tax, unless a test says otherwise. */
const basic = (amount = 18_000, from = '2026-01-01', more: Parameters<typeof entry>[3] = {}) => entry('basic', amount, from, more);
const TAXED = { isFree: false, choices: [{ halfYear: parseDay('2026-10-01'), amount: 1_250, proposed: null, notBefore: null }] };
const runsFrom = (firstMonth: string, told: Told = {}) => new Runs({ entries: [basic()], ...told, company: { firstMonth: monthStart(firstMonth), ...told.company } });

type Result = ReturnType<Runs['calculateOther']>;
const slipsOf = (result: Result): Slip[] => {
  if (!result || 'problem' in result) throw new Error(JSON.stringify(result));
  return result.slips;
};
const problemOf = (result: Result) => (result && 'problem' in result ? [result.problem.code, result.problem.text] : result);
const pointsOf = (result: Result) => (result && 'points' in result ? result.points.map(({ code, text }) => [code, text]) : result);
/** "2160 1499 661 90; 135 585" for each month that a payslip has a row for. */
const rowsOf = ({ statutory }: Slip) => Object.fromEntries(statutory.map(({ month, pf, esi }) => [monthText(month), `${pf?.employee} ${pf?.pension} ${pf?.employer} ${pf?.insurance}; ${esi?.employee} ${esi?.employer}`]));

describe('the last pay of somebody who leaves on 11 December', () => {
  const LAST = '2026-12-11';
  const leaves = (firstMonth: string) => runsFrom(firstMonth, { more: { ...TAXED, exitDate: parseDay(LAST), status: 'ON_NOTICE' } }).advance('a', 4_000, 4_000, '2026-12');
  const leave = (payBefore: number, days: number | string = 5) => [numberOf('LEAVE_DAYS', days), numberOf('DAYS_WORKED', 77), amountOf('PAY_BEFORE', payBefore)];
  const run = (runs: Runs, typed = leave(54_000)) => runs.calculateOther('2026-12', { type: 'LEAVER', lastDay: LAST, typed });

  it('has the days worked, the unused leave, all tax that is open, and as much of the advance as fits', () => {
    const result = run(leaves('2026-12'));
    expect(linesOf(slipsOf(result))).toEqual(['Basic pay 6387.10', 'Unused leave 3506.49', 'PF 766.00', 'ESI 48.00', 'Professional tax 1250.00', 'Advance of 3 November 2026 1129.55']);
    expect(netsOf(slipsOf(result))).toEqual(['2026-12 6700.04']);
    expect(rowsOf(slipsOf(result)[0])).toEqual({ '2026-12': '766 532 234 32; 48 208' });
    expect(pointsOf(result)).toEqual([['LEFT_OWED', '₹2,870.45 of the advance is left. It is not taken from this pay: collect it, and record it on the page Advances.']]);
  });

  it('takes the pay of months that are paid from their payslips', () => {
    const runs = leaves('2026-10');
    runs.finish('2026-10', '2026-11-01');
    runs.finish('2026-11', '2026-12-01');
    const [slip] = slipsOf(run(runs, leave(18_000)));
    expect([netsOf([slip]), slip.lines[1].detail]).toEqual([['2026-12 6700.04'], { of: 'LEAVE', days: '5', pay: '54000.00', worked: '77', from: '2026-09', to: '2026-11' }]);
  });

  it('pays every open month, also one whose own run is still a draft, and takes tax and advance with the oldest', () => {
    const slips = slipsOf(run(leaves('2026-11'), leave(36_000)));
    expect(netsOf(slips)).toEqual(['2026-11 10455.00', '2026-12 9079.59']);
    expect(slips.map(({ holdsMonth }) => holdsMonth)).toEqual([true, true]);
    expect(linesOf(slips.slice(1))).toEqual(['Basic pay 6387.10', 'Unused leave 3506.49', 'PF 766.00', 'ESI 48.00']);
  });

  it('asks for the leave before anything is paid, and for nothing else when none is left', () => {
    expect(problemOf(run(leaves('2026-12'), []))).toEqual(['LEAVE_DAY_UNKNOWN', 'Type how many days of earned leave are left. 0 when none are.']);
    expect(problemOf(run(leaves('2026-12'), [numberOf('LEAVE_DAYS', 5)]))).toEqual(['LEAVE_DAY_UNKNOWN', 'Type on how many days Asha Rao worked from September to November 2026.']);
    expect(linesOf(slipsOf(run(leaves('2026-12'), [numberOf('LEAVE_DAYS', 0)])))).not.toContainEqual(expect.stringMatching(/^Unused leave/));
  });

  it('a month from which somebody was left out is paid here', () => {
    const runs = leaves('2026-12').type('2026-12', { ...numberOf('UNPAID_DAYS', 0), kind: 'LEAVE_OUT', number: null });
    expect(netsOf(slipsOf(run(runs)))).toEqual(['2026-12 6700.04']);
  });

  it('a second run has only what is typed for it', () => {
    const runs = leaves('2026-12');
    runs.finishOther('2026-12', '2026-12-12', { type: 'LEAVER', lastDay: LAST, typed: leave(54_000) });
    // The advance is open still, and there is no pay that counts from which it could be taken.
    const second = runs.calculateOther('2026-12', { type: 'LEAVER', lastDay: LAST, isLeavePaid: true, typed: [amountOf('GRATUITY', 50_000)] });
    const [slip] = slipsOf(second);
    expect([linesOf([slip]), netsOf([slip]), slip.holdsMonth, rowsOf(slip)]).toEqual([['Gratuity 50000.00'], ['2026-12 50000.00'], false, { '2026-12': 'undefined undefined undefined undefined; undefined undefined' }]);
  });

  it('books pay that was too much also when nothing else is in the run, and names every debt', () => {
    const runs = runsFrom('2026-12').advance('a', 4_000, 4_000, '2027-01');
    runs.finish('2026-12', '2027-01-01');
    runs.more = { exitDate: parseDay('2026-12-20'), status: 'EXITED' };
    runs.type('2026-12', numberOf('UNPAID_DAYS', 11));
    const last = (typed: ReturnType<typeof numberOf>[]) => runs.calculateOther('2026-12', { type: 'LEAVER', lastDay: '2026-12-20', typed });
    const [slip] = slipsOf(last([numberOf('LEAVE_DAYS', 0)]));
    // 18,000 less 18,000 × 20 ÷ 31.
    expect(slip.lines.find(({ kind }) => kind === 'OVERPAID')).toMatchObject({ detail: { found: true, open: '6387.10', left: '6387.10' } });
    expect(netsOf([slip])).toEqual(['2026-12 0.00']);
    expect(pointsOf(last([numberOf('LEAVE_DAYS', 0)]))).toEqual([
      ['LEFT_OWED', '₹4,000 of the advance is left. It is not taken from this pay: collect it, and record it on the page Advances.'],
      ['LEFT_OWED', '₹6,387.10 of what was overpaid in December 2026 is left. It is not taken from this pay: collect it, and record it on the page Advances.'],
    ]);
    // Without anything too much there is no payslip, and the advance is named all the same.
    runs.takeOut('2026-12', 'UNPAID_DAYS');
    runs.more = {};
    const none = runs.calculateOther('2026-12', { type: 'EXTRA' });
    expect(pointsOf(none)).toEqual([['LEFT_OUT', expect.any(String)]]);
    runs.more = { exitDate: parseDay('2026-12-31'), status: 'EXITED' };
    expect(pointsOf(runs.calculateOther('2026-12', { type: 'LEAVER', lastDay: '2026-12-31', typed: [numberOf('LEAVE_DAYS', 0)] }))).toEqual([['LEFT_OUT', expect.any(String)], ['LEFT_OWED', expect.stringMatching(/^₹4,000 of the advance is left\./)]]);
    expect(pointsOf(runs.calculateOther('2026-12', { type: 'EXTRA' }))).toEqual([['LEFT_OUT', expect.any(String)], ['LEFT_OWED', '₹4,000 of the advance is left. An extra run does not take it: the leaver run does.']]);
  });

  it('values a day of leave with what an extra run has paid for a month that this one pays', () => {
    const runs = runsFrom('2026-10', { more: { exitDate: parseDay('2026-12-04'), status: 'ON_NOTICE' } });
    runs.finish('2026-10', '2026-11-01');
    runs.finishOther('2026-11', '2026-11-10', { type: 'EXTRA', typed: [amountOf('EARNING', 5_000, 'bonus')] });
    const slips = slipsOf(runs.calculateOther('2026-12', { type: 'LEAVER', lastDay: '2026-12-04', typed: leave(18_000) }));
    // (18,000 + 18,000 + 23,000) × 5 ÷ 77.
    expect(linesOf(slips)).toContain('Unused leave 3831.17');
  });

  it('pays leave that was forgotten in a run before, and does not ask for it', () => {
    const runs = leaves('2026-12');
    runs.finishOther('2026-12', '2026-12-12', { type: 'LEAVER', lastDay: LAST, typed: [numberOf('LEAVE_DAYS', 0)] });
    expect(linesOf(slipsOf(runs.calculateOther('2026-12', { type: 'LEAVER', lastDay: LAST, isLeavePaid: true, typed: leave(54_000) })))).toContain('Unused leave 3506.49');
    expect(pointsOf(runs.calculateOther('2026-12', { type: 'LEAVER', lastDay: LAST, isLeavePaid: true }))).toContainEqual(['LEFT_OUT', expect.any(String)]);
  });

  it('is not calculated for another last working day than the one of the record', () => {
    const runs = leaves('2026-12');
    runs.more = { ...runs.more, exitDate: parseDay('2026-12-20') };
    expect(problemOf(run(runs))).toEqual(['LAST_DAY_CHANGED', 'The last working day of Asha Rao is 20 December 2026 now, and this run was made for 11 December 2026. Delete it, and start another one.']);
    runs.more = { ...runs.more, exitDate: null, status: 'ACTIVE' };
    expect(problemOf(run(runs))).toEqual(['LAST_DAY_CHANGED', 'Asha Rao has no last working day any more, and this run was made for 11 December 2026. Delete it.']);
  });

  it('leads to the earlier month that a point is about, and leaves one that the Owner keeps to the Owner', () => {
    const runs = leaves('2026-11').type('2026-11', numberOf('UNPAID_DAYS', 40));
    const result = run(runs, leave(36_000));
    expect(result && 'problem' in result && result.problem).toMatchObject({ code: 'INPUT_DOES_NOT_FIT', link: '/hr/payroll/runs/other?part=Inputs&open=asha&of=2026-11' });
    const kept = leaves('2026-11');
    // The run of HR is finished without her, and a draft of the Owner's has her place.
    kept.ownersDrafts = ['2026-11'];
    kept.finished.push({ id: 'november', month: monthStart('2026-11'), ownerOnly: false });
    const told = (isOwner: boolean) => problemOf(kept.calculateOther('2026-12', { type: 'LEAVER', lastDay: LAST, typed: leave(36_000) }, isOwner));
    expect(told(false)).toEqual(['NOT_IN_RUN', 'The Owner has a month that this last pay needs. Ask the Owner.']);
    expect(told(true)).toEqual(['NOT_IN_RUN', 'Your own run for November 2026 still has to pay Asha Rao. Finish that one first, and calculate this one again.']);
  });

  it('says that leave was paid before, and tells of a run of the Owner nobody else', () => {
    const before = (ownerOnly: boolean) => leaves('2026-12').calculateOther('2026-12', { type: 'LEAVER', lastDay: LAST, typed: leave(54_000), leaveBefore: { id: 'l', month: monthStart('2026-11'), days: numberOf('LEAVE_DAYS', 5).number!, ownerOnly } });
    const noteOf = (result: Result) => (result && 'points' in result ? result.points.find(({ code }) => code === 'LEAVE_PAID_BEFORE') : undefined);
    expect(noteOf(before(false))).toEqual({ code: 'LEAVE_PAID_BEFORE', text: '5 days of leave were already paid with the leaver run of November 2026.', link: '/hr/payroll/runs/l', onlyHr: false });
    expect(noteOf(before(true))).toMatchObject({ onlyOwner: true });
  });
});

describe('an extra run', () => {
  const extra = (runs: Runs, month: string, ...typed: ReturnType<typeof amountOf>[]) => runs.calculateOther(month, { type: 'EXTRA', typed });
  const allowance = () => amountOf('EARNING', 5_000, 'bonus');
  const inFull = () => amountOf('ARREARS_BY_HAND', 5_000);

  it('before the monthly one: PF and ESI of both together are those of the whole month', () => {
    const runs = runsFrom('2027-01');
    const [first] = runs.finishOther('2027-01', '2027-01-20', { type: 'EXTRA', typed: [allowance()] });
    expect([netsOf([first]), rowsOf(first), first.holdsMonth]).toEqual([['2027-01 4681.00'], { '2027-01': '300 208 92 13; 19 82' }, false]);
    const result = runs.calculate('2027-01');
    if (!result || 'problem' in result) throw new Error('No payslip');
    expect([netsOf(result.slips), rowsOf(result.slips[0])]).toEqual([['2027-01 16024.00'], { '2027-01': '1860 1291 569 77; 116 503' }]);
    expect(result.slips[0].lines.find(({ kind }) => kind === 'PF')!.detail).toEqual({ of: 'PF', percent: 12, wages: '18000.00', on: 'WAGES', before: '300.00' });
  });

  it('after the monthly one: only what the bonus adds', () => {
    const paid = () => { const runs = runsFrom('2027-01'); runs.finish('2027-01', '2027-02-01'); return runs; };
    expect(netsOf(slipsOf(extra(paid(), '2027-01', allowance())))).toEqual(['2027-01 5000.00']);
    const [slip] = slipsOf(extra(paid(), '2027-01', inFull()));
    expect([netsOf([slip]), linesOf([slip])]).toEqual([['2027-01 4362.00'], ['Arrears 5000.00', 'PF for January 2027 600.00', 'ESI for January 2027 38.00']]);
  });

  it('with a raise that was entered late as well, in one row for the month', () => {
    const runs = runsFrom('2026-12');
    runs.finish('2026-12', '2027-01-01');
    runs.entries = [...runs.entries, basic(20_000, '2026-12-01', { on: '2027-01-10' })];
    const [slip] = slipsOf(extra(runs, '2026-12', inFull()));
    expect(netsOf([slip])).toEqual(['2026-12 6122.00']);
    expect(rowsOf(slip)['2026-12']).toMatch(/^840 .*; 38 /);
    expect(slip.statutory).toHaveLength(1);
  });

  it('pays arrears at once, and the next monthly run nothing of them', () => {
    const runs = runsFrom('2026-11');
    runs.finish('2026-11', '2026-12-01');
    runs.finish('2026-12', '2027-01-01');
    runs.entries = [...runs.entries, basic(20_000, '2026-11-01', { on: '2027-01-10' })];
    expect(netsOf(runs.finishOther('2026-12', '2027-01-11', { type: 'EXTRA' }))).toEqual(['2026-12 3520.00']);
    expect(netsOf(runs.finish('2027-01', '2027-01-31'))).toEqual(['2027-01 17450.00']);
  });

  it('pays a month that its own run has missed, and leaves the deductions to the next monthly run', () => {
    const runs = runsFrom('2026-12', { entries: [basic(), entry('union', 100, '2026-01-01')] });
    // Its own run is still a draft.
    expect(pointsOf(extra(runs, '2026-12'))).toEqual([['LEFT_OUT', 'Has nothing in this run: nothing is typed for it, and no earlier month brings anything.']]);
    runs.finished.push({ id: 'december', month: monthStart('2026-12'), ownerOnly: false });
    const [slip] = runs.finishOther('2026-12', '2027-01-05', { type: 'EXTRA' });
    expect([slip.holdsMonth, linesOf([slip])]).toEqual([true, ['Basic pay 18000.00', 'PF 2160.00', 'ESI 135.00', 'Union fee 0.00']]);
    expect(slip.lines.at(-1)!.detail).toEqual({ of: 'CUT', asked: '100.00', left: '100.00', percent: null });
    expect(linesOf(runs.finish('2027-01', '2027-01-31')).filter((line) => line.startsWith('Union fee'))).toEqual(['Union fee 100.00', 'Union fee 100.00']);
  });

  it('leaves pay that was too much, debts and professional tax to the monthly run', () => {
    const runs = runsFrom('2026-12', { more: TAXED }).advance('a', 4_000, 1_000, '2026-12');
    runs.finish('2026-12', '2027-01-01');
    runs.type('2026-12', numberOf('UNPAID_DAYS', 2));
    expect(linesOf(slipsOf(extra(runs, '2026-12', allowance())))).toEqual(['Festival bonus 5000.00']);
  });

  it('is not for a month in which the person does not work here, nor of HR for one that the Owner has', () => {
    const runs = runsFrom('2027-01', { more: { exitDate: parseDay('2027-01-31'), status: 'EXITED' } });
    expect(problemOf(extra(runs, '2027-02', allowance()))).toEqual(['INPUT_DOES_NOT_FIT', 'Something is typed for this run, but Asha Rao does not work here in February 2027. Take it out.']);
    const hidden = runsFrom('2027-01', { isHidden: true });
    expect(hidden.calculateOther('2027-01', { type: 'EXTRA', typed: [allowance()] })).toBeNull();
    hidden.finish('2027-01', '2027-02-01', { ownerOnly: true });
    hidden.isHidden = false;
    expect(problemOf(extra(hidden, '2027-01', allowance()))).toEqual(['NOT_IN_RUN', 'The Owner has January 2027 of Asha Rao.']);
    expect(problemOf(hidden.calculateOther('2027-01', { type: 'EXTRA', typed: [allowance()] }, true))).toEqual(['NOT_IN_RUN', 'Your own run has January 2027 of Asha Rao. Asha Rao needs an extra run apart, made for people whose pay is hidden. Start this one again for the others.']);
    hidden.more = { exitDate: parseDay('2027-01-31'), status: 'EXITED' };
    expect(problemOf(hidden.calculateOther('2027-01', { type: 'LEAVER', lastDay: '2027-01-31', typed: [numberOf('LEAVE_DAYS', 0)] }, true))).toEqual(['NOT_IN_RUN', 'Your own run has January 2027 of Asha Rao. Delete this run and start it again: then it is one of your own.']);
  });
});
