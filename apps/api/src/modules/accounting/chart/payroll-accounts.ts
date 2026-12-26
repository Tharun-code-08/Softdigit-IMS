import { type GlAccount, type Prisma } from '@prisma/client';

/**
 * The accounts of the new payroll. A chart gets them when the company starts that payroll, so a company without it never sees them:
 * they are in no template, and no posting outside payroll needs them.
 */

/** An account of a chart, or with `id` null one that can still be made. */
export type ChartAccount = Pick<GlAccount, 'code' | 'name' | 'rootType' | 'accountType' | 'isGroup' | 'isActive' | 'isFrozen' | 'currency' | 'templateKey' | 'mergedIntoId'> & { id: string | null };
export type NewAccount = ChartAccount & { id: null; parentCode: string };

const FRESH = { id: null, isActive: true, isFrozen: false, currency: null, mergedIntoId: null } as const;
const GROUP: NewAccount = { ...FRESH, code: '2170', parentCode: '2100', name: 'Payroll Dues', templateKey: null, rootType: 'LIABILITY', accountType: null, isGroup: true };
// Without a type: PAYABLE would ask for a supplier on each line.
const owed = (code: string, name: string, templateKey: string): NewAccount => ({ ...FRESH, code, parentCode: GROUP.code, name, templateKey, rootType: 'LIABILITY', accountType: null, isGroup: false });
const cost = (code: string, name: string, templateKey: string): NewAccount => ({ ...FRESH, code, parentCode: '5200', name, templateKey, rootType: 'EXPENSE', accountType: 'EXPENSE_ACCOUNT', isGroup: false });

/** Parents before their children. */
export const PAYROLL_ACCOUNTS: readonly NewAccount[] = [
  GROUP,
  owed('2171', 'Net Salary Payable', 'salary_payable'),
  owed('2172', 'PF Payable', 'pf_payable'),
  owed('2173', 'ESI Payable', 'esi_payable'),
  owed('2174', 'Professional Tax Payable', 'pt_payable'),
  owed('2175', 'Welfare Fund Payable', 'lwf_payable'),
  owed('2176', 'Income Tax on Salary Payable', 'salary_tds_payable'),
  owed('2177', 'Other Salary Deductions Payable', 'salary_other_payable'),
  cost('5225', 'Employer PF and Charges', 'employer_pf'),
  cost('5226', 'Employer ESI', 'employer_esi'),
  cost('5227', 'Employer Welfare Fund', 'employer_lwf'),
];

/** Those that this chart does not have and can take: code and key are free, and the parent is a group of the same root. */
export function accountsToMake(chart: readonly ChartAccount[]): NewAccount[] {
  const codes = new Map(chart.map((account) => [account.code, account]));
  const keys = new Set(chart.map(({ templateKey }) => templateKey));
  const isGroupOf = (code: string, rootType: NewAccount['rootType']) => { const found = codes.get(code); return !!found?.isGroup && found.rootType === rootType; };
  const makesGroup = !codes.has(GROUP.code) && isGroupOf(GROUP.parentCode, GROUP.rootType);
  const accounts = PAYROLL_ACCOUNTS.filter(({ code, templateKey, parentCode, rootType, isGroup }) =>
    !isGroup && !codes.has(code) && !keys.has(templateKey) && (isGroupOf(parentCode, rootType) || (makesGroup && parentCode === GROUP.code)));
  // An empty group helps nobody.
  return makesGroup && accounts.some(({ parentCode }) => parentCode === GROUP.code) ? [GROUP, ...accounts] : accounts;
}

const AS_CHART = { id: true, code: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true, isFrozen: true, currency: true, templateKey: true, mergedIntoId: true } satisfies Prisma.GlAccountSelect;
export const loadChart = (db: Prisma.TransactionClient, companyId: string): Promise<(ChartAccount & { id: string })[]> => db.glAccount.findMany({ where: { companyId }, orderBy: { code: 'asc' }, select: AS_CHART });

/**
 * Makes what is missing. Without the lock of the books, which would stop every sale until the caller is done: two at once are kept
 * apart by the unique code and key, and whoever comes second reads the chart again.
 */
export async function makePayrollAccounts(tx: Prisma.TransactionClient, companyId: string, userId: string): Promise<void> {
  const make = async (wanted: NewAccount[], chart: ChartAccount[]) => {
    const idOf = (code: string) => chart.find((account) => account.code === code)?.id;
    const data = wanted.flatMap(({ id: _id, parentCode, mergedIntoId: _merged, ...account }) => { const parentId = idOf(parentCode); return parentId ? [{ ...account, companyId, parentId, createdById: userId }] : []; });
    if (data.length) await tx.glAccount.createMany({ data, skipDuplicates: true });
  };
  let chart = await loadChart(tx, companyId);
  const group = accountsToMake(chart).filter(({ isGroup }) => isGroup);
  if (group.length) {
    await make(group, chart);
    chart = await loadChart(tx, companyId);
  }
  await make(accountsToMake(chart).filter(({ isGroup }) => !isGroup), chart);
}
