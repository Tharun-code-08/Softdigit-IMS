import type { EmployeePayslip, PayslipFile, PayslipRelease } from '@/hooks/use-payslips';
import { formatRegionalDate } from '@/lib/format-money';

const FILE: Record<PayslipFile, string | null> = {
  READY: null, MAKING: 'The PDF is being made', LATE: 'The PDF could not be made yet. It is tried again by itself.',
  STORAGE_FULL: 'No PDF: the storage of the company is full. It is made once there is space again.', NO_SUBSCRIPTION: 'No PDF: the subscription of the company has ended. It is made once it runs again.',
};
export const fileText = (file: PayslipFile) => FILE[file];

export const TYPES: Record<EmployeePayslip['type'], string | null> = { MONTHLY: null, LEAVER: 'Final pay', EXTRA: 'Extra pay' };

const versionText = (version: number) => (version > 1 ? `, version ${version}` : '');

/** How a payslip of a run stands: in one line, and below it what comes next. */
export function releaseText({ released, version, file, opened }: PayslipRelease): { state: string; more: string | null } {
  if (!released) return { state: 'Not released', more: version ? `Version ${version} was taken back` : null };
  return {
    state: `Released on ${formatRegionalDate(released)}${versionText(version)}`,
    more: (file && fileText(file)) ?? (opened ? `Opened in the app on ${formatRegionalDate(opened)}` : null),
  };
}
