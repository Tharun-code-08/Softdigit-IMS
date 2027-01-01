import { expect, it } from 'vitest';
import type { EmployeePayslip, PayslipVersion } from './pay-types';
import { payslipRowId, payslipRows, payslipState, payslipSteps, payslipTitle, releasedText } from './person-payslips';

const version = (more: Partial<PayslipVersion> = {}): PayslipVersion => ({ version: 1, payslipId: 'p1', releasedAt: '2027-02-05T06:00:00.000Z', releasedBy: 'Meena Iyer', openedAt: null, takenBackAt: null, file: 'READY', ...more });
const slips: EmployeePayslip[] = [
  { month: '2027-02', runId: 'r2', type: 'LEAVER', versions: [version({ payslipId: 'p2', file: 'MAKING' })] },
  { month: '2027-01', runId: 'r1', type: 'MONTHLY', versions: [version({ version: 2, openedAt: '2027-02-07T06:00:00.000Z' }), version({ takenBackAt: '2027-02-06T06:00:00.000Z' })] },
];
const rows = payslipRows(slips);

it('every version of a payslip is a row of its own, the newest month first', () => {
  expect(rows.map(payslipTitle)).toEqual(['February 2027, Final pay', 'January 2027', 'January 2027']);
  expect(rows.map(payslipRowId)).toEqual(['r2:2027-02:1', 'r1:2027-01:2', 'r1:2027-01:1']);
  expect(rows.map(payslipState)).toEqual(['The PDF is being made', 'Opened in the app on 7 Feb 2027', 'Taken back on 6 Feb 2027']);
  expect([payslipState({ ...rows[1], openedAt: null }), releasedText(rows[0])]).toEqual(['Not opened in the app yet', '5 Feb 2027, Meena Iyer']);
});

it('has its file once that is made, and one that was taken back goes to nobody', () => {
  const all = { takesFiles: true, mayEmail: true };
  expect(rows.map((row) => payslipSteps(row, all))).toEqual([{ hasFile: false, canEmail: false }, { hasFile: true, canEmail: true }, { hasFile: true, canEmail: false }]);
  expect([payslipSteps(rows[1], { takesFiles: false, mayEmail: true }), payslipSteps(rows[1], { takesFiles: true, mayEmail: false })]).toEqual([{ hasFile: false, canEmail: false }, { hasFile: true, canEmail: false }]);
});
