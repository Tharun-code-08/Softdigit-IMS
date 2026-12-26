import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { ownerAlertKinds, recordHrChange, recordHrChanges, staffSteps, type HrAction, type HrChange } from './hr-history';

const kinds = (action: HrAction, ...changes: HrChange[]) => ownerAlertKinds({ action, changes });

describe('what the Owner is told of a line in the HR history', () => {
  it.each(['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId'])('tells of bank details: %s', (field) => {
    expect(kinds('EMPLOYEE_CHANGED', { field, from: 'a', to: 'b' })).toEqual(['BANK']);
    expect(kinds('EMPLOYEE_CHANGED', { field, from: 'a', to: null })).toEqual(['BANK']);
    expect(kinds('EMPLOYEE_ADDED', { field, from: null, to: 'b' })).toEqual(['BANK', 'STAFF']);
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

  it('tells of an advance, and not of what comes back of it', () => {
    const amount = { field: 'amount', to: '4000.00' };
    expect(kinds('PAY_ADVANCE_GIVEN', amount)).toEqual(['PAY']);
    for (const action of ['PAY_ADVANCE_CHANGED', 'PAY_OWED_PAID_BACK', 'PAY_OWED_CLOSED', 'PAY_OWED_TAKEN_BACK'] as const) expect(kinds(action, amount)).toEqual([]);
  });

  it.each(['PAY_SET', 'PAY_ENDED', 'PAY_TAKEN_OUT'] as const)('tells of pay: %s', (action) => {
    expect(kinds(action, { field: 'component', to: 'BASIC' })).toEqual(['PAY']);
  });

  it('tells of a change that waits for the yes of the Owner, and not of the no', () => {
    expect(kinds('PAY_CHANGE_ASKED', { field: 'component', to: 'BASIC' })).toEqual(['PAY']);
    expect(kinds('BANK_CHANGE_ASKED', { field: 'upiId', from: null, to: 'a@b' })).toEqual(['BANK']);
    expect(kinds('PAY_CHANGE_REFUSED', { field: 'component', to: 'BASIC' })).toEqual([]);
    expect(kinds('BANK_CHANGE_REFUSED', { field: 'upiId', from: null, to: 'a@b' })).toEqual([]);
  });

  it('tells of professional tax that is left to the Owner', () => expect(kinds('PAY_TAX_LEFT', { field: 'month', to: '2027-02' })).toEqual(['PAY']));

  it('tells of the pay on the staff record, and of a new person only when there is an amount', () => {
    expect(kinds('EMPLOYEE_CHANGED', { field: 'basicSalary', from: '100', to: null })).toEqual(['PAY']);
    expect(kinds('EMPLOYEE_CHANGED', { field: 'payType', from: 'MONTHLY', to: 'DAILY' })).toEqual(['PAY']);
    expect(kinds('EMPLOYEE_ADDED', { field: 'payType', from: null, to: 'MONTHLY' })).toEqual(['STAFF']);
    expect(kinds('EMPLOYEE_ADDED', { field: 'payType', from: null, to: 'MONTHLY' }, { field: 'basicSalary', from: null, to: '100' })).toEqual(['PAY', 'STAFF']);
  });

  it('tells of a salary that is held, released, came back or was recorded by mistake, and not of one that was paid', () => {
    for (const action of ['PAYMENT_HELD', 'PAYMENT_RELEASED', 'PAYMENT_CAME_BACK', 'PAYMENT_MISTAKE'] as const) expect(kinds(action, { field: 'amount', to: '9000.00' })).toEqual(['PAY']);
    for (const action of ['PAYMENT_PAID', 'PAYMENT_FILE_MADE'] as const) expect(kinds(action, { field: 'amount', to: '9000.00' })).toEqual([]);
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

  it('tells of who joins, leaves, stays and comes back, and of another joining day', () => {
    const steps = (action: HrAction, ...changes: HrChange[]) => {
      expect(kinds(action, ...changes)).toEqual(staffSteps({ action, changes }).length ? ['STAFF'] : []);
      return staffSteps({ action, changes });
    };
    expect(steps('EMPLOYEE_ADDED', { field: 'joiningDate', to: '2026-12-01' })).toEqual(['ADDED']);
    expect(steps('LAST_DAY_SET', { field: 'exitDate', from: null, to: '2026-12-31' }, { field: 'status', from: 'ACTIVE', to: 'ON_NOTICE' })).toEqual(['LEAVES']);
    expect(steps('LAST_DAY_SET', { field: 'leavingKind', from: 'OTHER', to: 'RESIGNED' })).toEqual([]);
    expect(steps('LAST_DAY_TAKEN_BACK', { field: 'exitDate', from: '2026-12-31', to: null }, { field: 'status', from: 'ON_NOTICE', to: 'ACTIVE' })).toEqual(['STAYS']);
    expect(steps('LAST_DAY_TAKEN_BACK', { field: 'exitDate', from: '2026-12-01', to: null }, { field: 'status', from: 'EXITED', to: 'ACTIVE' }, { field: 'isActive', from: 'false', to: 'true' })).toEqual(['BACK']);
    expect(steps('JOB_CHANGED', { field: 'joiningDate', from: '2026-12-01', to: '2026-12-05' })).toEqual(['JOINING_DAY']);
    expect(steps('JOB_CHANGED', { field: 'shopId', from: 'a', to: 'b' }, { field: 'from', to: '2026-12-05' })).toEqual([]);
    expect(steps('EMPLOYEE_CHANGED', { field: 'isActive', from: 'true', to: 'false' }, { field: 'joiningDate', from: null, to: '2026-12-05' })).toEqual(['LEAVES', 'JOINING_DAY']);
  });

  it('tells of nothing else', () => {
    expect(kinds('EMPLOYEE_CHANGED', { field: 'name', from: 'a', to: 'b' }, { field: 'idProofNumber', from: 'a', to: 'b' })).toEqual([]);
    for (const action of ['PAYSLIP_LINE_ADDED', 'PAYSLIP_LINE_REMOVED', 'RUN_PAID', 'PAY_HIDDEN', 'NUMBER_SHOWN', 'BANK_YES_ENDED', 'STAFF_EXPORTED'] as const) {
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

  it('keeps that only the Owner reads a line, which one about a run always says', async () => {
    const user = { id: 'u1', companyId: 'c1' };
    for (const ownerOnly of [true, false]) {
      await recordHrChange(tx, user, { action: 'RUN_REVIEW', runId: 'r1', ownerOnly, changes: [] });
      expect(create.mock.lastCall[0].data).toMatchObject({ runId: 'r1', ownerOnly });
    }
    // @ts-expect-error A run without a word about whose it is.
    await recordHrChange(tx, user, { action: 'RUN_REVIEW', runId: 'r1', changes: [] });
    await recordHrChange(tx, user, { action: 'PAY_INPUT_ADDED', employeeId: 'e1', ownerOnly: true, changes: [] });
    expect(create.mock.lastCall[0].data).toMatchObject({ employeeId: 'e1', ownerOnly: true });
  });

  it('adds nothing when a day came that was entered before, and does not keep that word', async () => {
    await recordHrChange(tx, { id: 'u1', companyId: 'c1' }, { action: 'EMPLOYEE_CHANGED', employeeId: 'e1', changes: [{ field: 'status', from: 'ON_NOTICE', to: 'EXITED' }], byTime: true });
    expect(create.mock.lastCall[0].data).toEqual({ action: 'EMPLOYEE_CHANGED', employeeId: 'e1', changes: [{ field: 'status', from: 'ON_NOTICE', to: 'EXITED' }], companyId: 'c1', actorId: 'u1' });
  });
});

describe('recordHrChanges', () => {
  const [lines, alerts] = [jest.fn(), jest.fn()];
  const tx = { hrHistory: { createMany: lines }, hrOwnerAlert: { createMany: alerts } } as unknown as Prisma.TransactionClient;
  const save = (field: string) =>
    recordHrChanges(tx, { id: 'u1', companyId: 'c1', isHr: true } as RequestUser, { action: 'EMPLOYEE_ADDED', people: ['e1', 'e2'].map((employeeId) => ({ employeeId, changes: [{ field, from: null, to: 'x' }] })) });

  it('tells the Owner of each person who is added, and of bank details that came with them', async () => {
    await save('name');
    const kept = lines.mock.lastCall[0].data as { id: string }[];
    expect(kept).toHaveLength(2);
    expect(alerts.mock.lastCall[0].data).toEqual(kept.map(({ id }) => ({ companyId: 'c1', historyId: id, kind: 'STAFF', marked: true })));
    await save('upiId');
    expect((alerts.mock.lastCall[0].data as { kind: string }[]).map(({ kind }) => kind)).toEqual(['BANK', 'STAFF', 'BANK', 'STAFF']);
  });

  it('keeps the run and whose it is on the line of each person', async () => {
    const people = ['e1', 'e2'].map((employeeId) => ({ employeeId, changes: [{ field: 'amount', to: '9000.00' }] }));
    await recordHrChanges(tx, { id: 'u1', companyId: 'c1' } as RequestUser, { action: 'PAYMENT_PAID', runId: 'r1', ownerOnly: true, people });
    expect(lines.mock.lastCall[0].data).toEqual(people.map((person) => expect.objectContaining({ ...person, runId: 'r1', ownerOnly: true })));
  });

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

  it('says of each person whether only the Owner reads the line, in one change about hidden and other pay', async () => {
    const user = { id: 'u1', companyId: 'c1' };
    const typed = (employeeId: string) => ({ employeeId, changes: [{ field: 'amount', from: '5000.00' }] });
    await recordHrChanges(tx, user, { action: 'PAY_INPUT_TAKEN_OUT', people: [{ ...typed('e1'), ownerOnly: true }, { ...typed('e2'), ownerOnly: false }] });
    expect((lines.mock.lastCall[0].data as { employeeId: string; ownerOnly: boolean }[]).map(({ employeeId, ownerOnly }) => [employeeId, ownerOnly])).toEqual([['e1', true], ['e2', false]]);
    // @ts-expect-error What is typed for a month without a word about who reads it.
    await recordHrChanges(tx, user, { action: 'PAY_INPUT_TAKEN_OUT', people: [typed('e1')] });
  });
});
