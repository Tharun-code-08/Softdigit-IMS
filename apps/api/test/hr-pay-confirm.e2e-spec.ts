import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BillingCycle, Prisma, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { openEmployeeSecret, sealedNumber } from '../src/modules/employees/employee-secrets';
import { askOwner, endWaiting, type NewPayChange } from '../src/modules/payroll/changes/pay-changes';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { keyringFromEnv } from '../src/modules/secret-vault/vault-crypto';
import { rewrapStaleSecrets, secretsByKey } from '../src/modules/secret-vault/vault-rotation';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MIGRATIONS = ['20270724030000_hr_pay_confirm', '20270724031000_hr_pay_line_confirmed', '20270724032000_hr_bank_account_confirmed', '20270724033000_hr_tax_free'];
const SEALED = { hint: '2222', kekId: 'k1', wrappedKey: 'wrapped', ciphertext: 'sealed' };

/** Changes of pay and accounts that wait for the Owner, and opening totals, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Changes that wait for the Owner (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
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
    const asked = { companyId, employeeId, day, askedById: randomUUID(), askedAt: new Date() };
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
