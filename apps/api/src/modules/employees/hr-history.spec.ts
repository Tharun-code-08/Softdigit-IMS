import type { Prisma } from '@prisma/client';
import { ownerAlertKinds, recordHrChange, recordHrChanges, type HrAction, type HrChange } from './hr-history';
import type { RequestUser } from '../../common/types/request-user';

const kinds = (action: HrAction, ...changes: HrChange[]) => ownerAlertKinds({ action, changes });

describe('what the Owner is told of a line in the HR history', () => {
  it.each(['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId'])('tells of bank details: %s', (field) => {
    expect(kinds('EMPLOYEE_CHANGED', { field, from: 'a', to: 'b' })).toEqual(['BANK']);
    expect(kinds('EMPLOYEE_CHANGED', { field, from: 'a', to: null })).toEqual(['BANK']);
    expect(kinds('EMPLOYEE_ADDED', { field, from: null, to: 'b' })).toEqual(['BANK']);
  });

  it('tells of a new account that ends in the same digits, but not of a number that is still empty', () => {
    expect(kinds('EMPLOYEE_CHANGED', { field: 'bankAccountNumber', from: '••••1234', to: '••••1234' })).toEqual(['BANK']);
    expect(kinds('EMPLOYEE_CHANGED', { field: 'bankAccountNumber', from: null, to: null })).toEqual([]);
  });

  it.each(['BANK_ACCOUNT_SET', 'BANK_ACCOUNT_TAKEN_BACK'] as const)('tells of another account from a day on, and of one that ends: %s', (action) => {
    const from = { field: 'from', to: '2027-02-01' };
    expect(kinds(action, { field: 'bankIfsc', from: 'a', to: 'b' }, from)).toEqual(['BANK']);
    expect(kinds(action, { field: 'upiId', from: 'a@b', to: null }, from)).toEqual(['BANK']);
    expect(kinds(action, { field: 'bankAccountNumber', from: null, to: null }, from)).toEqual([]);
  });

  it.each(['PAY_SET', 'PAY_ENDED', 'PAY_TAKEN_OUT'] as const)('tells of pay: %s', (action) => {
    expect(kinds(action, { field: 'component', to: 'BASIC' })).toEqual(['PAY']);
  });

  it('tells of the pay on the staff record, and of a new person only when there is an amount', () => {
    expect(kinds('EMPLOYEE_CHANGED', { field: 'basicSalary', from: '100', to: null })).toEqual(['PAY']);
    expect(kinds('EMPLOYEE_CHANGED', { field: 'payType', from: 'MONTHLY', to: 'DAILY' })).toEqual(['PAY']);
    expect(kinds('EMPLOYEE_ADDED', { field: 'payType', from: null, to: 'MONTHLY' })).toEqual([]);
    expect(kinds('EMPLOYEE_ADDED', { field: 'payType', from: null, to: 'MONTHLY' }, { field: 'basicSalary', from: null, to: '100' })).toEqual(['PAY']);
  });

  it('tells of both when one save changes both', () => {
    expect(kinds('EMPLOYEE_CHANGED', { field: 'upiId', from: null, to: 'a@b' }, { field: 'basicSalary', from: null, to: '1' })).toEqual(['BANK', 'PAY']);
  });

  it('tells of a pay part that ends for everybody, not of its name or of one that nobody has', () => {
    const part = { field: 'component', to: 'HRA' };
    expect(kinds('COMPONENT_CHANGED', part, { field: 'isActive', from: 'true', to: 'false' }, { field: 'lastDay', to: '2026-12-31' })).toEqual(['PAY']);
    // Switched off before, and ended now.
    expect(kinds('COMPONENT_CHANGED', part, { field: 'lastDay', to: '2026-12-31' })).toEqual(['PAY']);
    expect(kinds('COMPONENT_CHANGED', part, { field: 'isActive', from: 'true', to: 'false' })).toEqual([]);
    expect(kinds('COMPONENT_CHANGED', part, { field: 'name', from: 'a', to: 'b' })).toEqual([]);
  });

  it('tells of nothing else', () => {
    expect(kinds('EMPLOYEE_CHANGED', { field: 'name', from: 'a', to: 'b' }, { field: 'idProofNumber', from: 'a', to: 'b' })).toEqual([]);
    for (const action of ['PAYSLIP_LINE_ADDED', 'PAYSLIP_LINE_REMOVED', 'RUN_PAID', 'PAY_HIDDEN', 'NUMBER_SHOWN', 'BANK_YES_ENDED'] as const) {
      expect(kinds(action, { field: 'amount', to: '1' }, { field: 'bankAccountNumber', to: '1' })).toEqual([]);
    }
  });
});

describe('recordHrChange', () => {
  const create = jest.fn();
  const tx = { hrHistory: { create } } as unknown as Prisma.TransactionClient;
  const saved = async (user: { isHr?: boolean; seesPay?: boolean }, action: HrAction = 'PAY_SET') => {
    await recordHrChange(tx, { id: 'u1', companyId: 'c1', ...user }, { action, employeeId: 'e1', changes: [{ field: 'component', to: 'BASIC' }] });
    return create.mock.lastCall[0].data;
  };

  it('keeps what the Owner has to be told in the same write as the line', async () => {
    expect(await saved({})).toEqual({
      action: 'PAY_SET', employeeId: 'e1', changes: [{ field: 'component', to: 'BASIC' }], companyId: 'c1', actorId: 'u1',
      alerts: { create: [{ companyId: 'c1', kind: 'PAY', marked: false }] },
    });
  });

  it('keeps whether the person worked for HR or saw salaries by the Owner\'s yes at that moment', async () => {
    for (const mark of [{ isHr: true }, { seesPay: true }]) expect((await saved(mark)).alerts.create).toEqual([{ companyId: 'c1', kind: 'PAY', marked: true }]);
  });

  it('adds nothing to any other line', async () => {
    expect(await saved({ isHr: true }, 'PAY_HIDDEN')).not.toHaveProperty('alerts');
  });
});

describe('recordHrChanges', () => {
  it('writes a line for each person, and what the Owner has to be told of each', async () => {
    const [lines, alerts] = [jest.fn(), jest.fn()];
    const tx = { hrHistory: { createMany: lines }, hrOwnerAlert: { createMany: alerts } } as unknown as Prisma.TransactionClient;
    const user = { id: 'u1', companyId: 'c1', isHr: true } as RequestUser;
    const people = ['e1', 'e2'].map((employeeId) => ({ employeeId, changes: [{ field: 'component', to: 'PF' }] }));
    await recordHrChanges(tx, user, { action: 'PAY_ENDED', reason: 'Why', people });
    const { data } = lines.mock.lastCall[0];
    expect(data).toEqual(people.map((person) => ({ ...person, id: expect.any(String), action: 'PAY_ENDED', reason: 'Why', companyId: 'c1', actorId: 'u1' })));
    expect(alerts.mock.lastCall[0].data).toEqual(data.map(({ id }: { id: string }) => ({ companyId: 'c1', historyId: id, kind: 'PAY', marked: true })));

    await recordHrChanges(tx, user, { action: 'ROSTER_DAYS_CHANGED', people });
    expect(lines).toHaveBeenCalledTimes(2);
    expect(alerts).toHaveBeenCalledTimes(1);
  });
});
