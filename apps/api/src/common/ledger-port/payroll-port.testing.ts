import type { PayrollPort } from './payroll-port';

/** A `PayrollPort` for specs, of a company without books: every method is a jest mock, and nothing is written. */
export function payrollPortStub(): { [K in keyof PayrollPort]: jest.Mock<ReturnType<PayrollPort[K]>, Parameters<PayrollPort[K]>> } {
  return {
    books: jest.fn().mockResolvedValue(null),
    makeAccounts: jest.fn().mockResolvedValue(undefined),
    accountRows: jest.fn().mockResolvedValue({ rows: [], choices: { COST: [], OWED: [], DEDUCTION: [], ADVANCE: [] } }),
    moneyAccounts: jest.fn().mockResolvedValue({ accounts: [], suggested: {} }),
    accountNow: jest.fn(async (_db, _companyId, id) => ({ id, name: 'Account' })),
    problems: jest.fn().mockResolvedValue([]),
    onRunApproved: jest.fn().mockResolvedValue(false),
    onRunSentBack: jest.fn().mockResolvedValue(undefined),
    onMoneyMoved: jest.fn().mockResolvedValue(undefined),
    hasMoneyEntry: jest.fn().mockResolvedValue(false),
    onSettled: jest.fn().mockResolvedValue([]),
    onMoneyUndone: jest.fn().mockResolvedValue(undefined),
  };
}
