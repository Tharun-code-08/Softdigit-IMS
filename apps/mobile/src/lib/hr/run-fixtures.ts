import type { InputPerson, NumberKind, PayInput } from '@/lib/hr/input-types';
import type { ListedRun } from '@/lib/hr/pay-types';
import type { Finding, FullPayslip, FullRun, OldRun, PaymentAccount, PaymentFile, RunCheck, RunPayment, RunPayments } from '@/lib/hr/run-types';

/** Made-up payroll runs for the tests. */
const person = (id: string, name: string) => ({ id, name, employeeCode: `EMP-${id}` });
export const listed = (more: Partial<ListedRun> = {}): ListedRun => ({ id: 'r1', periodYear: 2027, periodMonth: 1, month: '2027-01', status: 'DRAFT', ...more });
export const slip = (id: string, name: string, more: Partial<FullPayslip> = {}): FullPayslip =>
  ({ id: `p${id}`, employeeId: id, employee: person(id, name), month: '2027-01', gross: '18000.00', deductions: '9000.00', net: '9000.00', lines: [], lastMonthNet: null, causes: [], facts: null, ...more });
export const fullRun = (more: Partial<FullRun> = {}): FullRun => ({
  ...listed(), method: 'FULL', actions: ['generate', 'review'], payDue: '2027-02-05', paid: 'NONE', cannotApprove: null, grossTotal: '72000.00', deductionsTotal: '32339.00', netTotal: '39661.00', employeeCount: 5,
  notCalculated: [], payGaps: [], ownerOnlyCount: 0, outOfDate: false, calculation: 'c1', reviewedAt: null, payslips: [slip('1', 'Asha Rao')], ...more,
});
export const inReview = (more: Partial<FullRun> = {}) => fullRun({ status: 'REVIEW', actions: ['approve', 'return'], reviewedAt: '2027-02-01T05:00:00.000Z', ...more });
/** The server leaves `method` out. */
export const oldRun = (more: Partial<OldRun> = {}): OldRun => ({ ...listed(), method: undefined, actions: ['generate', 'review'], netTotal: '6400.50', payslips: [], ...more });

export const point = (code: string, employeeId: string | null, name: string | null, more: Partial<Finding> = {}): Finding => ({ code, employeeId, name, text: `${code}.`, link: employeeId && `/hr/employees/${employeeId}`, hash: `${code}-${employeeId}`, ...more });
export const check = (more: Partial<RunCheck> = {}): RunCheck => ({ calculation: 'c1', reviewedAt: null, upToDate: true, mustFix: [], lookAt: [], since: null, salaryChanged: [], comparedWith: '2026-12', unread: 0, ...more });
/** An approved run, whose people are paid one by one. */
export const approved = (more: Partial<FullRun> = {}) => fullRun({ status: 'APPROVED', actions: ['return', 'release'], ...more });
export const account = (id: string, ending = '6781'): PaymentAccount => ({ id, holder: 'As in the bank', ending, ifsc: 'HDFC0000123' });
export const payment = (id: string, name: string, more: Partial<RunPayment> = {}): RunPayment => ({
  id, employee: person(id, name), amount: '9000.00', state: 'OPEN', mayChange: true, mayPutInFile: true, isOwn: false, givesPayslip: true, isHidden: false, how: null, paidOn: null, reference: null, undoneOn: null, reason: null, inBooks: false, bank: null,
  fileId: null, inFiles: [], account: null, accountNow: account(`a${id}`), upi: null, problem: null, other: null, ...more,
});
export const bankFile = (no: number, more: Partial<PaymentFile> = {}): PaymentFile => ({ id: `f${no}`, no, own: false, format: 'xlsx', people: 2, total: '16598.00', gone: 0, by: 'Meena Iyer', at: '2027-02-04T04:44:00.000Z', ...more });
export const payments = (more: Partial<RunPayments> = {}): RunPayments => ({ made: true, withOwner: false, paid: 'NONE', mayRecord: true, mayMakeFile: true, seesAccounts: true, payments: [payment('1', 'Asha Rao')], payslipsLeft: [], files: [], ...more });

export const typedInput = (id: string, kind: PayInput['kind'], more: Partial<PayInput> = {}): PayInput => ({ id, kind, component: null, amount: null, number: null, reason: 'From the register', by: 'Meena Iyer', at: '2027-01-30T06:00:00.000Z', ...more });
/** The numbers of somebody who is paid per month. */
export const PER_MONTH: NumberKind[] = ['UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED'];
export const inputPerson = (id: string, name: string, more: Partial<InputPerson> = {}): InputPerson => ({ employee: person(id, name), mayType: true, employedDays: 31, takes: PER_MONTH, withoutExtras: [], inputs: [], state: 'OPEN', ...more });

/** As the API client throws it. */
export const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
export const noAnswer = { isAxiosError: true, message: 'Network Error' };
