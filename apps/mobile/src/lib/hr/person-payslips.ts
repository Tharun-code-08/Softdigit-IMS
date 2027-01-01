import { formatDate, formatMonth } from '@/lib/hr/dates';
import { dayOf } from '@/lib/hr/job-text';
import type { EmployeePayslip, PayslipVersion } from '@/lib/hr/pay-types';
import { fileText, PAYSLIP_TYPES } from '@/lib/hr/payslip-text';

/** Every payslip that one person was given. The website's features/hr/payslips/PayslipsTab. */
export type PayslipRow = PayslipVersion & Pick<EmployeePayslip, 'month' | 'runId' | 'type'>;
export const payslipRows = (payslips: readonly EmployeePayslip[]): PayslipRow[] => payslips.flatMap(({ versions, month, runId, type }) => versions.map((version) => ({ ...version, month, runId, type })));
export const payslipRowId = ({ runId, month, version }: PayslipRow) => `${runId}:${month}:${version}`;
/** "January 2027, Final pay" */
export const payslipTitle = ({ month, type }: Pick<PayslipRow, 'month' | 'type'>) => [formatMonth(month), PAYSLIP_TYPES[type]].filter(Boolean).join(', ');

export function payslipState({ takenBackAt, openedAt, file }: PayslipRow): string {
  if (takenBackAt) return `Taken back on ${formatDate(dayOf(takenBackAt))}`;
  return fileText(file) ?? (openedAt ? `Opened in the app on ${formatDate(dayOf(openedAt))}` : 'Not opened in the app yet');
}
export const releasedText = ({ releasedAt, releasedBy }: PayslipRow) => `${formatDate(dayOf(releasedAt))}, ${releasedBy}`;

/** The file is there only once it was made. One that was taken back can still be looked at, and goes to nobody. */
export const payslipSteps = ({ file, takenBackAt }: PayslipRow, { takesFiles, mayEmail }: { takesFiles: boolean; mayEmail: boolean }) => {
  const hasFile = takesFiles && file === 'READY';
  return { hasFile, canEmail: hasFile && mayEmail && takenBackAt === null };
};

export const PAYSLIP_WORDS = {
  none: 'No payslips yet',
  noneYet: 'A payslip shows here once it is released in an approved run of the new payroll.',
  recorded: 'Each download and each email is recorded in the change history.',
};
