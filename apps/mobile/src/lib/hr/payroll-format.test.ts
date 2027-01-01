import { describe, expect, it } from 'vitest';
import type { ListedRun } from './pay-types';
import { inOwnersRunText, isLateRun, isOtherRun, money, monthOf, noTotalText, percentText, periodOf, runInWords, runMarks, runPath, runStatus, rupees, titleOfRun, withMonth } from './payroll-format';

const run = (more: Partial<ListedRun> = {}): ListedRun => ({ id: 'r1', periodYear: 2027, periodMonth: 1, month: '2027-01', status: 'DRAFT', ...more });
const asha = [{ id: 'e1', name: 'Asha Rao' }];

describe('amounts', () => {
  it('never have half a decimal', () => {
    expect([money('6400.00'), money('6400.5'), money(null), money('')]).toEqual(['6,400', '6,400.50', '—', '—']);
    expect([rupees('410000'), rupees('-4295.00'), rupees(0), rupees(undefined)]).toEqual(['₹4,10,000', '-₹4,295', '₹0', '—']);
    expect([percentText('40', 'Basic pay'), percentText('40', null)]).toEqual(['40% of Basic pay', '40% of another part']);
  });

  it('say why there is none', () => {
    expect([noTotalText(), noTotalText(1), noTotalText(3)]).toEqual(['No total, because the pay of somebody is with the Owner.', 'No total, because the pay of 1 person is with the Owner.', 'No total, because the pay of 3 people is with the Owner.']);
    expect([inOwnersRunText(1), inOwnersRunText(2)]).toEqual(["1 person is in the Owner's run", "2 people are in the Owner's run"]);
  });
});

describe('a run', () => {
  it('has its month as the address writes it', () => {
    expect([monthOf(run()), periodOf('2026-12'), withMonth({ periodYear: 2026, periodMonth: 9, id: 'x' })]).toEqual(['2027-01', { periodYear: 2026, periodMonth: 12 }, { periodYear: 2026, periodMonth: 9, id: 'x', month: '2026-09' }]);
  });

  it('opens by its month only when it is the monthly one of HR', () => {
    expect([run(), run({ ownerOnly: true }), run({ type: 'LEAVER' }), run({ type: 'EXTRA' }), run({ type: 'MONTHLY' })].map((one) => [runPath(one), isOtherRun(one)])).toEqual([
      ['/hr/payroll/runs/2027-01', false], ['/hr/payroll/runs/r1', false], ['/hr/payroll/runs/r1', true], ['/hr/payroll/runs/r1', true], ['/hr/payroll/runs/2027-01', false],
    ]);
  });

  it('has a name for the page, and one inside a sentence', () => {
    const runs = [run(), run({ ownerOnly: true }), run({ type: 'LEAVER', people: asha }), run({ type: 'LEAVER' }), run({ type: 'EXTRA' }), run({ type: 'EXTRA', ownerOnly: true })];
    expect(runs.map(titleOfRun)).toEqual(['January 2027', 'Your own run, January 2027', 'Leaver run: Asha Rao', 'Leaver run: January 2027', 'Extra run, January 2027', 'Your own extra run, January 2027']);
    expect([runs[0], runs[2], runs[4]].map(runInWords)).toEqual(['January 2027 run', 'leaver run of Asha Rao', 'extra run of January 2027']);
  });

  it('says how far it is, and what kind it is', () => {
    expect([run(), run({ status: 'REVIEW' }), run({ status: 'APPROVED', paid: 'NONE' }), run({ status: 'APPROVED', paid: 'PART' }), run({ status: 'PAID', paid: 'ALL' })].map(runStatus)).toEqual(['run-draft', 'run-review', 'run-approved', 'run-part', 'run-paid']);
    expect([runMarks(run()), runMarks(run({ type: 'EXTRA', ownerOnly: true })), runMarks(run({ type: 'LEAVER' }))]).toEqual([[], ['extra-run', 'owner-run'], ['leaver-run']]);
  });

  it('is late once it is approved and its day is over, and only where there are payments', () => {
    const late = (more: Partial<ListedRun>) => isLateRun(run({ payDue: '2027-02-05', status: 'APPROVED', paid: 'NONE', ...more }), '2027-02-06');
    expect([late({}), late({ paid: 'PART' }), late({ paid: 'ALL' }), late({ paid: undefined }), late({ status: 'REVIEW' }), late({ payDue: '2027-02-06' }), late({ payDue: null })]).toEqual([true, true, false, false, false, false, false]);
  });
});
