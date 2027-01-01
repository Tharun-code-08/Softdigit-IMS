import { formatDate } from '@/lib/hr/dates';
import { dayOf } from '@/lib/hr/job-text';
import type { PayslipFile, PayslipRelease } from '@/lib/hr/pay-types';
import type { RunType } from '@/lib/hr/payroll-format';

/** How a payslip stands, and what its file is called. The website's features/hr/payslips. */

const FILE: Record<PayslipFile, string | null> = {
  READY: null, MAKING: 'The PDF is being made', LATE: 'The PDF could not be made yet. It is tried again by itself.',
  STORAGE_FULL: 'No PDF: the storage of the company is full. It is made once there is space again.', NO_SUBSCRIPTION: 'No PDF: the subscription of the company has ended. It is made once it runs again.',
};
/** Why there is no PDF. Null: there is one. */
export const fileText = (file: PayslipFile) => FILE[file];

/** Beside the month, for a payslip that is not the monthly one. */
export const PAYSLIP_TYPES: Record<RunType, string | null> = { MONTHLY: null, LEAVER: 'Final pay', EXTRA: 'Extra pay' };

/** How a payslip of a run stands: in one line, and below it what comes next. */
export function releaseText({ released, version, file, opened }: PayslipRelease): { state: string; more: string | null } {
  if (!released) return { state: 'Not released', more: version ? `Version ${version} was taken back` : null };
  return {
    state: `Released on ${formatDate(dayOf(released))}${version > 1 ? `, version ${version}` : ''}`,
    more: (file && fileText(file)) ?? (opened ? `Opened in the app on ${formatDate(dayOf(opened))}` : null),
  };
}

/** Without the name of the person: the file is seen wherever it is sent to. `toSign`: with lines to sign on. */
export const payslipFileName = ({ month, employeeCode }: { month: string; employeeCode: string }, toSign: boolean) =>
  `payslip-${month}-${employeeCode.replace(/[^A-Za-z0-9_-]+/g, '-')}${toSign ? '-to-sign' : ''}.pdf`;
/** `mark`: which run it is, and whose pay is in it (`markInName`, lib/hr/payment-text). */
export const allPayslipsName = (month: string, mark = '') => `payslips-${month}${mark}.zip`;

export const EMAIL_WORDS = {
  title: 'Send the payslip by email',
  done: 'Payslip sent',
  ask: "Is this the person's own address? The payslip goes there as a PDF. The text of the email has no amount.",
  noAddress: 'There is no email address in the record of this person. Add it first, or download the PDF.',
  noAnswer: 'No answer came back, so it may have been sent or not. The change history says whether it was.',
};
