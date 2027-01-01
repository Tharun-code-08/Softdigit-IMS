import { paise, sumOf } from '@/lib/hr/amounts';
import { addMonths, formatMonth, monthsBetween } from '@/lib/hr/dates';
import type { TableFormat } from '@/lib/hr/due-types';
import type { HrFileAsked } from '@/lib/hr/fetch-file';
import type { PayReportAbout, PayReportAsked, Register, RegisterRow, ShopCost } from '@/lib/hr/pay-report-types';
import type { PayReport } from '@/lib/hr/pay-types';
import { inOwnersRunText, people, rupees } from '@/lib/hr/payroll-format';
import { PAYSLIP_TYPES } from '@/lib/hr/payslip-text';
import type { SortColumn } from '@/lib/hr/sort-rows';

/** The salary register and the cost by shop. The website's features/hr/reports/PayReportPage. Every amount is the server's. */

export const PAY_REPORT_NAMES = ['salary-register', 'cost-by-shop'] as const satisfies readonly PayReport[];
export const PAY_REPORTS: Record<PayReport, { title: string; subtitle: string }> = {
  'salary-register': { title: 'Salary register', subtitle: 'Every payslip of the approved payroll runs, line by line.' },
  'cost-by-shop': { title: 'Cost by shop', subtitle: 'What the pay of each shop costs, with what the company pays on top.' },
};
export const PAY_REPORT_WORDS = {
  nothing: { title: 'No approved payroll', body: 'Payslips show here once the run of their month is approved. Choose other months or another shop.' },
  homeShop: 'A month of a person counts whole for the home shop at the end of that month, also when they worked in two shops.',
  leftOut: 'Only the Owner sees this pay, so it is not in this report.',
  /** To the Owner, whose reports have everybody. */
  holdsHidden: { title: 'Pay that only you see is in this report', body: 'It is in the file too. Nobody else gets it in theirs.' },
  exportFailed: 'Could not export the report',
  /** Of the whole report: the server adds them up, and a search takes only rows away. */
  totals: { gross: { label: 'Gross', caption: 'earnings' }, deductions: { label: 'Deductions', caption: 'taken off' }, net: { label: 'Net', caption: 'after deductions' } },
  adminCharge: { label: 'PF admin charge', caption: 'whole company' },
  cost: { label: 'Cost', caption: 'pay, and what the company pays on top' },
} as const;

/** Pay that only the Owner sees is in the report. Null: there is none, or nobody knows. */
export function holdsHiddenText({ holdsHidden }: Pick<PayReportAbout, 'holdsHidden'>): string | null {
  const { title, body } = PAY_REPORT_WORDS.holdsHidden;
  return holdsHidden ? `${title}. ${body}` : null;
}
/** The same before the Owner makes a file. An older server does not say whether somebody's pay is hidden in these months. */
export const ownersFileText = (about: Pick<PayReportAbout, 'holdsHidden'>): string | null =>
  (about.holdsHidden === undefined ? 'If you hid the pay of somebody in these months, it is in this file too. Nobody else gets it in theirs.' : holdsHiddenText(about));

/** At most so many months, the first and the last included. */
export const MOST_PAY_MONTHS = 12;
export type PayPeriod = Pick<PayReportAsked, 'from' | 'to'>;
/** The months in an address. Without any: last month, the newest one that can have an approved run on most days. */
export function payPeriodIn({ from, to }: Partial<PayPeriod>, today: string): PayPeriod {
  const last = to ?? from ?? addMonths(today.slice(0, 7), -1);
  return { from: from ?? last, to: last };
}
/** Why the server would refuse the months, or null. */
export function payPeriodProblem({ from, to }: PayPeriod): string | null {
  if (to < from) return 'The last month cannot be before the first one.';
  return addMonths(from, MOST_PAY_MONTHS - 1) < to ? `Choose at most ${MOST_PAY_MONTHS} months.` : null;
}
export const payPeriodText = ({ from, to }: PayPeriod) => (from === to ? formatMonth(from) : `${formatMonth(from)} to ${formatMonth(to)}`);

const YEARS_BACK = 3;
/** The months to choose from, the newest first. Those of a link are always among them. */
export function reportMonths(today: string, { from, to }: PayPeriod): string[] {
  const now = today.slice(0, 7);
  const [first, last] = [addMonths(now, -12 * YEARS_BACK), addMonths(now, 1)];
  const all = [first, last, from, to].sort();
  return monthsBetween(all[0], all[all.length - 1]);
}

export const leftOutText = (count: number) => (count > 0 ? `${inOwnersRunText(count)}. ${PAY_REPORT_WORDS.leftOut}` : null);
/** Only where the report shows what the company paid on top. */
export const olderPayrollText = (count: number) => (count > 0 ? `${count} ${count === 1 ? 'payslip is' : 'payslips are'} of the payroll of before, which does not know what the company paid on top. So that is not in the cost.` : null);

/** In the window before a file is made, while the page shows only some of the people. */
export const searchedText = (search: string) => `Only people with “${search}” in their name or number.`;

/** The server sends the payslips by month and then by name. */
export const registerColumns = (isRange: boolean): SortColumn<RegisterRow>[] => [
  ...(isRange ? [{ key: 'month', label: 'Month', of: ({ month }: RegisterRow) => month }] : []),
  { key: 'name', label: 'Employee', of: ({ name }) => name },
  { key: 'gross', label: 'Gross', of: ({ gross }) => paise(gross) },
  { key: 'net', label: 'Net', of: ({ net }) => paise(net) },
];
/** Below the name: "EMP-1, Final pay, January 2027". The month only where there is more than one. */
export const registerAbout = ({ employeeCode, type, month }: RegisterRow, isRange: boolean) => [employeeCode, PAYSLIP_TYPES[type], isRange && formatMonth(month)].filter(Boolean).join(', ');

export type AmountLine = { key: string; label: string; amount: string };
/** What stands on one payslip: a line of the register that it does not have is left out. An earning and a deduction can have one name, so then the deduction says so, as in the file. */
export function registerLines({ amounts }: RegisterRow, columns: Register['columns']): { earnings: AmountLine[]; deductions: AmountLine[] } {
  const earned = new Set(columns.filter(({ type }) => type === 'EARNING').map(({ name }) => name));
  const of = (side: 'EARNING' | 'DEDUCTION') => columns.flatMap(({ type, name }, at): AmountLine[] => {
    const amount = amounts[at] ?? null;
    return type !== side || amount === null ? [] : [{ key: `${type}:${name}`, label: side === 'DEDUCTION' && earned.has(name) ? `${name} (deduction)` : name, amount: rupees(amount) }];
  });
  return { earnings: of('EARNING'), deductions: of('DEDUCTION') };
}

export const shopOf = ({ shop }: Pick<ShopCost, 'shop'>) => shop?.name ?? 'No shop';
export const costId = ({ shop }: Pick<ShopCost, 'shop'>) => shop?.id ?? 'none';
/** The server sends the shops by name, and the people without one last. */
export const COST_COLUMNS: readonly SortColumn<ShopCost>[] = [
  { key: 'shop', label: 'Shop', of: ({ shop }) => shop?.name ?? '' },
  { key: 'people', label: 'People', of: ({ people: count }) => count },
  { key: 'total', label: 'Cost', of: ({ total }) => paise(total) },
];
export const costAbout = ({ people: count }: ShopCost) => people(count);
/** `rows`: every shop. What was taken back is there only where some shop has it: most months have none. */
export function costLines({ gross, takenBack, pf, pension, insurance, esi, welfareFund }: ShopCost, rows: readonly ShopCost[]): AmountLine[] {
  return [
    { key: 'gross', label: 'Gross pay', amount: rupees(gross) },
    ...(rows.some((row) => paise(row.takenBack ?? 0) > 0) ? [{ key: 'takenBack', label: 'Overpaid pay taken back', amount: rupees(takenBack) }] : []),
    // Nobody knows them for the payroll of before, which is no 0.
    { key: 'pf', label: 'PF, pension and insurance', amount: rupees(pf === null ? null : sumOf([pf, pension, insurance])) },
    { key: 'esi', label: 'ESI', amount: rupees(esi) },
    { key: 'welfare', label: 'Welfare fund', amount: rupees(welfareFund) },
  ];
}

export const payReportAddress = (report: PayReport) => `/payroll/reports/${report}`;
/** The server makes the file, and writes down who took it. Only the register can be searched. */
export const payReportFile = (report: PayReport, { from, to, shopId }: PayReportAsked, search: string, format: TableFormat): HrFileAsked => ({
  method: 'POST',
  path: `${payReportAddress(report)}/file`,
  body: { from, to, ...(shopId && { shopId }), ...(report === 'salary-register' && search.trim() && { search: search.trim() }), format },
  name: `${report}-${from}${from === to ? '' : `-to-${to}`}.${format}`,
});
