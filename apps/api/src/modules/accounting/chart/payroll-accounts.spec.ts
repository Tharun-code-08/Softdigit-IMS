import type { Prisma } from '@prisma/client';
import { REQUIRED_ACCOUNT_KEYS } from '../core/required-accounts';
import { accountsToMake, type ChartAccount, makePayrollAccounts, PAYROLL_ACCOUNTS } from './payroll-accounts';
import { flattenChartTemplate } from './templates/chart-template';
import { INDIA_STANDARD_CHART } from './templates/india-standard';

const CHART: ChartAccount[] = flattenChartTemplate(INDIA_STANDARD_CHART).map(({ code, name, key, type, isGroup, rootType }) =>
  ({ id: code, code, name, templateKey: key, accountType: type, isGroup, rootType, isActive: true, isFrozen: false, currency: null, mergedIntoId: null }));
const own = (code: string, more: Partial<ChartAccount> = {}): ChartAccount => ({ ...CHART[0], id: `own ${code}`, code, name: 'Own', templateKey: null, isGroup: false, rootType: 'LIABILITY', accountType: null, ...more });
const codes = (chart: ChartAccount[]) => accountsToMake(chart).map(({ code }) => code);
const OWED = ['2171', '2172', '2173', '2174', '2175', '2176', '2177'];
const COST = ['5225', '5226', '5227'];

it('are eleven, of which no other posting needs one', () => {
  expect(PAYROLL_ACCOUNTS.map(({ code, parentCode, name, templateKey, rootType, accountType }) => [code, parentCode, name, templateKey, rootType, accountType])).toEqual([
    ['2170', '2100', 'Payroll Dues', null, 'LIABILITY', null],
    ['2171', '2170', 'Net Salary Payable', 'salary_payable', 'LIABILITY', null],
    ['2172', '2170', 'PF Payable', 'pf_payable', 'LIABILITY', null],
    ['2173', '2170', 'ESI Payable', 'esi_payable', 'LIABILITY', null],
    ['2174', '2170', 'Professional Tax Payable', 'pt_payable', 'LIABILITY', null],
    ['2175', '2170', 'Welfare Fund Payable', 'lwf_payable', 'LIABILITY', null],
    ['2176', '2170', 'Income Tax on Salary Payable', 'salary_tds_payable', 'LIABILITY', null],
    ['2177', '2170', 'Other Salary Deductions Payable', 'salary_other_payable', 'LIABILITY', null],
    ['5225', '5200', 'Employer PF and Charges', 'employer_pf', 'EXPENSE', 'EXPENSE_ACCOUNT'],
    ['5226', '5200', 'Employer ESI', 'employer_esi', 'EXPENSE', 'EXPENSE_ACCOUNT'],
    ['5227', '5200', 'Employer Welfare Fund', 'employer_lwf', 'EXPENSE', 'EXPENSE_ACCOUNT'],
  ]);
  const taken = new Set<string | null>([...REQUIRED_ACCOUNT_KEYS, ...CHART.map(({ templateKey }) => templateKey).filter(Boolean)]);
  expect(PAYROLL_ACCOUNTS.filter(({ templateKey }) => templateKey && taken.has(templateKey))).toEqual([]);
});

it.each([
  ['a chart without them', CHART, ['2170', ...OWED, ...COST]],
  ['no chart', [], []],
  ['a code that is taken', [...CHART, own('2174')], ['2170', ...OWED.filter((code) => code !== '2174'), ...COST]],
  ['a key that is taken', [...CHART, own('2999', { templateKey: 'pt_payable' })], ['2170', ...OWED.filter((code) => code !== '2174'), ...COST]],
  ['the group is an ordinary account', [...CHART, own('2170')], COST],
  ['the group is of another root', [...CHART, own('2170', { isGroup: true, rootType: 'ASSET' })], COST],
  ['the group is there', [...CHART, own('2170', { isGroup: true })], [...OWED, ...COST]],
  ['no group of what is owed', CHART.filter(({ code }) => code !== '2100'), COST],
  ['all seven are taken, so no empty group', [...CHART, ...OWED.map((code) => own(code))], COST],
])('makes what is missing and fits: %s', (_, chart, made) => {
  expect(codes(chart)).toEqual(made);
});

it('makes them below their groups, and once', async () => {
  const stored: { id: string; code: string; parentId?: string }[] = CHART.map((account) => ({ ...account, id: account.code }));
  const glAccount = {
    findMany: jest.fn(async () => stored.map((account) => ({ ...account }))),
    createMany: jest.fn(async ({ data }: { data: { code: string; parentId: string }[] }) => { stored.push(...data.map((account) => ({ ...account, id: `made ${account.code}`, mergedIntoId: null }))); return { count: data.length }; }),
  };
  const tx = { glAccount } as unknown as Prisma.TransactionClient;
  await makePayrollAccounts(tx, 'c1', 'u1');
  await makePayrollAccounts(tx, 'c1', 'u1');
  expect(glAccount.createMany).toHaveBeenCalledTimes(2);
  const made = stored.slice(CHART.length);
  expect(made.map(({ code, parentId }) => [code, parentId])).toEqual([['2170', '2100'], ...OWED.map((code) => [code, 'made 2170']), ...COST.map((code) => [code, '5200'])]);
  expect(made[1]).toMatchObject({ companyId: 'c1', createdById: 'u1', templateKey: 'salary_payable' });
  expect(glAccount.createMany.mock.calls.every(([sent]) => (sent as { skipDuplicates?: boolean }).skipDuplicates)).toBe(true);
});
