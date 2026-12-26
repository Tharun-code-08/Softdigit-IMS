import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AuditService } from '../src/modules/audit/audit.service';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { openEmployeeSecret, sealedNumber } from '../src/modules/employees/employee-secrets';
import { askOwner, endWaiting, type NewPayChange } from '../src/modules/payroll/changes/pay-changes';
import { BankAccountsService } from '../src/modules/payroll/accounts/bank-accounts.service';
import { PayChangesService } from '../src/modules/payroll/changes/pay-changes.service';
import { formatDay, NOT_CORRECTED, parseDay } from '../src/modules/payroll/pay-lines';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { EmployeePayService } from '../src/modules/payroll/statutory/employee-pay.service';
import { keyringFromEnv } from '../src/modules/secret-vault/vault-crypto';
import { rewrapStaleSecrets, secretsByKey } from '../src/modules/secret-vault/vault-rotation';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MIGRATIONS = ['20270724030000_hr_pay_confirm', '20270724031000_hr_pay_line_confirmed', '20270724032000_hr_bank_account_confirmed', '20270724033000_hr_tax_free'];
const SEALED = { hint: '2222', kekId: 'k1', wrappedKey: 'wrapped', ciphertext: 'sealed' };

/** Changes of pay and accounts that wait for the Owner, and opening totals, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Changes that wait for the Owner (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let queries: ReturnType<typeof countQueries>;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Change = Partial<Prisma.HrPayChangeUncheckedCreateInput>;
  type Totals = Partial<Prisma.HrOpeningTotalsUncheckedCreateInput>;

  /** With one person who has basic pay, and what makes a row of each table. */
  async function company() {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `CO${tag}${++seq}`, companyName: `Confirm ${tag} ${seq}` } });
    companies.push(companyId);
    const hire = async () => (await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha' } })).id;
    const part = async () => (await prisma.salaryComponent.create({ data: { companyId, code: `P${++seq}`, name: 'Basic pay' } })).id;
    const [employeeId, componentId] = [await hire(), await part()];
    const day = parseDay('2027-01-01');
    const { id: lineId } = await prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId, componentId, amount: 18_000, payType: 'MONTHLY', effectiveFrom: day, typedOn: day } });
    const asked = { companyId, employeeId, day, askedById: randomUUID(), askedAt: new Date(), historyId: randomUUID() };
    const typed = { companyId, firstMonth: day, pay: 162_000, payWithoutBonus: 150_000, incomeTax: 0, version: 1, changedById: randomUUID(), changedAt: new Date() };
    return {
      companyId, employeeId, componentId, lineId, hire, part,
      set: { kind: 'PAY_SET', componentId, unit: 'AMOUNT', amount: 20_000, payType: 'MONTHLY' } satisfies Change,
      end: { kind: 'PAY_END', componentId, lineId } satisfies Change,
      change: (more: Change) => prisma.hrPayChange.create({ data: { ...asked, kind: 'UPI', ...more } }),
      totals: async (more: Totals = {}) => prisma.hrOpeningTotals.create({ data: { ...typed, employeeId: await hire(), ...more } }),
    };
  }
  /** The rule of the database that refuses a write, or 'written'. */
  const refusedBy = (write: Promise<unknown>) => write.then(() => 'written', (error: Error) => /constraint \\?"(\w+)/.exec(`${error.message} ${JSON.stringify(error)}`)?.[1] ?? error);
  const decided = (state: 'CONFIRMED' | 'REFUSED' | 'REPLACED') => ({ state, decidedById: randomUUID(), decidedAt: new Date(), ...(state === 'REFUSED' && { decisionReason: 'Too early' }) });

  beforeAll(async () => {
    queries = countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
  });
  afterAll(async () => {
    if (!prisma) return;
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  it('the database refuses a change that is not whole', async () => {
    const { componentId, lineId, set, end, change } = await company();
    const [kind, number, decision, kept, none] = ['kind', 'number', 'decided', 'kept', 'none'].map((name) => `hr_pay_changes_${name}_check`);
    const bad: [string, string, Change][] = [
      ['pay without its part', kind, { ...set, componentId: null }],
      ['pay without an amount', kind, { ...set, amount: null }],
      ['pay without a unit', kind, { ...set, unit: null }],
      ['pay that is neither per month nor per hour', kind, { ...set, payType: null }],
      ['pay of a line that is there', kind, { ...set, lineId }],
      ['pay with an account', kind, { ...set, ifsc: 'HDFC0000123' }],
      ['an end without its line', kind, { ...end, lineId: null }],
      ['an end without its part', kind, { ...end, componentId: null }],
      ['an end with an amount', kind, { ...end, amount: 1 }],
      ['an end with a UPI ID', kind, { ...end, upiId: 'asha@bank' }],
      ['a bank account with a part', kind, { kind: 'BANK', componentId }],
      ['a bank account with a UPI ID', kind, { kind: 'BANK', upiId: 'asha@bank' }],
      ['a UPI ID with a holder', kind, { kind: 'UPI', holder: 'Asha' }],
      ['a UPI ID with a number', kind, { kind: 'UPI', ...SEALED }],
      ['a number without its key', number, { kind: 'BANK', ...SEALED, wrappedKey: null }],
      ['decided by nobody', decision, { ...set, ...decided('CONFIRMED'), decidedById: null }],
      ['decided at no time', decision, { ...set, ...decided('REPLACED'), decidedAt: null }],
      ['waiting and decided', decision, { ...set, decidedById: randomUUID(), decidedAt: new Date() }],
      ['refused without a reason', decision, { ...set, ...decided('REFUSED'), decisionReason: null }],
      ['confirmed with a reason to refuse', decision, { ...set, ...decided('CONFIRMED'), decisionReason: 'No' }],
      ['a number after the decision', kept, { kind: 'BANK', ...SEALED, ...decided('REFUSED') }],
      ['a UPI ID after the decision', kept, { kind: 'UPI', upiId: 'asha@bank', ...decided('CONFIRMED') }],
      ['no account, with a holder', none, { kind: 'BANK', isNone: true, holder: 'Asha' }],
      ['no UPI ID, with one', none, { kind: 'UPI', isNone: true, upiId: 'asha@bank' }],
      ['another account that waits, without anything', none, { kind: 'BANK' }],
      ['another UPI ID that waits, without it', none, { kind: 'UPI' }],
      ['pay that is none', none, { ...set, isNone: true }],
    ];
    for (const [what, rule, more] of bad) expect([what, await refusedBy(change(more))]).toEqual([what, rule]);

    const good: Change[] = [
      set, { ...end, ...decided('REPLACED') }, { ...set, unit: 'PERCENT', amount: 40, ...decided('CONFIRMED') }, { kind: 'BANK', holder: 'Asha', ifsc: 'HDFC0000123', ...SEALED },
      { kind: 'BANK', holder: 'Asha', ifsc: 'HDFC0000123', ...decided('REFUSED') }, { kind: 'BANK', isNone: true, ...decided('CONFIRMED') }, { kind: 'UPI', upiId: 'asha@bank' },
      { kind: 'UPI', ...decided('REFUSED') }, { kind: 'UPI', isNone: true, ...decided('REFUSED') },
    ];
    for (const more of good) expect([more, await refusedBy(change(more))]).toEqual([more, 'written']);
  });

  it('one change waits for each part, and one for each way to be paid', async () => {
    const { hire, part, set, end, change } = await company();
    const { id } = await change(set);
    await expect(change(end)).rejects.toMatchObject({ code: 'P2002' });
    await change({ ...set, componentId: await part() });
    await change({ ...set, employeeId: await hire() });
    await prisma.hrPayChange.update({ where: { id }, data: decided('REPLACED') });
    await change(end);

    await change({ kind: 'BANK', isNone: true });
    await change({ kind: 'UPI', isNone: true });
    for (const kind of ['BANK', 'UPI'] as const) await expect(change({ kind, isNone: true })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('the database refuses opening totals that cannot be', async () => {
    const { employeeId, totals } = await company();
    const [month, amounts] = ['month', 'amounts'].map((name) => `hr_opening_totals_${name}_check`);
    const bad: [string, string, Totals][] = [
      ['from the 2nd on', month, { firstMonth: parseDay('2027-01-02') }],
      ['pay below 0', amounts, { pay: -1, payWithoutBonus: -1 }],
      ['more without the bonus than with it', amounts, { payWithoutBonus: 162_000.01 }],
      ['more tax than pay', amounts, { incomeTax: 162_000.01 }],
      ['income tax below 0', amounts, { incomeTax: -0.01 }],
      ['last year below 0', amounts, { lastYearPay: -1 }],
      ['the first half below 0', amounts, { ptFirstHalf: -1 }],
      ['the second half below 0', amounts, { ptSecondHalf: -1 }],
    ];
    for (const [what, rule, more] of bad) expect([what, await refusedBy(totals(more))]).toEqual([what, rule]);
    for (const more of [{ employeeId }, { payWithoutBonus: 162_000, incomeTax: 162_000 }, { pay: 0, payWithoutBonus: 0 }, { lastYearPay: 0, ptFirstHalf: 690, ptSecondHalf: 0 }] as Totals[]) {
      expect([more, await refusedBy(totals(more))]).toEqual([more, 'written']);
    }
    await expect(totals({ employeeId })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('a pay line that is deleted takes along what waits for it, and all goes with the company', async () => {
    const { companyId, lineId, end, set, part, change, totals } = await company();
    await change(end);
    await change({ ...set, componentId: await part() });
    await totals();
    await prisma.employeeSalaryStructureLine.delete({ where: { id: lineId } });
    expect(await prisma.hrPayChange.findMany({ where: { companyId }, select: { kind: true } })).toEqual([{ kind: 'PAY_SET' }]);
    await deleteTestCompanies(prisma, [companyId]);
    expect([await prisma.hrPayChange.count({ where: { companyId } }), await prisma.hrOpeningTotals.count({ where: { companyId } })]).toEqual([0, 0]);
  });

  describe('asking the Owner', () => {
    const [meena, ravi] = [randomUUID(), randomUUID()];
    async function asking() {
      const of = await company();
      const user = (id: string) => ({ id, companyId: of.companyId, isHr: true }) as RequestUser;
      const pay = (amount = 20_000, more: object = {}) => ({
        kind: 'PAY_SET', employeeId: of.employeeId, componentId: of.componentId, unit: 'AMOUNT', amount: new Prisma.Decimal(amount), payType: 'MONTHLY',
        day: parseDay('2027-01-01'), reason: 'Raise', changes: [{ field: 'amount', to: amount.toFixed(2) }], ...more,
      }) as NewPayChange;
      const account = (number: string | null, more: object = {}) => {
        const { hint, kekId, wrappedKey, ciphertext } = sealedNumber({ companyId: of.companyId, employeeId: of.employeeId }, 'BANK_ACCOUNT', number ?? '1');
        const facts = { holder: number && 'Asha', ifsc: number && 'HDFC0000123', upiId: null, sealed: number === null ? null : { hint, kekId, wrappedKey, ciphertext } };
        return { kind: 'BANK', employeeId: of.employeeId, facts, day: parseDay('2027-01-01'), reason: null, changes: [{ field: 'bankAccountNumber', from: null, to: '••••2222' }], ...more } as NewPayChange;
      };
      const ask = (change: NewPayChange, id = meena) => prisma.$transaction((tx) => askOwner(tx, user(id), change));
      const end = (what: { componentId: string } | { way: 'BANK' | 'UPI' }, id: string) => prisma.$transaction((tx) => endWaiting(tx, { employeeId: of.employeeId, ...what }, user(id)));
      const rows = () => prisma.hrPayChange.findMany({ where: { companyId: of.companyId }, orderBy: { askedAt: 'asc' } });
      const history = () => prisma.hrHistory.findMany({ where: { companyId: of.companyId }, orderBy: { createdAt: 'asc' }, include: { alerts: { select: { kind: true } } } });
      return { ...of, pay, account, ask, end, rows, history };
    }
    const vaultKey = `pc-${tag}-0`;
    const saved = { SECRET_VAULT_KEYS: process.env.SECRET_VAULT_KEYS, SECRET_VAULT_ACTIVE_KEY: process.env.SECRET_VAULT_ACTIVE_KEY };
    beforeAll(() => { Object.assign(process.env, { SECRET_VAULT_KEYS: `${vaultKey}:${Buffer.alloc(32, 7).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: vaultKey }); });
    afterAll(() => {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });

    it('stores what waits, with a line in the history that the Owner is told of, and changes no pay', async () => {
      const { lineId, employeeId, componentId, pay, ask, rows, history } = await asking();
      await ask(pay());
      expect(await rows()).toMatchObject([{ kind: 'PAY_SET', state: 'WAITING', employeeId, componentId, lineId: null, unit: 'AMOUNT', payType: 'MONTHLY', day: parseDay('2027-01-01'), reason: 'Raise', askedById: meena, decidedById: null }]);
      expect((await rows())[0].amount?.toFixed(2)).toBe('20000.00');
      expect(await history()).toMatchObject([{ action: 'PAY_CHANGE_ASKED', actorId: meena, employeeId, reason: 'Raise', changes: [{ field: 'amount', to: '20000.00' }], alerts: [{ kind: 'PAY' }] }]);
      expect(await prisma.employeeSalaryStructureLine.findMany({ where: { employeeId }, select: { id: true, effectiveTo: true } })).toEqual([{ id: lineId, effectiveTo: null }]);
    });

    it('a second change of the same part takes the place of the first, also one that ends the pay; the same one again writes nothing', async () => {
      const { employeeId, componentId, lineId, pay, ask, rows, history } = await asking();
      await ask(pay());
      await ask(pay(), ravi);
      expect([(await rows()).length, (await history()).length]).toEqual([1, 1]);
      await ask(pay(21_000), ravi);
      await ask({ kind: 'PAY_END', employeeId, componentId, lineId, day: parseDay('2027-01-31'), reason: 'Wrong part', changes: [{ field: 'component', to: 'BASIC' }] });
      expect(await rows()).toMatchObject([
        { state: 'REPLACED', decidedById: ravi, decidedAt: expect.any(Date) }, { state: 'REPLACED', askedById: ravi, decidedById: meena }, { state: 'WAITING', kind: 'PAY_END', lineId, amount: null, unit: null, payType: null },
      ]);
      for (const more of [{ day: parseDay('2027-02-01') }, { reason: 'Another reason' }]) await ask(pay(21_000, more));
      expect((await rows()).filter(({ state }) => state === 'WAITING')).toMatchObject([{ kind: 'PAY_SET', reason: 'Another reason' }]);
      expect(await history()).toHaveLength(5);
    });

    it('it is not the same with another unit, pay type or line', async () => {
      const { employeeId, componentId, companyId, lineId, pay, ask, rows } = await asking();
      for (const more of [{}, { unit: 'PERCENT' }, { payType: 'HOURLY' }]) await ask(pay(20_000, more));
      expect((await rows()).map(({ unit, payType, state }) => [unit, payType, state])).toEqual([['AMOUNT', 'MONTHLY', 'REPLACED'], ['PERCENT', 'MONTHLY', 'REPLACED'], ['AMOUNT', 'HOURLY', 'WAITING']]);
      const day = parseDay('2027-02-01');
      const { id: other } = await prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId, componentId, amount: 1, payType: 'MONTHLY', effectiveFrom: day, typedOn: day } });
      for (const id of [lineId, other]) await ask({ kind: 'PAY_END', employeeId, componentId, lineId: id, day, reason: 'x', changes: [] });
      expect((await rows()).filter(({ state }) => state === 'WAITING').map((row) => row.lineId)).toEqual([other]);
    });

    it('the notice of a change that is replaced goes, unless it was emailed already', async () => {
      const { componentId, pay, ask, end, companyId } = await asking();
      const open = () => prisma.hrOwnerAlert.count({ where: { companyId } });
      await ask(pay());
      await ask(pay(21_000));
      expect(await open()).toBe(1);
      await prisma.hrOwnerAlert.updateMany({ where: { companyId }, data: { toldAt: new Date(), mailedAt: new Date() } });
      await end({ componentId }, ravi);
      expect(await open()).toBe(1);
    });

    it('an account waits with its number sealed, and the number goes when another one takes its place', async () => {
      const { companyId, employeeId, account, ask, rows, history } = await asking();
      await ask(account('500011112222'));
      const [{ kekId, wrappedKey, ciphertext, ...row }] = await rows();
      expect(row).toMatchObject({ kind: 'BANK', holder: 'Asha', ifsc: 'HDFC0000123', hint: '2222', upiId: null });
      expect(openEmployeeSecret({ companyId, employeeId, kind: 'BANK_ACCOUNT', kekId: kekId!, wrappedKey: wrappedKey!, ciphertext: ciphertext! })).toBe('500011112222');
      expect(await history()).toMatchObject([{ action: 'BANK_CHANGE_ASKED', alerts: [{ kind: 'BANK' }] }]);

      // Sealed anew, and still the same number.
      await ask(account('500011112222'));
      expect(await rows()).toHaveLength(1);
      await ask(account(null));
      expect(await rows()).toMatchObject([{ state: 'REPLACED', isNone: false, holder: 'Asha', hint: null, kekId: null, wrappedKey: null, ciphertext: null }, { state: 'WAITING', isNone: true, holder: null, ciphertext: null }]);
    });

    it('a change that counts at once ends the one that waits for the same part or way, and no other', async () => {
      const { hire, part, pay, account, ask, end, rows, componentId } = await asking();
      const [other, somebody] = [await part(), await hire()];
      const upi = { kind: 'UPI', facts: { holder: null, ifsc: null, upiId: 'asha@bank', sealed: null } };
      for (const change of [pay(), pay(1, { componentId: other }), pay(2, { employeeId: somebody }), account('500011112222'), account(null, upi)]) await ask(change);
      const states = async () => (await rows()).map(({ state }) => state);
      await end({ componentId }, ravi);
      expect(await states()).toEqual(['REPLACED', 'WAITING', 'WAITING', 'WAITING', 'WAITING']);
      await end({ way: 'UPI' }, ravi);
      expect(await states()).toEqual(['REPLACED', 'WAITING', 'WAITING', 'WAITING', 'REPLACED']);
      expect((await rows())[4]).toMatchObject({ upiId: null, decidedById: ravi });
      await end({ way: 'BANK' }, ravi);
      expect((await rows())[3]).toMatchObject({ state: 'REPLACED', ciphertext: null });
    });
  });

  describe('while every change waits', () => {
    const NUMBER = '500011112222';
    const NEXT = '600033334444';
    const vaultKey = `pc-${tag}-9`;
    const saved = { SECRET_VAULT_KEYS: process.env.SECRET_VAULT_KEYS, SECRET_VAULT_ACTIVE_KEY: process.env.SECRET_VAULT_ACTIVE_KEY };
    const RIGHTS = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];
    let isOn = true;
    let needsYes = false;
    let services: { payroll: PayrollService; pay: EmployeePayService; accounts: BankAccountsService; employees: EmployeesService; changes: PayChangesService; history: HrHistoryService };
    const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

    beforeAll(() => {
      Object.assign(process.env, { SECRET_VAULT_KEYS: `${vaultKey}:${Buffer.alloc(32, 9).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: vaultKey });
      const audit = new AuditService(prisma);
      const office = new HrOffice({ isEnabled: async (_: string, feature: string) => ['hr-office', 'hr-people'].includes(feature) || (feature === 'hr-payroll' && isOn) } as never);
      const yes = { isNeeded: async () => needsYes, isGiven: async () => false, assertGiven: async () => { throw Object.assign(new Error('missing'), { getStatus: () => 409, getResponse: () => ({ code: 'BANK_YES_MISSING' }) }); } } as never;
      const payroll = new PayrollService(prisma, audit, office, new PayrollBooks(payrollPortStub()));
      services = {
        payroll, pay: new EmployeePayService(prisma, audit, office, payroll), accounts: new BankAccountsService(prisma, audit, office, yes),
        employees: new EmployeesService(prisma, {} as never, audit, office, yes), changes: new PayChangesService(prisma, audit, office, yes), history: new HrHistoryService(prisma, office),
      };
    });
    afterAll(() => {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    beforeEach(() => { isOn = true; needsYes = false; at('2026-12-26'); });
    afterEach(() => { jest.useRealTimers(); });

    async function waiting(value: 'OWNER' | 'OWNER_ALL' = 'OWNER_ALL') {
      const of = await company();
      const { companyId, employeeId, componentId } = of;
      await prisma.salaryComponent.update({ where: { id: componentId }, data: { kind: 'BASIC', wageGroup: 'FULL' } });
      const login = async (name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> => {
        const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
        const { id, email } = await prisma.user.create({ data: { name, email: `co-${tag.toLowerCase()}-${++seq}@e2e.local`, passwordHash: 'x', roleId } });
        await prisma.companyMembership.create({ data: { userId: id, companyId, roleId } });
        return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: RIGHTS, ...marks };
      };
      const [owner, hr] = [await login('Suganya', RoleName.OWNER), await login('Meena', RoleName.SALES, { isHr: true })];
      const choose = (value: 'OWNER' | 'OWNER_ALL') =>
        prisma.hrCompanyRule.upsert({ where: { companyId_key_validFrom: { companyId, key: 'PAYROLL_APPROVAL', validFrom: parseDay('2026-12-01') } }, create: { companyId, key: 'PAYROLL_APPROVAL', value, validFrom: parseDay('2026-12-01'), reason: 'x', setById: owner.id }, update: { value } });
      await choose(value);
      /** As over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
      const as = <T>(call: () => Promise<T>) => { jest.setSystemTime(Date.now() + 1); return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call()); };
      const setPay = (amount: number, more: object = {}, user = hr) => as(() => services.payroll.addStructureLine(user, employeeId, { componentId, amount, effectiveFrom: '2027-01-01', reason: 'Raise', ...more }));
      const endPay = (lineId: string, lastDay: string, user = hr) => as(() => services.payroll.removeStructureLine(user, lineId, lastDay, 'Leaves us'));
      const accounts = (user = hr) => as(() => services.accounts.of(user, employeeId));
      const enter = async (account: string | null, from = '2027-01-01', user = hr) => {
        const { version } = await accounts(user);
        return as(() => services.accounts.add(user, employeeId, { way: 'BANK', from, holder: account && 'Asha Rao', account, ifsc: account && 'HDFC0000123', version }));
      };
      const edit = (dto: object, user = hr) => as(() => services.employees.update(user, employeeId, dto)) as Promise<Record<string, unknown>>;
      const list = async () => (await as(() => services.changes.list(owner))).waiting;
      /** As the page does it: with what the Owner saw. */
      const confirm = async (user = owner, id?: string) => {
        const [first, ...more] = await list();
        const seen = id ? [first, ...more].find((change) => change?.id === id) : first;
        return as(() => services.changes.confirm(user, id ?? first.id, seen?.seen ?? null));
      };
      const refuse = async (reason = 'Too early') => { const { id } = (await list())[0]; return as(() => services.changes.refuse(owner, id, reason)); };
      /** "18000 from 2027-01-01 to 2026-12-31", what counts of the part. */
      const lines = async () => (await prisma.employeeSalaryStructureLine.findMany({ where: { employeeId, componentId, ...NOT_CORRECTED }, orderBy: { effectiveFrom: 'asc' } }))
        .map(({ amount, effectiveFrom, effectiveTo }) => `${amount} from ${formatDay(effectiveFrom)}${effectiveTo ? ` to ${formatDay(effectiveTo)}` : ''}`);
      const record = async () => {
        const { bankAccountName, bankIfsc, upiId, designation, recordVersion, secrets } = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, include: { secrets: true } });
        return { bankAccountName, bankIfsc, upiId, designation, recordVersion, hint: secrets.find(({ kind }) => kind === 'BANK_ACCOUNT')?.hint ?? null };
      };
      const story = async (kind: 'pay' | 'employee') => (await as(() => services.history.list(owner, { kind, take: 100 }))).data.reverse()
        .map(({ action, by, changes, reason }) => `${action} by ${by}: ${changes.map(({ field, from, to }) => `${field} ${from ?? '-'} > ${to ?? '-'}`).join(', ')}${reason ? ` (${reason})` : ''}`);
      return { ...of, owner, hr, choose, as, setPay, endPay, accounts, enter, edit, list, confirm, refuse, lines, record, story };
    }
    const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
      if (!error.getStatus) throw error;
      const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
      return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
    });

    it('without the setting everything counts at once', async () => {
      const { setPay, list, lines, accounts, as, hr, employeeId } = await waiting('OWNER');
      await prisma.employeeSalaryStructureLine.deleteMany({ where: { employeeId } });
      expect(await setPay(20_000)).toMatchObject({ component: { name: 'Basic pay' }, state: 'UPCOMING' });
      expect([await lines(), await list()]).toEqual([['20000 from 2027-01-01'], []]);
      expect(await accounts()).toMatchObject({ waits: false, changes: [] });
      expect(await as(() => services.pay.of(hr, employeeId))).toMatchObject({ waits: false, changes: [] });
    });

    it('pay of HR waits, and after the yes the line has both names; the history says who asked and who said yes', async () => {
      const { owner, hr, employeeId, setPay, list, lines, confirm, story, as } = await waiting();
      expect(await setPay(20_000, { effectiveFrom: '2027-02-01' })).toEqual({ waits: true });
      expect(await lines()).toEqual(['18000 from 2027-01-01']);
      const [change] = await list();
      expect(change).toMatchObject({ kind: 'PAY_SET', part: 'Basic pay', employee: { id: employeeId, name: 'Asha' }, now: '₹18,000 a month', next: '₹20,000 a month', day: '2027-02-01', reason: 'Raise', by: 'Meena', refused: null });
      expect(await as(() => services.pay.of(hr, employeeId))).toMatchObject({ waits: true, changes: [{ id: change.id }] });
      expect(await as(() => services.pay.of(owner, employeeId))).toMatchObject({ waits: false, changes: [{ id: change.id }] });

      expect(await confirm()).toEqual({ waiting: [] });
      expect(await lines()).toEqual(['18000 from 2027-01-01 to 2027-01-31', '20000 from 2027-02-01']);
      expect(await prisma.employeeSalaryStructureLine.findFirstOrThrow({ where: { employeeId, amount: 20_000 } })).toMatchObject({ createdById: hr.id, confirmedById: owner.id, reason: 'Raise' });
      expect(await story('pay')).toEqual([
        expect.stringMatching(/^PAY_CHANGE_ASKED by Meena: component - > P\d+, amount - > 20000\.00, payType - > MONTHLY, effectiveFrom - > 2027-02-01 \(Raise\)$/),
        expect.stringMatching(/^PAY_SET by Meena: component .*, confirmedBy - > Suganya \(Raise\)$/),
      ]);
      expect(await refusal(confirm(owner, change.id))).toBe('409 CHANGE_DECIDED');
    });

    it('it is per month as it was asked, also when the person is paid per hour since', async () => {
      const { employeeId, setPay, confirm } = await waiting();
      await setPay(20_000);
      await prisma.employee.update({ where: { id: employeeId }, data: { payType: 'HOURLY' } });
      await confirm();
      expect(await prisma.employeeSalaryStructureLine.findFirstOrThrow({ where: { employeeId, amount: 20_000 } })).toMatchObject({ payType: 'MONTHLY' });
    });

    it('a last day and a line that was a mistake wait too', async () => {
      const { lineId, endPay, list, lines, confirm, setPay, owner } = await waiting();
      expect(await endPay(lineId, '2027-03-31')).toEqual({ waits: true });
      expect(await list()).toMatchObject([{ kind: 'PAY_END', now: '₹18,000 a month', next: 'Ends', day: '2027-03-31' }]);
      await confirm();
      expect(await lines()).toEqual(['18000 from 2027-01-01 to 2027-03-31']);
      await setPay(19_000, { effectiveFrom: '2027-02-01' }, owner);
      const { id } = await prisma.employeeSalaryStructureLine.findFirstOrThrow({ where: { amount: 19_000, componentId: (await prisma.employeeSalaryStructureLine.findUniqueOrThrow({ where: { id: lineId } })).componentId } });
      await endPay(id, '2027-01-31');
      expect(await list()).toMatchObject([{ next: 'Taken out as a mistake' }]);
      await confirm();
      expect(await lines()).toEqual(['18000 from 2027-01-01 to 2027-03-31']);
    });

    it('what would be refused at once is refused before it waits', async () => {
      const { hr, employeeId, componentId, lineId, setPay, endPay, list } = await waiting();
      expect(await refusal(setPay(0, { reason: undefined }))).toBe('400 reason');
      expect(await refusal(setPay(-1))).toBe('400');
      await prisma.employee.update({ where: { id: employeeId }, data: { payHiddenAt: new Date() } });
      expect([await refusal(setPay(1)), await refusal(endPay(lineId, '2027-03-31'))]).toEqual(['403 PAY_HIDDEN', '403 PAY_HIDDEN']);
      await prisma.employee.update({ where: { id: employeeId }, data: { payHiddenAt: null, userId: hr.id } });
      expect(await refusal(setPay(1))).toBe('403 OWN_RECORD');
      await prisma.employee.update({ where: { id: employeeId }, data: { userId: null } });
      await prisma.salaryComponent.update({ where: { id: componentId }, data: { isActive: false } });
      expect(await refusal(setPay(1))).toBe('400');
      expect(await list()).toEqual([]);
    });

    it('when a rule refuses it at the yes, nothing is written and it goes on waiting', async () => {
      const { componentId, setPay, confirm, list, lines } = await waiting();
      await setPay(20_000);
      await prisma.salaryComponent.update({ where: { id: componentId }, data: { isActive: false } });
      expect(await refusal(confirm())).toBe('400');
      expect([(await list()).length, await lines()]).toEqual([1, ['18000 from 2027-01-01']]);
      await prisma.salaryComponent.update({ where: { id: componentId }, data: { isActive: true } });
      expect(await confirm()).toEqual({ waiting: [] });
    });

    it('the no has a reason, stands on the page of the person for 30 days, and changes nothing', async () => {
      const { hr, employeeId, setPay, refuse, lines, story, as } = await waiting();
      await setPay(20_000);
      expect(await refuse()).toEqual({ waiting: [] });
      const changes = async () => (await as(() => services.pay.of(hr, employeeId))).changes;
      expect(await changes()).toMatchObject([{ now: null, next: '₹20,000 a month', refused: { by: 'Suganya', reason: 'Too early' } }]);
      expect(await lines()).toEqual(['18000 from 2027-01-01']);
      expect((await story('pay')).at(-1)).toMatch(/^PAY_CHANGE_REFUSED by Suganya: component .*amount - > 20000\.00.* \(Too early\)$/);
      at('2027-01-26');
      expect(await changes()).toEqual([]);
    });

    it('a newer change takes its place, and one of the Owner counts at once and ends it', async () => {
      const { owner, setPay, list, confirm, lines } = await waiting();
      await setPay(20_000);
      const [first] = await list();
      await setPay(21_000);
      expect(await list()).toMatchObject([{ next: '₹21,000 a month' }]);
      expect(await refusal(confirm(owner, first.id))).toBe('409 CHANGE_DECIDED');
      await setPay(22_000, {}, owner);
      expect([await list(), await lines()]).toEqual([[], ['22000 from 2027-01-01']]);
    });

    it('of two Owners who decide at once one does, and nobody else decides', async () => {
      const { hr, owner, setPay, list, confirm, lines, as } = await waiting();
      await setPay(20_000, { effectiveFrom: '2027-02-01' });
      const [{ id }] = await list();
      for (const work of [() => services.changes.list(hr), () => services.changes.confirm(hr, id, null), () => services.changes.refuse(hr, id, 'x')]) expect(await refusal(as<unknown>(work))).toBe('403 OWNER_ONLY');
      expect((await Promise.all([confirm(owner, id), confirm(owner, id)].map(refusal))).sort()).toEqual(['409 CHANGE_DECIDED', 'done']);
      expect(await lines()).toHaveLength(2);
    });

    it('of two who ask at the same moment one waits, for pay and for an account', async () => {
      const { hr, employeeId, setPay, list, accounts, as } = await waiting();
      for (let round = 0; round < 5; round++) {
        expect(await Promise.all([setPay(20_000 + round), setPay(30_000 + round)])).toEqual([{ waits: true }, { waits: true }]);
        expect(await list()).toHaveLength(1);
      }
      expect(await Promise.all([setPay(40_000), setPay(40_000)])).toEqual([{ waits: true }, { waits: true }]);
      const { version } = await accounts();
      const add = (upi: string) => as(() => services.accounts.add(hr, employeeId, { way: 'UPI', from: '2027-01-01', upi, version }));
      for (let round = 0; round < 5; round++) await Promise.all([add(`asha${round}@bank`), add(`rao${round}@bank`)]);
      expect((await list()).map(({ kind }) => kind).sort()).toEqual(['PAY_SET', 'UPI']);
    });

    it('nobody is emailed that a change waits once it is decided', async () => {
      const { companyId, setPay, confirm, refuse } = await waiting();
      const notices = async () => (await prisma.hrOwnerAlert.findMany({ where: { companyId }, include: { history: { select: { action: true } } } })).map(({ history }) => history.action);
      await setPay(20_000);
      expect(await notices()).toEqual(['PAY_CHANGE_ASKED']);
      await confirm();
      expect(await notices()).toEqual(['PAY_SET']);
      await setPay(21_000);
      await refuse();
      expect(await notices()).toEqual(['PAY_SET']);
    });

    it('ending a part for everybody is only for the Owner, and ends what waits for it', async () => {
      const { owner, hr, componentId, setPay, list, as } = await waiting();
      await setPay(20_000);
      const off = (user: RequestUser) => as(() => services.payroll.updateComponent(user, componentId, { isActive: false, lastDay: '2027-01-31', confirmLaterLines: true }));
      expect(await refusal(off(hr))).toBe('403 OWNER_ONLY');
      await off(owner);
      expect(await list()).toEqual([]);
    });

    describe('what changes the pay of everybody who has a part', () => {
      /** Asha has basic pay and, as an amount from before, house rent. Nobody has the last one. */
      async function parts(value: 'OWNER' | 'OWNER_ALL') {
        const own = await waiting(value);
        const { companyId, employeeId, componentId: basic, part, as } = own;
        const [other, third, house, spare] = [await part(), await part(), await part(), await part()];
        await prisma.salaryComponent.updateMany({ where: { id: { in: [other, third] } }, data: { kind: 'OTHER', wageGroup: 'FULL' } });
        await prisma.salaryComponent.update({ where: { id: house }, data: { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: other } });
        const day = parseDay('2027-01-01');
        await prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId, componentId: house, amount: 500, payType: 'MONTHLY', effectiveFrom: day, typedOn: day } });
        const change = (user: RequestUser, id: string, dto: object) => refusal(as(() => services.payroll.updateComponent(user, id, dto as never)));
        const told = () => prisma.hrOwnerAlert.count({ where: { companyId, kind: 'PAY', history: { action: 'COMPONENT_CHANGED' } } });
        const FOR_ALL: [string, object][] = [[basic, { kind: 'DEARNESS' }], [basic, { reducedForUnpaid: false }], [basic, { countsForPt: false }], [basic, { taxable: false }], [basic, { calc: 'PERCENT', percentOfId: other }], [house, { calc: 'PERCENT', percentOfId: third }], [house, { wageGroup: 'FULL' }]];
        return { ...own, basic, house, spare, change, told, FOR_ALL };
      }

      it('is only for the Owner, and the Owner is told', async () => {
        const { owner, hr, basic, house, spare, change, told, FOR_ALL, as } = await parts('OWNER_ALL');
        for (const [id, dto] of FOR_ALL) expect([dto, await change(hr, id, dto)]).toEqual([dto, '403 OWNER_ONLY']);
        // The same again and another name change no pay, and nobody has the last part.
        expect(await change(hr, basic, { name: 'Basic', kind: 'BASIC', calc: 'FIXED', reducedForUnpaid: true, countsForPt: true, taxable: true })).toBe('done');
        expect([await change(hr, spare, { kind: 'SPECIAL' }), await change(hr, spare, { kind: 'OTHER', reducedForUnpaid: false })]).toEqual(['done', 'done']);
        expect(await told()).toBe(0);
        const locked = async (user: RequestUser) => (await as(() => services.payroll.listComponents(user))).flatMap((one) => ('onlyOwner' in one && one.onlyOwner ? one.id : [])).sort();
        expect([await locked(hr), await locked(owner)]).toEqual([[basic, house].sort(), []]);
        for (const [id, dto] of FOR_ALL) expect([dto, await change(owner, id, dto)]).toEqual([dto, 'done']);
        expect(await told()).toBe(FOR_ALL.length);
      });

      it('is open to HR where changes count at once, and the Owner is told', async () => {
        const { hr, spare, change, told, FOR_ALL } = await parts('OWNER');
        for (const [id, dto] of FOR_ALL) expect([dto, await change(hr, id, dto)]).toEqual([dto, 'done']);
        expect(await told()).toBe(FOR_ALL.length);
        await change(hr, spare, { kind: 'SPECIAL' });
        expect(await told()).toBe(FOR_ALL.length);
      });

      it('is open to HR again once whoever had the part has left', async () => {
        const { hr, employeeId, basic, change } = await parts('OWNER_ALL');
        await prisma.employee.update({ where: { id: employeeId }, data: { status: 'EXITED', exitDate: parseDay('2026-09-30') } });
        expect(await change(hr, basic, { kind: 'DEARNESS' })).toBe('done');
      });
    });

    it('an account that is planned later is named, because it takes over on its day', async () => {
      const { owner, enter, list } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      await enter('700055556666', '2027-02-01', owner);
      await enter(NEXT, '2027-01-01');
      expect(await list()).toMatchObject([{ now: 'Asha Rao, •••• 2222, HDFC0000123', until: '2027-01-31', others: [{ pay: 'Asha Rao, •••• 6666, HDFC0000123', from: '2027-02-01', until: null, effect: 'STAYS' }], seen: null }]);
      at('2027-02-02');
      expect(await list()).toMatchObject([{ now: 'Asha Rao, •••• 6666, HDFC0000123', until: null, others: [] }]);
    });

    it('an account waits, the old one stays, and after the yes it goes into the record', async () => {
      const { hr, owner, employeeId, enter, accounts, list, confirm, record, story } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      const before = await record();
      expect(before).toMatchObject({ bankAccountName: 'Asha Rao', hint: '2222' });
      expect(await enter(NEXT, '2026-12-26')).toMatchObject({ waits: true, version: before.recordVersion, changes: [{ kind: 'BANK', now: 'Asha Rao, •••• 2222, HDFC0000123', next: 'Asha Rao, •••• 4444, HDFC0000123', by: 'Meena' }] });
      expect(await record()).toEqual(before);
      expect(await list()).toHaveLength(1);
      await confirm();
      expect(await record()).toMatchObject({ hint: '4444', recordVersion: expect.any(Number) });
      expect((await record()).recordVersion).toBeGreaterThan(before.recordVersion);
      expect(await prisma.hrBankAccount.findFirstOrThrow({ where: { employeeId, hint: '4444' } })).toMatchObject({ enteredById: hr.id, confirmedById: owner.id });
      expect((await story('employee')).slice(-2)).toEqual([
        expect.stringMatching(/^BANK_CHANGE_ASKED by Meena: bankAccountNumber •••• 2222 > •••• 4444/), expect.stringMatching(/^BANK_ACCOUNT_SET by Meena: bankAccountNumber •••• 2222 > •••• 4444, from - > 2026-12-26, confirmedBy - > Suganya$/),
      ]);
      expect(await accounts()).toMatchObject({ changes: [] });
      expect(await prisma.hrPayChange.findFirstOrThrow({ where: { employeeId, state: 'CONFIRMED' } })).toMatchObject({ hint: null, ciphertext: null, holder: 'Asha Rao' });
    });

    it('an account whose first day has passed starts on the day of the yes', async () => {
      const { enter, confirm, accounts } = await waiting();
      await enter(NUMBER, '2027-01-01');
      at('2027-01-05');
      await confirm();
      expect((await accounts()).lines).toMatchObject([{ state: 'CURRENT', from: '2027-01-05', account: '•••• 2222' }]);
    });

    it('a refused account is named without a digit of it, and one that ends says so', async () => {
      const { hr, owner, enter, accounts, refuse, as, employeeId } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      await enter(NEXT);
      await refuse();
      expect((await accounts()).changes).toMatchObject([{ next: 'Asha Rao, HDFC0000123', now: null }]);
      await enter(null);
      await refuse();
      const { version } = await accounts();
      await as(() => services.accounts.add(hr, employeeId, { way: 'UPI', from: '2027-01-01', upi: 'asha@bank', version }));
      expect((await accounts()).changes[0]).toMatchObject({ now: 'No UPI ID', next: 'asha@bank' });
      await refuse();
      const page = await accounts();
      expect(page.changes.map(({ next }) => next)).toEqual(['Another UPI ID', 'No account', 'Asha Rao, HDFC0000123']);
      expect(JSON.stringify(page.changes)).not.toMatch(/4444|asha@bank/);
    });

    it('the yes of the person counts at the moment of the yes of the Owner', async () => {
      const { enter, confirm, list } = await waiting();
      await enter(NUMBER);
      needsYes = true;
      expect(await refusal(confirm())).toBe('409 BANK_YES_MISSING');
      expect(await list()).toHaveLength(1);
      needsYes = false;
      expect(await confirm()).toEqual({ waiting: [] });
    });

    it('on the page of the person everything else is saved, and the bank details wait', async () => {
      const { owner, edit, enter, list, record, confirm } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      const { recordVersion: version } = await record();
      expect(await edit({ designation: 'Cashier', bankAccountNumber: NEXT, upiId: 'asha@bank', version })).toMatchObject({ designation: 'Cashier', bankWaits: true, upiId: null });
      expect(await record()).toMatchObject({ designation: 'Cashier', hint: '2222', upiId: null });
      // What was not sent is as on the record.
      expect((await list()).map(({ kind, next }) => `${kind}: ${next}`).sort()).toEqual(['BANK: Asha Rao, •••• 4444, HDFC0000123', 'UPI: asha@bank']);
      await confirm();
      await confirm();
      expect(await record()).toMatchObject({ hint: '4444', upiId: 'asha@bank' });
      expect(await edit({ designation: 'Manager', bankAccountName: 'Asha Rao', upiId: 'asha@bank' })).not.toHaveProperty('bankWaits');
    });

    it('bank details typed by the Owner on the page of the person end what waits for them', async () => {
      const { owner, edit, enter, list } = await waiting();
      await enter(NUMBER);
      await edit({ upiId: 'asha@bank' }, owner);
      expect(await list()).toHaveLength(1);
      await edit({ bankAccountName: 'Asha Rao', bankAccountNumber: NEXT, bankIfsc: 'HDFC0000123' }, owner);
      expect(await list()).toEqual([]);
    });

    it('somebody new is added, and their account waits', async () => {
      const { hr, as, list, confirm } = await waiting();
      const added = await as(() => services.employees.create(hr, { name: 'Bala', employeeCode: `N-${++seq}`, bankAccountName: 'Bala', bankAccountNumber: NUMBER, bankIfsc: 'hdfc0000123' } as never)) as { id: string; bankWaits?: boolean };
      expect(added).toMatchObject({ bankWaits: true, bankAccountName: null });
      expect(await list()).toMatchObject([{ employee: { name: 'Bala' }, now: 'No account', next: 'Bala, •••• 2222, HDFC0000123', day: '2026-12-26' }]);
      await confirm();
      expect(await prisma.employee.findUniqueOrThrow({ where: { id: added.id } })).toMatchObject({ bankAccountName: 'Bala', bankIfsc: 'HDFC0000123' });
    });

    it('a coming account is taken back only by the Owner', async () => {
      const { owner, hr, employeeId, enter, accounts, as } = await waiting();
      const { lines: [{ id }], version } = await enter(NUMBER, '2027-02-01', owner);
      expect(await refusal(as(() => services.accounts.takeBack(hr, employeeId, id, version)))).toBe('403 OWNER_ONLY');
      await as(() => services.accounts.takeBack(owner, employeeId, id, version));
      expect((await accounts()).lines).toEqual([]);
    });

    it('while the new payroll is switched off only the Owner changes pay and accounts, and everything else is saved', async () => {
      const { owner, componentId, employeeId, lineId, edit, record, as, hr, list, setPay } = await waiting();
      await setPay(20_000);
      isOn = false;
      const older = (user: RequestUser) => as(() => services.payroll.addStructureLine(user, employeeId, { componentId, amount: 1 }));
      expect(await refusal(older(hr))).toBe('403 OWNER_ONLY');
      expect(await refusal(as(() => services.payroll.removeStructureLine(hr, lineId, '2027-03-31')))).toBe('403 OWNER_ONLY');
      expect(await refusal(edit({ designation: 'Cashier', upiId: 'asha@bank' }))).toBe('403 OWNER_ONLY');
      expect(await record()).toMatchObject({ designation: null, upiId: null });
      await edit({ designation: 'Cashier', upiId: null });
      expect(await record()).toMatchObject({ designation: 'Cashier' });
      await edit({ upiId: 'asha@bank' }, owner);
      expect(await record()).toMatchObject({ upiId: 'asha@bank' });
      isOn = true;
      expect(await list()).toHaveLength(1);
    });

    it('with the setting back what waits goes on waiting, and new changes count', async () => {
      const { choose, setPay, list, lines, part, as, hr, employeeId } = await waiting();
      await setPay(20_000);
      await choose('OWNER');
      expect(await list()).toHaveLength(1);
      const other = await part();
      await prisma.salaryComponent.update({ where: { id: other }, data: { kind: 'TRAVEL', wageGroup: 'ALLOWANCE' } });
      expect(await as(() => services.payroll.addStructureLine(hr, employeeId, { componentId: other, amount: 5, reason: 'x' }))).toHaveProperty('state');
      expect([(await list()).length, await lines()]).toEqual([1, ['18000 from 2027-01-01']]);
    });

    it('nobody but the Owner changes their own pay or account, nor the account of a hidden person, not even for later', async () => {
      const { hr, employeeId, lineId, setPay, endPay, accounts, edit, list, as } = await waiting();
      const { version } = await accounts();
      const add = () => as(() => services.accounts.add(hr, employeeId, { way: 'UPI', from: '2027-01-01', upi: 'asha@bank', version }));
      await prisma.employee.update({ where: { id: employeeId }, data: { payHiddenAt: new Date() } });
      expect(await refusal(add())).toBe('403 PAY_HIDDEN');
      await prisma.employee.update({ where: { id: employeeId }, data: { payHiddenAt: null, userId: hr.id } });
      expect([await refusal(setPay(1)), await refusal(endPay(lineId, '2027-03-31')), await refusal(add()), await refusal(edit({ upiId: 'asha@bank' }))]).toEqual(Array(4).fill('403 OWN_RECORD'));
      expect(await list()).toEqual([]);
    });

    it('a part becomes an old deduction only through the Owner, which ends what waits for it', async () => {
      const { companyId, owner, hr, employeeId, list, as, part, setPay } = await waiting();
      const fee = await part();
      await prisma.salaryComponent.update({ where: { id: fee }, data: { type: 'DEDUCTION' } });
      await setPay(50, { componentId: fee, effectiveFrom: '2026-12-01' });
      await prisma.hrPayroll.create({ data: { companyId, firstMonth: parseDay('2027-01-01'), version: 1, changedById: owner.id, changedAt: new Date() } });
      const old = (user: RequestUser) => as(() => services.payroll.updateComponent(user, fee, { kind: 'OLD_STATUTORY' }));
      expect(await refusal(old(hr))).toBe('403 OWNER_ONLY');
      expect(await list()).toMatchObject([{ employee: { id: employeeId }, next: '₹50 a month' }]);
      await old(owner);
      expect(await list()).toEqual([]);
    });

    it('a last day and an account of the Owner count at once too, and end what waits for the same', async () => {
      const { owner, lineId, setPay, endPay, enter, list, lines } = await waiting();
      await setPay(20_000);
      await enter(NUMBER);
      await endPay(lineId, '2027-03-31', owner);
      expect(await list()).toMatchObject([{ kind: 'BANK' }]);
      await enter(NEXT, '2027-01-01', owner);
      expect([await list(), await lines()]).toEqual([[], ['18000 from 2027-01-01 to 2027-03-31']]);
    });

    it('what an older server changed meanwhile is what the Owner sees, and what the yes is checked against', async () => {
      const { employeeId, lineId, endPay, list, confirm, lines, story, as, hr, accounts } = await waiting();
      await endPay(lineId, '2027-03-31');
      await prisma.employeeSalaryStructureLine.update({ where: { id: lineId }, data: { amount: 18_500, effectiveTo: parseDay('2027-02-28'), endedOn: parseDay('2027-02-28'), endedAt: new Date(), endReason: 'REMOVED', supersededAt: new Date() } });
      expect(await list()).toMatchObject([{ now: '₹18,500 a month', next: 'Ends' }]);
      expect(await refusal(confirm())).toBe('400');
      expect([(await list()).length, await lines()]).toEqual([1, ['18500 from 2027-01-01 to 2027-02-28']]);
      await prisma.hrPayChange.deleteMany({ where: { employeeId } });

      const { version } = await accounts();
      await as(() => services.accounts.add(hr, employeeId, { way: 'UPI', from: '2026-12-26', upi: 'asha@bank', version }));
      await prisma.employee.update({ where: { id: employeeId }, data: { upiId: 'asha@bank' } });
      expect(await confirm()).toEqual({ waiting: [] });
      expect((await accounts()).lines).toHaveLength(1);
      expect((await story('employee')).filter((line) => line.startsWith('BANK_ACCOUNT_SET'))).toEqual([]);
    });

    it('the history names the account that counts on the first day, also when that is one that comes before it', async () => {
      const { owner, enter, confirm, story } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      await enter('700055556666', '2027-01-01', owner);
      await enter(NEXT, '2027-02-01');
      await confirm();
      expect((await story('employee')).at(-1)).toMatch(/^BANK_ACCOUNT_SET by Meena: bankAccountNumber •••• 6666 > •••• 4444, from - > 2027-02-01/);
    });

    it('while the new payroll is switched off HR enters no account, neither for somebody nor with a new person', async () => {
      const { companyId, owner, hr, employeeId, accounts, as } = await waiting();
      const { version } = await accounts();
      isOn = false;
      expect(await refusal(as(() => services.accounts.add(hr, employeeId, { way: 'UPI', from: '2027-01-01', upi: 'asha@bank', version })))).toBe('403 OWNER_ONLY');
      const create = (user: RequestUser) => as<unknown>(() => services.employees.create(user, { name: 'Bala', employeeCode: `N-${++seq}`, upiId: 'bala@bank' } as never));
      expect(await refusal(create(hr))).toBe('403 OWNER_ONLY');
      expect(await prisma.employee.count({ where: { companyId } })).toBe(1);
      expect(await refusal(create(owner))).toBe('done');
    });

    it('a part that becomes a percentage of something else ends what waits with it, and another name or group does not', async () => {
      const { companyId, owner, hr, employeeId, componentId, part, setPay, list, confirm, as } = await waiting();
      const [house, special] = [await part(), await part()];
      await prisma.salaryComponent.update({ where: { id: house }, data: { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: componentId } });
      await prisma.salaryComponent.update({ where: { id: special }, data: { kind: 'OTHER', wageGroup: 'FULL' } });
      await prisma.hrPayroll.create({ data: { companyId, firstMonth: parseDay('2027-01-01'), version: 1, changedById: owner.id, changedAt: new Date() } });
      const change = (id: string, dto: object) => as(() => services.payroll.updateComponent(hr, id, dto as never));
      await setPay(40, { componentId: house, unit: 'PERCENT' });
      const [asked] = await list();
      expect(asked).toMatchObject({ next: '40% of Basic pay' });
      await change(house, { name: 'House' });
      expect(await list()).toMatchObject([{ id: asked.id }]);
      await change(house, { percentOfId: special, calc: 'PERCENT' });
      expect([await list(), await refusal(confirm(owner, asked.id))]).toEqual([[], '409 CHANGE_DECIDED']);
      expect(await prisma.employeeSalaryStructureLine.count({ where: { employeeId, componentId: house } })).toBe(0);

      const travel = await part();
      await prisma.salaryComponent.update({ where: { id: travel }, data: { kind: 'SPECIAL', wageGroup: 'FULL' } });
      await setPay(500, { componentId: travel });
      await change(travel, { wageGroup: 'ALLOWANCE' });
      expect(await list()).toHaveLength(1);
      await change(travel, { calc: 'PERCENT', percentOfId: componentId });
      expect(await list()).toEqual([]);
    });

    it('the account that counts already, entered again, takes back what waits in its place, for a bank account and a UPI ID', async () => {
      const { owner, hr, employeeId, enter, accounts, list, confirm, as } = await waiting();
      const upi = async (id: string | null, user = hr) => { const { version } = await accounts(user); return as(() => services.accounts.add(user, employeeId, { way: 'UPI', from: '2026-12-26', upi: id, version })); };
      await enter(NUMBER, '2026-12-26', owner);
      await upi('asha@bank', owner);
      await enter(NEXT);
      await upi('wrong@bank');
      const [bank] = await list();
      const { version } = await accounts();
      expect(await enter(NUMBER)).toMatchObject({ version, changes: [{ kind: 'UPI' }] });
      expect(await refusal(confirm(owner, bank.id))).toBe('409 CHANGE_DECIDED');
      expect(await upi('asha@bank')).toMatchObject({ version, changes: [] });
      expect(await list()).toEqual([]);
      expect(await prisma.hrPayChange.findMany({ where: { employeeId }, select: { state: true, ciphertext: true, upiId: true } })).toEqual(Array(2).fill({ state: 'REPLACED', ciphertext: null, upiId: null }));
    });

    it('of somebody without an account "none" takes back what waits', async () => {
      const { enter, list } = await waiting();
      await enter(NUMBER);
      expect(await list()).toHaveLength(1);
      expect(await enter(null)).toMatchObject({ changes: [] });
      expect(await list()).toEqual([]);
    });

    it('the bank details of the form that are as they were take back nothing', async () => {
      const { owner, enter, edit, list } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      await enter(NEXT);
      expect(await edit({ designation: 'Cashier', bankAccountName: 'Asha Rao', bankIfsc: 'HDFC0000123' })).not.toHaveProperty('bankWaits');
      expect(await list()).toHaveLength(1);
    });

    it('the list names the account that a yes would end, also one that has started since', async () => {
      const { owner, enter, list } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      await enter('700055556666', '2027-01-05', owner);
      await enter(NEXT, '2027-01-01');
      expect(await list()).toMatchObject([{ now: 'Asha Rao, •••• 2222, HDFC0000123' }]);
      at('2027-01-10');
      expect(await list()).toMatchObject([{ now: 'Asha Rao, •••• 6666, HDFC0000123', day: '2027-01-01' }]);
    });

    it('another number that ends as the one before is called another one, without a digit more of it', async () => {
      const { owner, hr, employeeId, enter, list, accounts, refuse, as } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      await enter('999988882222');
      expect(await list()).toMatchObject([{ now: 'Asha Rao, •••• 2222, HDFC0000123', next: 'Asha Rao, •••• 2222 (another number), HDFC0000123' }]);
      expect((await accounts()).changes).toMatchObject([{ next: 'Asha Rao, •••• 2222 (another number), HDFC0000123' }]);
      const { version } = await accounts();
      await as(() => services.accounts.add(hr, employeeId, { way: 'BANK', from: '2027-01-01', holder: 'Asha R', account: NUMBER, ifsc: 'HDFC0000123', version }));
      expect(await list()).toMatchObject([{ next: 'Asha R, •••• 2222, HDFC0000123' }]);
      await enter(NEXT);
      expect(await list()).toMatchObject([{ next: 'Asha Rao, •••• 4444, HDFC0000123' }]);
      await enter('999988882222');
      await refuse();
      expect((await accounts()).changes).toMatchObject([{ next: 'Asha Rao, HDFC0000123' }]);
    });

    it('each change is shown beside the pay of its own person and part, per hour or per month', async () => {
      const { companyId, employeeId, componentId, hr, hire, part, setPay, list, as } = await waiting();
      const [other, somebody, day] = [await part(), await hire(), parseDay('2027-01-01')];
      await prisma.salaryComponent.update({ where: { id: other }, data: { kind: 'OTHER', wageGroup: 'FULL' } });
      await prisma.employee.update({ where: { id: somebody }, data: { payType: 'HOURLY' } });
      await prisma.employeeSalaryStructureLine.createMany({ data: [
        { companyId, employeeId, componentId: other, amount: 5_000, payType: 'MONTHLY', effectiveFrom: day, typedOn: day }, { companyId, employeeId: somebody, componentId, amount: 90, payType: 'HOURLY', effectiveFrom: day, typedOn: day },
      ] });
      await setPay(20_000);
      await setPay(6_000, { componentId: other });
      await as(() => services.payroll.addStructureLine(hr, somebody, { componentId, amount: 100, effectiveFrom: '2027-01-01', reason: 'Raise' }));
      expect((await list()).map(({ now, next }) => `${now} > ${next}`)).toEqual(['₹18,000 a month > ₹20,000 a month', '₹5,000 a month > ₹6,000 a month', '₹90 an hour > ₹100 an hour']);
    });

    it('the form asks for an account only with a fresh code and with the yes of the person', async () => {
      const { hr, edit, list } = await waiting();
      expect(await refusal(edit({ upiId: 'asha@bank' }, { ...hr, hrCodeNeeded: true } as RequestUser))).toBe('403 HR_CODE_REQUIRED');
      needsYes = true;
      expect(await refusal(edit({ upiId: 'asha@bank' }))).toBe('409 BANK_YES_MISSING');
      expect(await list()).toEqual([]);
    });

    it('the history shows a request for an account only with the right to bank details', async () => {
      const { hr, enter, as } = await waiting();
      await enter(NUMBER);
      const seen = async (permissions: string[]) => (await as(() => services.history.list({ ...hr, permissions }, { kind: 'employee', take: 100 }))).data.map(({ action }) => action);
      expect(await seen(RIGHTS)).toEqual(['BANK_CHANGE_ASKED']);
      expect(await seen(RIGHTS.filter((right) => right !== 'employee:private'))).toEqual([]);
    });

    it('pay of a part without a kind does not wait once the first month is known', async () => {
      const { companyId, owner, part, setPay, list } = await waiting();
      const unknown = await part();
      await prisma.hrPayroll.create({ data: { companyId, firstMonth: parseDay('2027-01-01'), version: 1, changedById: owner.id, changedAt: new Date() } });
      expect(await refusal(setPay(500, { componentId: unknown }))).toBe('409 PART_NOT_SET');
      expect(await list()).toEqual([]);
    });

    it('the pay of a person says nothing of an account that waits', async () => {
      const { hr, employeeId, enter, as } = await waiting();
      await enter(NUMBER);
      expect(await as(() => services.pay.of(hr, employeeId))).toMatchObject({ changes: [] });
    });

    it('a yes stands in the audit log', async () => {
      const { companyId, owner, setPay, confirm } = await waiting();
      await setPay(20_000);
      await confirm();
      expect(await prisma.auditLog.findMany({ where: { companyId, entityType: 'HR_PAY_CHANGE' }, select: { userId: true, newValues: true } })).toEqual([{ userId: owner.id, newValues: { event: 'CONFIRMED', kind: 'PAY_SET' } }]);
    });

    it('what an older server wrote into the record gets its line also when the yes is refused', async () => {
      const { employeeId, enter, confirm } = await waiting();
      await enter(NUMBER);
      await prisma.employee.update({ where: { id: employeeId }, data: { upiId: 'old@bank' } });
      needsYes = true;
      expect(await refusal(confirm())).toBe('409 BANK_YES_MISSING');
      expect(await prisma.hrBankAccount.findMany({ where: { employeeId }, select: { upiId: true } })).toEqual([{ upiId: 'old@bank' }]);
    });

    it('an end and a mistake name the pay of the line that they are about', async () => {
      const { owner, setPay, endPay, employeeId, list, refuse, as, hr } = await waiting();
      await setPay(25_000, { effectiveFrom: '2027-02-01' }, owner);
      const lineOf = async (amount: number) => (await prisma.employeeSalaryStructureLine.findFirstOrThrow({ where: { employeeId, amount, ...NOT_CORRECTED } })).id;
      await endPay(await lineOf(25_000), '2027-01-31');
      expect(await list()).toMatchObject([{ now: '₹25,000 a month', next: 'Taken out as a mistake', day: '2027-02-01' }]);
      await endPay(await lineOf(18_000), '2027-01-15');
      expect(await list()).toMatchObject([{ now: '₹18,000 a month', next: 'Ends', day: '2027-01-15' }]);
      await endPay(await lineOf(25_000), '2027-01-31');
      await refuse();
      expect((await as(() => services.pay.of(hr, employeeId))).changes).toMatchObject([{ now: '₹25,000 a month', next: 'Taken out as a mistake', day: '2027-02-01', refused: { reason: 'Too early' } }]);
    });

    it('planned pay that a yes takes out is named, and a yes that was given for something else is refused', async () => {
      const { owner, setPay, list, lines, confirm, as } = await waiting();
      await setPay(25_000, { effectiveFrom: '2027-02-01' }, owner);
      await setPay(20_000);
      const [before] = await list();
      const planned = { pay: '₹25,000 a month', from: '2027-02-01', until: null };
      expect(before).toMatchObject({ now: '₹18,000 a month', next: '₹20,000 a month', until: '2027-01-31', others: [{ ...planned, effect: 'STAYS' }] });
      at('2027-02-02');
      for (const seen of [before.seen, null]) expect(await refusal(as(() => services.changes.confirm(owner, before.id, seen)))).toBe('409 CHANGE_LOOKS_DIFFERENT');
      expect(await lines()).toEqual(['18000 from 2027-01-01 to 2027-01-31', '25000 from 2027-02-01']);
      expect(await list()).toMatchObject([{ now: '₹18,000 a month', until: null, others: [{ ...planned, effect: 'TAKEN_OUT' }] }]);
      expect(await confirm()).toEqual({ waiting: [] });
      expect(await lines()).toEqual(['20000 from 2027-01-01']);
    });

    it('after a mistake the pay before it is named, because it goes on', async () => {
      const { owner, employeeId, setPay, endPay, list, confirm, lines } = await waiting();
      await setPay(25_000, { effectiveFrom: '2027-02-01' }, owner);
      const { id } = await prisma.employeeSalaryStructureLine.findFirstOrThrow({ where: { employeeId, amount: 25_000 } });
      await endPay(id, '2027-01-31');
      expect(await list()).toMatchObject([{ until: null, others: [{ pay: '₹18,000 a month', from: '2027-01-01', until: null, effect: 'CHANGES' }] }]);
      await confirm();
      expect(await lines()).toEqual(['18000 from 2027-01-01']);
    });

    it('for somebody who has left HR can ask and the Owner can say yes, and the list says since when', async () => {
      const { employeeId, setPay, enter, list, confirm } = await waiting();
      await setPay(20_000);
      expect(await list()).toMatchObject([{ employee: { left: null } }]);
      await prisma.employee.update({ where: { id: employeeId }, data: { status: 'EXITED', exitDate: parseDay('2026-12-20') } });
      expect(await setPay(21_000, { effectiveFrom: '2026-12-01' })).toEqual({ waits: true });
      await enter(NUMBER, '2026-12-26');
      expect(await list()).toMatchObject([{ kind: 'PAY_SET', employee: { left: { on: '2026-12-20' } } }, { kind: 'BANK', employee: { left: { on: '2026-12-20' } }, seen: null }]);
      await confirm();
      expect(await confirm()).toEqual({ waiting: [] });
    });

    it('a refused percentage does not name another part later', async () => {
      const { companyId, owner, hr, employeeId, componentId, part, setPay, list, refuse, as } = await waiting();
      const [house, special] = [await part(), await part()];
      await prisma.salaryComponent.update({ where: { id: house }, data: { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: componentId } });
      await prisma.salaryComponent.update({ where: { id: special }, data: { kind: 'OTHER', wageGroup: 'FULL', name: 'Special' } });
      await prisma.hrPayroll.create({ data: { companyId, firstMonth: parseDay('2027-01-01'), version: 1, changedById: owner.id, changedAt: new Date() } });
      await setPay(40, { componentId: house, unit: 'PERCENT' });
      expect(await list()).toMatchObject([{ next: '40% of Basic pay' }]);
      await refuse();
      await as(() => services.payroll.updateComponent(hr, house, { calc: 'PERCENT', percentOfId: special } as never));
      expect((await as(() => services.pay.of(hr, employeeId))).changes).toMatchObject([{ next: '40%' }]);
    });

    it('who may read pay and not change it finds no request in the history', async () => {
      const { hr, setPay, refuse, confirm, as } = await waiting();
      await setPay(26_000);
      await refuse();
      await setPay(20_000);
      const seen = async (permissions: string[]) => (await as(() => services.history.list({ ...hr, permissions }, { take: 100 }))).data.map(({ action }) => action).sort();
      const reader = RIGHTS.filter((right) => right !== 'payroll:manage');
      expect(await seen(reader)).toEqual([]);
      await confirm();
      expect(await seen(reader)).toEqual(['PAY_SET']);
      expect(await seen(RIGHTS)).toEqual(['PAY_CHANGE_ASKED', 'PAY_CHANGE_ASKED', 'PAY_CHANGE_REFUSED', 'PAY_SET']);
    });

    it('who may read bank details and not change people is told of no request, and HR is, also on the own record', async () => {
      const { owner, hr, employeeId, enter, accounts, as } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      await enter(NEXT);
      const readers = [{ ...hr, permissions: RIGHTS.filter((right) => right !== 'employee:write') }, { ...hr, isHr: false, role: RoleName.ACCOUNTANT }];
      const requests = async (user: RequestUser) => (await as(() => services.history.list(user, { kind: 'employee', take: 100 }))).data.filter(({ action }) => action === 'BANK_CHANGE_ASKED').length;
      for (const reader of readers) expect([(await accounts(reader)).lines.length, (await accounts(reader)).changes, await requests(reader)]).toEqual([1, [], 0]);
      await prisma.employee.update({ where: { id: employeeId }, data: { userId: hr.id } });
      expect([(await accounts()).canChange, (await accounts()).changes.length, await requests(hr)]).toEqual([false, 1, 1]);
    });

    it('taking back a request by entering what counts stands in the history and in the answer, also for a page that did not know of it', async () => {
      const { companyId, owner, enter, story } = await waiting();
      await enter(NUMBER, '2026-12-26', owner);
      expect(await enter(NUMBER)).not.toHaveProperty('takenBack');
      const before = await story('employee');
      await enter(NEXT);
      expect(await enter(NUMBER)).toMatchObject({ takenBack: true, changes: [] });
      expect((await story('employee')).slice(before.length + 1)).toEqual(['BANK_CHANGE_TAKEN_BACK by Meena: bankAccountNumber •••• 4444 > •••• 2222']);
      expect(await enter(NUMBER)).not.toHaveProperty('takenBack');
      expect(await story('employee')).toHaveLength(before.length + 2);
      expect(await prisma.hrOwnerAlert.count({ where: { companyId, history: { action: 'BANK_CHANGE_TAKEN_BACK' } } })).toBe(0);
    });

    it('of a hidden person HR sees nothing that waits', async () => {
      const { hr, employeeId, setPay, list, accounts, as } = await waiting();
      await setPay(20_000);
      await prisma.employee.update({ where: { id: employeeId }, data: { payHiddenAt: new Date() } });
      expect([await refusal(as(() => services.pay.of(hr, employeeId))), await refusal(accounts())]).toEqual(['403 PAY_HIDDEN', '403 PAY_HIDDEN']);
      expect(await list()).toHaveLength(1);
    });
  });

  it('the list of the Owner is read with no more queries for 200 changes than for 4, and in under 2 seconds', async () => {
    const { companyId, employeeId, componentId, set, hire, change } = await company();
    const owner = { id: randomUUID(), companyId, role: RoleName.OWNER, permissions: ['payroll:read'] } as unknown as RequestUser;
    const office = new HrOffice({ isEnabled: async () => true } as never);
    const changes = new PayChangesService(prisma, new AuditService(prisma), office, { isNeeded: async () => false } as never);
    const list = () => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await changes.list(owner));
    const day = parseDay('2027-01-01');
    /** Everybody has pay and an account, and both wait for others. */
    const ask = async (id: string) => {
      if (id !== employeeId) await prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId: id, componentId, amount: 18_000, payType: 'MONTHLY', effectiveFrom: day, typedOn: day } });
      await prisma.hrBankAccount.create({ data: { companyId, employeeId: id, way: 'BANK', holder: 'Before', ifsc: 'HDFC0000123', applied: true, enteredAt: new Date() } });
      await change({ ...set, employeeId: id });
      await change({ kind: 'BANK', holder: 'After', ifsc: 'HDFC0000123', employeeId: id });
    };
    for (const id of [employeeId, await hire()]) await ask(id);
    const few = await queries.of(list);
    for (let more = 0; more < 98; more++) await ask(await hire());
    const start = performance.now();
    const many = await queries.of(list);
    const took = Math.round(performance.now() - start);
    // The first time also reads the time zone of the company, which is remembered for a while.
    expect(many).toBeLessThanOrEqual(few);
    expect(took).toBeLessThan(2_000);
    const { waiting } = await list();
    expect(waiting).toHaveLength(200);
    expect(new Set(waiting.map(({ kind, now, next }) => `${kind}: ${now} > ${next}`))).toEqual(new Set(['PAY_SET: ₹18,000 a month > ₹20,000 a month', 'BANK: Before, HDFC0000123 > After, HDFC0000123']));
  });

  it('a new vault key also seals the number of an account that waits', async () => {
    const [oldKey, newKey] = [`pc-${tag}-1`, `pc-${tag}-2`];
    const keys = (...ids: string[]) => ids.map((id) => `${id}:${Buffer.alloc(32, id).toString('base64')}`).join();
    const saved = { SECRET_VAULT_KEYS: process.env.SECRET_VAULT_KEYS, SECRET_VAULT_ACTIVE_KEY: process.env.SECRET_VAULT_ACTIVE_KEY };
    try {
      Object.assign(process.env, { SECRET_VAULT_KEYS: keys(oldKey), SECRET_VAULT_ACTIVE_KEY: oldKey });
      const { companyId, employeeId, change } = await company();
      const { hint, kekId, wrappedKey, ciphertext } = sealedNumber({ companyId, employeeId }, 'BANK_ACCOUNT', '500011112222');
      const { id } = await change({ kind: 'BANK', hint, kekId, wrappedKey, ciphertext });
      await change({ kind: 'UPI', upiId: 'asha@bank' });
      expect(await secretsByKey(prisma)).toMatchObject({ [oldKey]: 1 });

      Object.assign(process.env, { SECRET_VAULT_KEYS: keys(oldKey, newKey), SECRET_VAULT_ACTIVE_KEY: newKey });
      expect(await rewrapStaleSecrets(prisma, keyringFromEnv(process.env), companyId)).toEqual({ rewrapped: 1, changedMeanwhile: 0, failed: [] });
      process.env.SECRET_VAULT_KEYS = keys(newKey);
      const row = await prisma.hrPayChange.findUniqueOrThrow({ where: { id } });
      expect(openEmployeeSecret({ companyId, employeeId, kind: 'BANK_ACCOUNT', kekId: row.kekId!, wrappedKey: row.wrappedKey!, ciphertext: row.ciphertext! })).toBe('500011112222');
      expect(await secretsByKey(prisma)).not.toHaveProperty(oldKey);
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it('an older server goes on writing pay lines, accounts and facts, and running the migrations again changes nothing', async () => {
    const { companyId, employeeId, componentId, lineId, set, change, totals } = await company();
    await change(set);
    await totals();
    // That server knows none of the new columns.
    await prisma.$executeRaw`INSERT INTO hr_bank_accounts (id, company_id, employee_id, way, upi_id, applied, entered_at) VALUES (${randomUUID()}::uuid, ${companyId}::uuid, ${employeeId}::uuid, 'UPI', 'asha@bank', true, now())`;
    await prisma.$executeRaw`INSERT INTO hr_person_statutory (employee_id, company_id, version, changed_by_id, changed_at) VALUES (${employeeId}::uuid, ${companyId}::uuid, 1, ${randomUUID()}::uuid, now())`;
    await prisma.$executeRaw`INSERT INTO employee_salary_structure_lines (id, company_id, employee_id, component_id, amount, pay_type, effective_from, typed_on)
      VALUES (${randomUUID()}::uuid, ${companyId}::uuid, ${employeeId}::uuid, ${componentId}::uuid, 100, 'MONTHLY', '2027-02-01', '2027-01-01')`;
    const ofCompany = { where: { companyId }, orderBy: { employeeId: 'asc' } } as const;
    const rows = async () => ({
      lines: await prisma.employeeSalaryStructureLine.findMany({ where: { companyId }, orderBy: { effectiveFrom: 'asc' } }), accounts: await prisma.hrBankAccount.findMany(ofCompany),
      facts: await prisma.hrPersonStatutory.findMany(ofCompany), changes: await prisma.hrPayChange.findMany(ofCompany), totals: await prisma.hrOpeningTotals.findMany(ofCompany),
    });
    const before = await rows();
    expect(before).toMatchObject({ lines: [{ id: lineId, confirmedById: null }, { confirmedById: null }], accounts: [{ confirmedById: null }], facts: [{ ptFreeReason: null }] });
    for (const name of MIGRATIONS) {
      const sql = readFileSync(join(__dirname, '../prisma/migrations', name, 'migration.sql'), 'utf8');
      await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
    }
    expect(await rows()).toEqual(before);
  });

  it('another company neither reads nor writes what waits, nor the totals', async () => {
    const [a, b] = [await company(), await company()];
    const { id } = await b.change(b.set);
    const { employeeId } = await b.totals();
    const as = <T>(companyId: string, work: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
    const seen = async () => [await prisma.hrPayChange.count({ where: { id } }), await prisma.hrOpeningTotals.count({ where: { employeeId } })];
    expect([await as(a.companyId, seen), await as(b.companyId, seen)]).toEqual([[0, 0], [1, 1]]);
    expect((await as(a.companyId, () => prisma.hrPayChange.updateMany({ where: { id }, data: decided('CONFIRMED') }))).count).toBe(0);
    expect((await as(a.companyId, () => prisma.hrOpeningTotals.deleteMany({ where: { employeeId } }))).count).toBe(0);
    await expect(as(a.companyId, () => b.change({ kind: 'BANK', isNone: true }))).rejects.toThrow(/row-level security/);
    const other = await b.hire();
    await expect(as(a.companyId, () => b.totals({ employeeId: other }))).rejects.toThrow(/row-level security/);
  });
});
