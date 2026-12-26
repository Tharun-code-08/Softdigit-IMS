import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { type HrBankAccount, type Prisma, RoleName } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AuditService } from '../src/modules/audit/audit.service';
import { bringCompanyAccounts } from '../src/modules/employees/account-store';
import type { UpdateEmployeeDto } from '../src/modules/employees/dto/update-employee.dto';
import { openEmployeeSecret, saveSecret } from '../src/modules/employees/employee-secrets';
import { EmployeeSecretsBackfillService } from '../src/modules/employees/employee-secrets-backfill.service';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { JobUpkeepService } from '../src/modules/hr-job/job-upkeep.service';
import type { NewBankAccountDto } from '../src/modules/payroll/accounts/bank-accounts.dto';
import { BankAccountsService } from '../src/modules/payroll/accounts/bank-accounts.service';
import { formatDay } from '../src/modules/payroll/pay-lines';
import * as vault from '../src/modules/secret-vault/vault-crypto';
import { rewrapStaleSecrets, secretsByKey } from '../src/modules/secret-vault/vault-rotation';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const { keyringFromEnv } = vault;
const NUMBER = '500011112222';
const OTHER = '600033334444';
const MIGRATION = join(__dirname, '../prisma/migrations/20270724020000_hr_bank_accounts/migration.sql');
/** What a database has before the migration, with only the columns it reads: a company, and an employee with a UPI ID. */
const BEFORE = `
  CREATE TABLE companies (id uuid PRIMARY KEY);
  CREATE TABLE employees (id uuid PRIMARY KEY, company_id uuid, bank_account_name text, bank_account_number text, bank_ifsc text, upi_id text);
  CREATE TABLE employee_secrets (id uuid, employee_id uuid, kind text, hint text, kek_id text, wrapped_key text, ciphertext text);
  INSERT INTO companies VALUES (gen_random_uuid());
  INSERT INTO employees (id, company_id, upi_id) SELECT gen_random_uuid(), id, 'asha@bank' FROM companies;`;

/** Runs a script of many statements on the connection of the transaction. */
const runScript = (tx: Prisma.TransactionClient, sql: string) => tx.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);

/** The migration leaves no access to any company, so that is opened again after it. */
async function migrate(tx: Prisma.TransactionClient): Promise<void> {
  await runScript(tx, readFileSync(MIGRATION, 'utf8'));
  await tx.$executeRawUnsafe(`SELECT set_config('app.allow_unscoped_access', 'true', true)`);
}

/** The bank accounts and UPI IDs of employees by date on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Bank accounts of employees (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let companyId: string;
  const companies: string[] = [];
  let seq = 0;
  const [oldKey, newKey] = [`ba-${tag}-1`, `ba-${tag}-2`];
  const vaultKeys = (...ids: string[]) => ids.map((id) => `${id}:${Buffer.alloc(32, id).toString('base64')}`).join();
  const savedKeys = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  jest.setTimeout(120_000);

  /** Somebody whose record says this, without any line: as an older server saves them. */
  async function hire(db: Prisma.TransactionClient, { account, ...record }: Partial<Prisma.EmployeeUncheckedCreateInput> & { account?: string } = {}): Promise<string> {
    const { id: employeeId } = await db.employee.create({ data: { companyId, name: 'Asha', employeeCode: `E${++seq}`, ...record } });
    if (account) await saveSecret(db, { companyId, employeeId }, 'BANK_ACCOUNT', account);
    return employeeId;
  }
  const numberOf = ({ employeeId, kekId, wrappedKey, ciphertext }: HrBankAccount) =>
    openEmployeeSecret({ companyId, employeeId, kind: 'BANK_ACCOUNT', kekId: kekId!, wrappedKey: wrappedKey!, ciphertext: ciphertext! });

  let queries = 0;
  /** Every read runs in a transaction, which first says whose rows it may see. */
  function countQueries() {
    const { connect } = PrismaPg.prototype;
    jest.spyOn(PrismaPg.prototype, 'connect').mockImplementation(async function connectCounted(this: PrismaPg) {
      const database = await connect.call(this);
      const start = database.startTransaction.bind(database);
      database.startTransaction = async (level) => {
        const tx = await start(level);
        const read = tx.queryRaw.bind(tx);
        tx.queryRaw = (sql) => { queries += 1; return read(sql); };
        return tx;
      };
      return database;
    });
  }

  beforeAll(async () => {
    countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
  });
  beforeEach(async () => {
    process.env.SECRET_VAULT_KEYS = vaultKeys(oldKey);
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
    companyId = (await prisma.company.create({ data: { companyCode: `BA${tag}${++seq}`, companyName: `Accounts ${tag}` } })).id;
    companies.push(companyId);
  });
  afterAll(async () => {
    for (const [name, value] of [['SECRET_VAULT_KEYS', savedKeys.keys], ['SECRET_VAULT_ACTIVE_KEY', savedKeys.active]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  /** Rolled back, because the migration goes over the employees of all companies. */
  async function rolledBack(work: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
    const done = new Error('done');
    await prisma.$transaction(async (tx) => {
      await work(tx);
      throw done;
    }, { timeout: 60_000 }).catch((error: unknown) => { if (error !== done) throw error; });
  }

  it('the migration makes a line of every account and every UPI ID there is, and nothing more when it runs again', async () => {
    await rolledBack(async (tx) => {
      const people = {
        account: await hire(tx, { bankAccountName: 'Asha', bankIfsc: 'HDFC0000123', account: NUMBER }),
        upi: await hire(tx, { upiId: 'bala@bank' }),
        both: await hire(tx, { bankAccountName: 'Priya', bankAccountNumber: '', bankIfsc: '', account: '500033334444', upiId: 'priya@bank' }),
        onlyIfsc: await hire(tx, { bankAccountName: '', bankIfsc: 'HDFC0000123' }),
        emptyTexts: await hire(tx, { bankAccountName: '', bankAccountNumber: '', bankIfsc: '', upiId: '' }),
        nothing: await hire(tx),
        // The number is sealed first; only then can a line have it.
        plainNumber: await hire(tx, { bankAccountName: 'Ravi', bankAccountNumber: '500055556666', bankIfsc: 'HDFC0000123', upiId: 'ravi@bank' }),
      };
      // Another sealed number is no account.
      for (const employeeId of [people.account, people.nothing]) await saveSecret(tx, { companyId, employeeId }, 'PAN', 'ABCDE1234F');
      const migrated = async () => {
        await migrate(tx);
        return tx.hrBankAccount.findMany({ where: { companyId }, orderBy: [{ way: 'asc' }, { id: 'asc' }] });
      };

      const lines = await migrated();
      const shown = ({ way, holder, ifsc, hint, upiId }: HrBankAccount) => [way, holder, ifsc, hint, upiId].map((text) => text ?? '-').join(' ');
      expect(Object.fromEntries(Object.entries(people).map(([name, id]) => [name, lines.filter(({ employeeId }) => employeeId === id).map(shown)]))).toEqual({
        account: ['BANK Asha HDFC0000123 2222 -'],
        upi: ['UPI - - - bala@bank'],
        both: ['BANK Priya - 4444 -', 'UPI - - - priya@bank'],
        onlyIfsc: ['BANK - HDFC0000123 - -'],
        emptyTexts: [],
        nothing: [],
        plainNumber: ['UPI - - - ravi@bank'],
      });
      for (const line of lines) expect(line).toMatchObject({ validFrom: null, applied: true, enteredById: null });
      expect(numberOf(lines.find(({ employeeId }) => employeeId === people.account)!)).toBe(NUMBER);

      expect(await migrated()).toEqual(lines);
    });
  });

  // Whoever changes an employee or a company locks the row first and writes it a moment later.
  it('the migration locks no row of an employee or a company, or it and somebody who is changing one could wait for each other', async () => {
    await rolledBack(async (tx) => {
      // In a schema of its own, because only there the table is new.
      const schema = `accounts_${randomUUID().replace(/-/g, '')}`;
      await tx.$executeRawUnsafe(`CREATE SCHEMA ${schema}`);
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${schema}`);
      await runScript(tx, BEFORE);
      await migrate(tx);
      // Postgres notes in xmax who locked a row.
      const [counts] = await tx.$queryRawUnsafe<object[]>(`SELECT (SELECT count(*)::int FROM hr_bank_accounts) AS lines,
        (SELECT count(*)::int FROM employees WHERE xmax <> 0) AS "lockedEmployees", (SELECT count(*)::int FROM companies WHERE xmax <> 0) AS "lockedCompanies"`);
      expect(counts).toEqual({ lines: 1, lockedEmployees: 0, lockedCompanies: 0 });
    });
  });

  it('the database refuses a line with what belongs to the other way, and a number without its whole seal', async () => {
    const line = { companyId, employeeId: await hire(prisma), applied: true, enteredAt: new Date() };
    const seal = { hint: '2222', kekId: 'k', wrappedKey: 'x', ciphertext: 'x' };
    // Without anything: none from this day.
    for (const right of [{ way: 'BANK', holder: 'Asha', ifsc: 'HDFC0000123', ...seal }, { way: 'BANK' }, { way: 'UPI', upiId: 'asha@bank' }, { way: 'UPI' }] as const) {
      await prisma.hrBankAccount.create({ data: { ...line, ...right } });
    }
    for (const wrong of [{ way: 'BANK', upiId: 'asha@bank' }, { way: 'UPI', holder: 'Asha' }, { way: 'UPI', ifsc: 'HDFC0000123' }, { way: 'UPI', ...seal }] as const) {
      await expect(prisma.hrBankAccount.create({ data: { ...line, ...wrong } })).rejects.toThrow(/hr_bank_accounts_way_check/);
    }
    for (const missing of Object.keys(seal)) {
      await expect(prisma.hrBankAccount.create({ data: { ...line, way: 'BANK', ...seal, [missing]: null } })).rejects.toThrow(/hr_bank_accounts_number_check/);
    }
  });

  it('after a change of the vault key the numbers in the lines open with the new one alone, and a line without a number counts for no key', async () => {
    const employeeId = await hire(prisma, { account: NUMBER });
    const { hint, kekId, wrappedKey, ciphertext } = await prisma.employeeSecret.findFirstOrThrow({ where: { employeeId } });
    const line = { companyId, employeeId, applied: true, enteredAt: new Date() };
    await prisma.hrBankAccount.createMany({ data: [{ ...line, way: 'BANK', hint, kekId, wrappedKey, ciphertext }, { ...line, way: 'UPI', upiId: 'asha@bank' }] });
    /** How many numbers the old key holds, the new one, and none. */
    const held = async () => {
      const byKey = await secretsByKey(prisma);
      return [oldKey, newKey, 'null'].map((key) => byKey[key] ?? 0);
    };
    process.env.SECRET_VAULT_KEYS = vaultKeys(oldKey, newKey);
    process.env.SECRET_VAULT_ACTIVE_KEY = newKey;

    // One in the record and one in the line.
    expect(await held()).toEqual([2, 0, 0]);
    expect(await rewrapStaleSecrets(prisma, keyringFromEnv(), companyId)).toEqual({ rewrapped: 2, changedMeanwhile: 0, failed: [] });
    expect(await held()).toEqual([0, 2, 0]);
    process.env.SECRET_VAULT_KEYS = vaultKeys(newKey);
    expect(numberOf(await prisma.hrBankAccount.findFirstOrThrow({ where: { employeeId, way: 'BANK' } }))).toBe(NUMBER);
  });

  describe('the lines and the record of a person', () => {
    /** With the newer parts of HR the form sends the version that it was opened with. */
    let hasPeopleParts = false;
    const office = new HrOffice({ isEnabled: async (_: string, feature: string) => feature === 'hr-people' && hasPeopleParts } as never);
    let employees: EmployeesService;
    let accounts: BankAccountsService;
    let upkeep: JobUpkeepService;
    let owner: RequestUser;

    beforeAll(async () => {
      const audit = new AuditService(prisma);
      employees = new EmployeesService(prisma, {} as never, audit, office, { isNeeded: async () => false } as never);
      accounts = new BankAccountsService(prisma, audit, office, { isNeeded: async () => false } as never);
      upkeep = new JobUpkeepService(prisma, office);
    });
    beforeEach(() => {
      hasPeopleParts = false;
      owner = { id: randomUUID(), companyId, role: RoleName.OWNER, permissions: ['employee:write', 'employee:private'] } as RequestUser;
      at('2026-12-25T12:00:00+05:30');
    });
    afterEach(() => { jest.useRealTimers(); });

    /** The clock stands still until a test sets it again. Only the clock: the database driver needs its timers. */
    const at = (instant: string) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    /** As over HTTP: inside the company, never above it. */
    const inCompany = <T>(work: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
    const add = async (dto: object = {}) => (await inCompany(() => employees.create(owner, { name: 'Asha', employeeCode: `E${++seq}`, ...dto }))).id;
    const edit = (id: string, dto: Record<string, string | number | null>) => inCompany(() => employees.update(owner, id, dto as UpdateEmployeeDto));
    const ACCOUNT = { bankAccountName: 'Asha', bankAccountNumber: NUMBER, bankIfsc: 'HDFC0000123' };
    const versionOf = async (id: string) => (await prisma.employee.findUniqueOrThrow({ where: { id } })).recordVersion;
    const enter = async (id: string, from: string, account: string | null, more: Partial<NewBankAccountDto> = {}) => {
      const holder = account && 'Asha';
      const dto = { way: 'BANK' as const, from, holder, account, ifsc: account && 'ICIC0000456', version: await versionOf(id), ...more };
      return inCompany(() => accounts.add(owner, id, dto));
    };
    const enterUpi = async (id: string, from: string, upi: string | null) => inCompany(async () => accounts.add(owner, id, { way: 'UPI', from, upi, version: await versionOf(id) }));
    const takeBack = async (id: string, from: string) => {
      const { lines, version } = await inCompany(() => accounts.of(owner, id));
      return inCompany(() => accounts.takeBack(owner, id, lines.find((line) => line.from === from)!.id, version));
    };
    /** What an older server saves: the record alone. */
    const older = async (employeeId: string, account: string | null, record: Prisma.EmployeeUncheckedUpdateInput = {}) => {
      await prisma.employee.update({ where: { id: employeeId }, data: record });
      await saveSecret(prisma, { companyId, employeeId }, 'BANK_ACCOUNT', account);
    };
    /** What the server does every hour and when it starts. */
    const hourly = () => TenantContext.runWithSystemAccess(async () => await upkeep.run());

    const words = (...texts: (string | null)[]) => texts.filter(Boolean).join(' ') || 'none';
    /** Oldest first: "BANK 2027-02-01: Asha 500011112222 HDFC0000123 (coming)" */
    const linesOf = async (employeeId: string) =>
      (await prisma.hrBankAccount.findMany({ where: { employeeId }, orderBy: [{ way: 'asc' }, { validFrom: { sort: 'asc', nulls: 'first' } }, { enteredAt: 'asc' }] }))
        .map((line) => `${line.way} ${line.validFrom ? formatDay(line.validFrom) : 'any day'}: ${words(line.holder, line.ciphertext && numberOf(line), line.ifsc, line.upiId)}${line.applied ? '' : ' (coming)'}`);
    /** What all other pages read. */
    const recordOf = async (id: string) => {
      const { bankAccountName, bankIfsc, upiId, secrets } = await prisma.employee.findUniqueOrThrow({ where: { id }, include: { secrets: { where: { kind: 'BANK_ACCOUNT' } } } });
      return words(bankAccountName, secrets.length ? openEmployeeSecret(secrets[0]) : null, bankIfsc, upiId);
    };
    const historyOf = async (employeeId: string) => (await prisma.hrHistory.findMany({ where: { employeeId }, orderBy: { createdAt: 'asc' }, include: { alerts: true } }))
      .map(({ action, changes, alerts }) => [`${action}: ${(changes as { field: string; from: string | null; to: string | null }[]).filter(({ field }) => /^(bank|upi|from)/.test(field)).map(({ field, from, to }) => `${field} ${from ?? '-'} > ${to ?? '-'}`).join(', ')}`, ...alerts.map(({ kind }) => kind)].join(' | '));
    const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
      const { code, message, details } = error.getResponse() as { code?: string; message: string; details?: { field?: string } };
      return [error.getStatus(), code, details?.field, message].filter(Boolean).join(' ');
    });

    it('an account that is typed into the record becomes a line from today, and the history is that of the record', async () => {
      const id = await add({ ...ACCOUNT, upiId: 'asha@bank' });
      expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, 'UPI 2026-12-25: asha@bank']);
      expect((await prisma.hrBankAccount.findMany({ where: { employeeId: id } })).map(({ enteredById }) => enteredById)).toEqual([owner.id, owner.id]);
      at('2027-01-10T12:00:00+05:30');
      await edit(id, { bankAccountNumber: OTHER });
      await edit(id, { upiId: null });
      const lines = [`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, `BANK 2027-01-10: Asha ${OTHER} HDFC0000123`, 'UPI 2026-12-25: asha@bank', 'UPI 2027-01-10: none'];
      expect(await linesOf(id)).toEqual(lines);
      // Neither another field nor the same account once more is another account.
      await edit(id, { phone: '9000000161' });
      await edit(id, { bankAccountName: 'Asha', bankAccountNumber: OTHER, bankIfsc: 'hdfc0000123', upiId: null });
      await hourly();
      expect(await linesOf(id)).toEqual(lines);
      expect(await recordOf(id)).toBe(`Asha ${OTHER} HDFC0000123`);
      expect((await historyOf(id)).sort()).toEqual([
        'EMPLOYEE_ADDED: bankAccountName - > Asha, bankIfsc - > HDFC0000123, upiId - > asha@bank, bankAccountNumber - > •••• 2222 | BANK | STAFF',
        'EMPLOYEE_CHANGED: ',
        'EMPLOYEE_CHANGED: bankAccountNumber •••• 2222 > •••• 4444 | BANK',
        'EMPLOYEE_CHANGED: bankAccountNumber •••• 4444 > •••• 4444 | BANK',
        'EMPLOYEE_CHANGED: upiId asha@bank > - | BANK',
      ]);
      expect(await linesOf(await add({ bankAccountName: '', bankAccountNumber: null, upiId: '' }))).toEqual([]);
    });

    it('without a vault key everything but an account number is saved, also for somebody who has one', async () => {
      const id = await add(ACCOUNT);
      await enter(id, '2026-12-26', OTHER);
      const keys = process.env.SECRET_VAULT_KEYS;
      delete process.env.SECRET_VAULT_KEYS;
      const fresh = await add({ upiId: 'bala@bank' });
      await edit(id, { upiId: 'asha@bank', bankIfsc: 'HDFC0000999' });
      expect(await refusal(edit(id, { bankAccountNumber: OTHER }))).toMatch(/^503 .*encryption is not set up/);
      expect(await refusal(enter(id, '2026-12-25', OTHER))).toMatch(/^503 .*encryption is not set up/);
      at('2026-12-26T00:40:00+05:30');
      await hourly();
      process.env.SECRET_VAULT_KEYS = keys;
      expect(await linesOf(fresh)).toEqual(['UPI 2026-12-25: bala@bank']);
      expect(await linesOf(id)).toEqual([
        `BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, `BANK 2026-12-25: Asha ${NUMBER} HDFC0000999`, `BANK 2026-12-26: Asha ${OTHER} ICIC0000456`, 'UPI 2026-12-25: asha@bank',
      ]);
      expect(await recordOf(id)).toBe(`Asha ${OTHER} ICIC0000456 asha@bank`);
    });

    it('what an older server writes into the record becomes a line, once', async () => {
      const id = await add(ACCOUNT);
      const cleared = await add(ACCOUNT);
      at('2027-01-10T12:00:00+05:30');
      await older(id, OTHER, { upiId: 'asha@bank' });
      await older(cleared, null, { bankAccountName: null, bankIfsc: '' });
      for (let run = 0; run < 2; run += 1) {
        expect(await hourly()).toMatchObject({ failed: 0 });
        expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, `BANK 2027-01-10: Asha ${OTHER} HDFC0000123`, 'UPI 2027-01-10: asha@bank']);
        expect(await linesOf(cleared)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, 'BANK 2027-01-10: none']);
      }
      const [, taken] = await prisma.hrBankAccount.findMany({ where: { employeeId: id, way: 'BANK' }, orderBy: { enteredAt: 'asc' } });
      expect(taken).toMatchObject({ applied: true, enteredById: null });
      expect(await recordOf(id)).toBe(`Asha ${OTHER} HDFC0000123 asha@bank`);
    });

    it('a number that still stands in the plain column becomes a line once it is sealed', async () => {
      const id = await hire(prisma, { bankAccountName: 'Asha', bankAccountNumber: NUMBER });
      await edit(id, { upiId: 'asha@bank' });
      await hourly();
      expect(await linesOf(id)).toEqual(['UPI 2026-12-25: asha@bank']);
      await new EmployeeSecretsBackfillService(prisma, office).moveAll();
      await hourly();
      expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER}`, 'UPI 2026-12-25: asha@bank']);
    });

    it('while a number still stands in the plain column no other account is entered: that one would be lost', async () => {
      const id = await hire(prisma, { bankAccountName: 'Asha', bankAccountNumber: NUMBER });
      for (const account of [null, OTHER]) expect(await refusal(enter(id, '2026-12-25', account))).toBe('503 Bank and ID numbers cannot be saved or shown: encryption is not set up on the server.');
      expect((await prisma.employee.findUniqueOrThrow({ where: { id } })).bankAccountNumber).toBe(NUMBER);
      await new EmployeeSecretsBackfillService(prisma, office).moveAll();
      await enter(id, '2026-12-25', OTHER);
      expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER}`, `BANK 2026-12-25: Asha ${OTHER} ICIC0000456`]);
    });

    it('a coming account goes into the record on its first day, however often the server starts then', async () => {
      const id = await add(ACCOUNT);
      await enter(id, '2027-02-01', OTHER);
      await edit(id, { phone: '9000000161' });
      at('2027-01-31T23:59:00+05:30');
      await hourly();
      expect(await recordOf(id)).toBe(`Asha ${NUMBER} HDFC0000123`);
      at('2027-02-01T00:01:00+05:30');
      for (let start = 0; start < 2; start += 1) {
        await hourly();
        expect(await recordOf(id)).toBe(`Asha ${OTHER} ICIC0000456`);
        expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, `BANK 2027-02-01: Asha ${OTHER} ICIC0000456`]);
      }
      expect(await historyOf(id)).toHaveLength(3);
    });

    describe('a page that was opened before the first day of a new account', () => {
      let meena: { id: string; roleId: string };
      beforeAll(async () => {
        const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
        meena = await prisma.user.create({ data: { name: 'Meena Iyer', email: `ba-${tag.toLowerCase()}@e2e.local`, passwordHash: 'x', roleId } });
      });
      beforeEach(async () => {
        await prisma.companyMembership.create({ data: { userId: meena.id, companyId, roleId: meena.roleId } });
        owner.id = meena.id;
        hasPeopleParts = true;
      });

      /** Account A today, B from 1 January, and the version of a page that is opened on 31 December. */
      async function opened() {
        at('2026-12-25T12:00:00+05:30');
        const id = await add(ACCOUNT);
        await enter(id, '2027-01-01', OTHER);
        at('2026-12-31T18:00:00+05:30');
        const version = await versionOf(id);
        at('2027-01-01T00:10:00+05:30');
        return { id, version };
      }
      const started = [`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, `BANK 2027-01-01: Asha ${OTHER} ICIC0000456`];
      const CHANGED = '409 CHANGED_MEANWHILE Meena Iyer changed this after you opened the page. Reload it.';

      for (const [how, hasRun] of [['the job has brought it', true], ['the save itself brings it', false]] as const) it(`changes nothing of the new account when ${how} into the record`, async () => {
        const { id, version } = await opened();
        if (hasRun) await hourly();
        await expect(edit(id, { bankIfsc: 'HDFC0000999', version })).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE', details: { by: 'Meena Iyer', at: '2026-12-31T18:30:00.000Z' } } });
        // Also where nobody else has brought it in: the page that is loaded again has to show it.
        expect(await recordOf(id)).toBe(`Asha ${OTHER} ICIC0000456`);
        expect(await linesOf(id)).toEqual(started);
        await edit(id, { bankIfsc: 'ICIC0000999', version: await versionOf(id) });
        expect(await linesOf(id)).toEqual([...started, `BANK 2027-01-01: Asha ${OTHER} ICIC0000999`]);
      });

      it('saves another field as long as the record has not changed, and is refused after that', async () => {
        const [before, after] = [await opened(), await opened()];
        await edit(before.id, { phone: '9000000161', version: before.version });
        expect(await recordOf(before.id)).toBe(`Asha ${NUMBER} HDFC0000123`);
        await hourly();
        expect(await refusal(edit(after.id, { phone: '9000000161', version: after.version }))).toBe(CHANGED);
        expect(await recordOf(before.id)).toBe(`Asha ${OTHER} ICIC0000456`);
      });

      it('enters and takes back nothing on the card of the accounts', async () => {
        for (const hasRun of [true, false]) {
          const { id, version } = await opened();
          const { lines: [line] } = await inCompany(() => accounts.of(owner, id));
          if (hasRun) await hourly();
          expect(await refusal(enter(id, '2027-01-01', '700055556666', { version }))).toBe(CHANGED);
          expect(await refusal(inCompany(() => accounts.takeBack(owner, id, line.id, version)))).toBe(CHANGED);
          expect(await recordOf(id)).toBe(`Asha ${OTHER} ICIC0000456`);
          await enter(id, '2027-01-01', '700055556666');
          expect(await linesOf(id)).toEqual([...started, 'BANK 2027-01-01: Asha 700055556666 ICIC0000456']);
        }
      });

      it('is another one than a card that is opened after midnight, which saves at the first try before the job has run', async () => {
        const { id } = await opened();
        await hourly();
        await enterUpi(id, '2027-01-02', 'asha@bank');
        await enter(id, '2027-01-02', '700055556666');
        at('2027-01-02T00:20:00+05:30');
        const card = await inCompany(() => accounts.of(owner, id));
        expect(card.lines.slice(0, 2).map(({ way, state }) => `${way} ${state}`).sort()).toEqual(['BANK CURRENT', 'UPI CURRENT']);
        expect(await recordOf(id)).toBe(`Asha ${OTHER} ICIC0000456`);
        const saved = await enter(id, '2027-01-05', NUMBER, { version: card.version });
        expect([saved.version, await versionOf(id)]).toEqual([card.version + 1, card.version + 1]);
        expect(await recordOf(id)).toBe('Asha 700055556666 ICIC0000456 asha@bank');
      });

      it('names whoever changed the person after that day began', async () => {
        const { id, version } = await opened();
        await hourly();
        at('2027-01-01T09:00:00+05:30');
        owner.id = randomUUID();
        await edit(id, { phone: '9000000161' });
        await expect(edit(id, { phone: '9000000162', version })).rejects.toMatchObject({ response: { details: { by: 'A former user', at: '2027-01-01T03:30:00.000Z' } } });
      });

      it('is saved as before where no account was entered ahead', async () => {
        const id = await add(ACCOUNT);
        at('2026-12-31T18:00:00+05:30');
        await older(id, OTHER, { upiId: 'asha@bank' });
        const version = await versionOf(id);
        at('2027-01-01T00:10:00+05:30');
        await hourly();
        await edit(id, { bankIfsc: 'HDFC0000999', version });
        expect([await versionOf(id), await recordOf(id)]).toEqual([version + 1, `Asha ${OTHER} HDFC0000999 asha@bank`]);
      });
    });

    describe('after the clocks of the company were set back over a day', () => {
      const zone = (timeZone: string) => prisma.tenantRegionalSettings.upsert({ where: { companyId }, create: { companyId, timeZone }, update: { timeZone } });

      it('an account that the record has cannot be taken back', async () => {
        const id = await add(ACCOUNT);
        at('2026-12-26T02:00:00+05:30');
        await enter(id, '2026-12-26', OTHER);
        await zone('America/New_York');
        await hourly();
        expect(await refusal(takeBack(id, '2026-12-26'))).toBe('409 ACCOUNT_HAS_STARTED This account has started. Enter another one from today instead.');
        expect(await hourly()).toMatchObject({ failed: 0 });
        expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, `BANK 2026-12-26: Asha ${OTHER} ICIC0000456`]);
        expect(await recordOf(id)).toBe(`Asha ${OTHER} ICIC0000456`);
      });

      it('a refusal names no start that lies ahead again', async () => {
        const id = await add(ACCOUNT);
        await enter(id, '2026-12-26', OTHER);
        const version = await versionOf(id);
        at('2026-12-26T02:00:00+05:30');
        await hourly();
        await zone('America/New_York');
        hasPeopleParts = true;
        await expect(edit(id, { phone: '9000000161', version })).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE', details: { at: '2026-12-25T06:30:00.000Z' } } });
      });

      it('an account that gives way to another one until its day comes back on that day', async () => {
        const id = await add(ACCOUNT);
        at('2026-12-27T02:00:00+05:30');
        await enter(id, '2026-12-27', OTHER);
        await zone('America/New_York');
        await enter(id, '2026-12-26', null);
        expect(await recordOf(id)).toBe('none');
        const lines = [`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, 'BANK 2026-12-26: none', `BANK 2026-12-27: Asha ${OTHER} ICIC0000456`];
        expect(await linesOf(id)).toEqual([...lines.slice(0, 2), `${lines[2]} (coming)`]);
        at('2026-12-27T00:40:00-05:00');
        await hourly();
        expect(await linesOf(id)).toEqual(lines);
        expect(await recordOf(id)).toBe(`Asha ${OTHER} ICIC0000456`);
      });
    });

    it('its first day begins by the clocks of the company', async () => {
      await prisma.tenantRegionalSettings.create({ data: { companyId, timeZone: 'Pacific/Auckland' } });
      const id = await add(ACCOUNT);
      await enter(id, '2027-02-01', OTHER);
      for (const [instant, number] of [['2027-01-31T10:59:00Z', NUMBER], ['2027-01-31T11:01:00Z', OTHER]]) {
        at(instant);
        await hourly();
        expect(await recordOf(id)).toContain(number);
      }
    });

    it('a server that was away over the first days takes the newest, and none of the others later', async () => {
      const id = await add(ACCOUNT);
      await enter(id, '2027-02-01', OTHER);
      await enter(id, '2027-02-03', '700055556666');
      await enter(id, '2027-02-20', null);
      at('2027-02-10T12:00:00+05:30');
      for (let run = 0; run < 2; run += 1) {
        await hourly();
        expect(await recordOf(id)).toBe('Asha 700055556666 ICIC0000456');
        expect((await linesOf(id)).slice(1)).toEqual([`BANK 2027-02-01: Asha ${OTHER} ICIC0000456`, 'BANK 2027-02-03: Asha 700055556666 ICIC0000456', 'BANK 2027-02-20: none (coming)']);
      }
      at('2027-02-20T12:00:00+05:30');
      await hourly();
      expect(await recordOf(id)).toBe('none');
    });

    it('an edit after midnight and before the job changes the new account, not the one before it', async () => {
      const id = await add(ACCOUNT);
      await enter(id, '2027-02-01', OTHER);
      at('2027-02-01T00:10:00+05:30');
      await edit(id, { bankAccountName: 'Asha Raman' });
      expect(await recordOf(id)).toBe(`Asha Raman ${OTHER} ICIC0000456`);
      expect((await linesOf(id)).slice(1)).toEqual([`BANK 2027-02-01: Asha ${OTHER} ICIC0000456`, `BANK 2027-02-01: Asha Raman ${OTHER} ICIC0000456`]);
      expect((await historyOf(id)).at(-1)).toBe('EMPLOYEE_CHANGED: bankAccountName Asha > Asha Raman | BANK');
    });

    it('a run that began before midnight adds nothing for the day before', async () => {
      const id = await add(ACCOUNT);
      at('2027-01-31T23:59:59+05:30');
      const began = new Date();
      at('2027-02-01T00:00:05+05:30');
      await edit(id, { bankAccountNumber: OTHER });
      expect(await inCompany(() => bringCompanyAccounts(prisma, companyId, began))).toBe(0);
      expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, `BANK 2027-02-01: Asha ${OTHER} HDFC0000123`]);
    });

    it('of several accounts from one day the one entered last counts, also while the clock stands still', async () => {
      const id = await add();
      // Written by an older server, and nobody has looked since.
      await older(id, '700055556666', { bankAccountName: 'Asha' });
      for (const number of [NUMBER, OTHER]) await enter(id, '2026-12-25', number);
      expect(await linesOf(id)).toEqual(['BANK 2026-12-25: Asha 700055556666', `BANK 2026-12-25: Asha ${NUMBER} ICIC0000456`, `BANK 2026-12-25: Asha ${OTHER} ICIC0000456`]);
      expect(await recordOf(id)).toBe(`Asha ${OTHER} ICIC0000456`);
      // Set back by an hour.
      at('2026-12-25T11:00:00+05:30');
      await edit(id, { bankAccountNumber: NUMBER });
      await hourly();
      expect((await linesOf(id)).at(-1)).toBe(`BANK 2026-12-25: Asha ${NUMBER} ICIC0000456`);
      expect(await recordOf(id)).toBe(`Asha ${NUMBER} ICIC0000456`);
      expect((await inCompany(() => accounts.of(owner, id))).lines.map(({ state, account }) => `${state} ${account}`)).toEqual(['CURRENT •••• 2222', 'PAST •••• 4444', 'PAST •••• 2222', 'PAST •••• 6666']);
    });

    it('what is taken back never comes, nor what it had replaced', async () => {
      const id = await add(ACCOUNT);
      await enter(id, '2027-02-01', '700055556666');
      const { lines } = await enter(id, '2027-02-01', OTHER);
      expect(lines.map(({ state, from, account }) => `${state} ${from} ${account}`)).toEqual(['COMING 2027-02-01 •••• 4444', 'CURRENT 2026-12-25 •••• 2222']);
      await enterUpi(id, '2027-02-01', 'asha@bank');
      const line = lines[0].id;
      await inCompany(async () => accounts.takeBack(owner, id, line, await versionOf(id)));
      expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, 'UPI 2027-02-01: asha@bank (coming)']);
      at('2027-02-01T12:00:00+05:30');
      await hourly();
      expect(await recordOf(id)).toBe(`Asha ${NUMBER} HDFC0000123 asha@bank`);
      expect(await refusal(takeBack(id, '2027-02-01'))).toBe('409 ACCOUNT_HAS_STARTED This account has started. Enter another one from today instead.');
      expect(await refusal(inCompany(async () => accounts.takeBack(owner, id, line, await versionOf(id))))).toBe('404 ACCOUNT_NOT_FOUND This account was not found. It may have been taken back already.');
    });

    it('an account that has started stays started before the job has seen it', async () => {
      const id = await add(ACCOUNT);
      await enter(id, '2027-02-01', OTHER);
      at('2027-02-01T00:10:00+05:30');
      expect((await inCompany(() => accounts.of(owner, id))).lines.map(({ state, account }) => `${state} ${account}`)).toEqual(['CURRENT •••• 4444', 'PAST •••• 2222']);
      expect(await refusal(takeBack(id, '2027-02-01'))).toMatch(/^409 ACCOUNT_HAS_STARTED/);
    });

    it('none from a day on is a line too, and can be taken back', async () => {
      const id = await add(ACCOUNT);
      at('2026-12-26T12:00:00+05:30');
      await enter(id, '2027-02-01', null);
      at('2026-12-27T12:00:00+05:30');
      await takeBack(id, '2027-02-01');
      at('2026-12-28T12:00:00+05:30');
      await enter(id, '2026-12-28', null);
      await hourly();
      expect(await recordOf(id)).toBe('none');
      expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, 'BANK 2026-12-28: none']);
      expect((await historyOf(id)).slice(1)).toEqual([
        'BANK_ACCOUNT_SET: bankAccountName Asha > -, bankAccountNumber •••• 2222 > -, bankIfsc HDFC0000123 > -, from - > 2027-02-01 | BANK',
        'BANK_ACCOUNT_TAKEN_BACK: bankAccountName - > Asha, bankAccountNumber - > •••• 2222, bankIfsc - > HDFC0000123, from 2027-02-01 > - | BANK',
        'BANK_ACCOUNT_SET: bankAccountName Asha > -, bankAccountNumber •••• 2222 > -, bankIfsc HDFC0000123 > -, from - > 2026-12-28 | BANK',
      ]);
    });

    it('what holds on that day already is not entered again, and a number with the same end is another one', async () => {
      const id = await add(ACCOUNT);
      const before = await versionOf(id);
      await enter(id, '2027-02-01', NUMBER, { ifsc: 'HDFC0000123' });
      await enterUpi(id, '2027-02-01', null);
      expect([await versionOf(id), (await linesOf(id)).length, (await historyOf(id)).length]).toEqual([before, 1, 1]);
      at('2026-12-26T12:00:00+05:30');
      await enter(id, '2027-02-01', '999911112222', { ifsc: 'HDFC0000123' });
      expect(await versionOf(id)).toBe(before + 1);
      expect((await historyOf(id)).at(-1)).toBe('BANK_ACCOUNT_SET: bankAccountNumber •••• 2222 > •••• 2222, from - > 2027-02-01 | BANK');
    });

    it('refuses a day that is over or more than a year ahead, half an account, and a page that is no longer up to date', async () => {
      const id = await add(ACCOUNT);
      for (const from of ['2026-12-24', '2027-12-26']) expect(await refusal(enter(id, from, OTHER))).toBe('400 from Choose a day from 25 December 2026 to 25 December 2027.');
      expect(await refusal(enter(id, '2026-12-25', null, { holder: 'Asha' }))).toBe('400 account Account number: type the full number, 4 to 30 letters and digits. A hidden number cannot be saved.');
      expect(await refusal(enter(id, '2026-12-25', OTHER, { ifsc: null }))).toBe('400 ifsc An IFSC code has 11 characters, such as HDFC0000123.');
      expect(await refusal(enter(id, '2026-12-25', OTHER, { upi: null }))).toBe('400 upi This field is not known here.');
      expect(await refusal(enter(id, '2026-12-25', OTHER, { version: 0 }))).toMatch(/^409 CHANGED_MEANWHILE/);
      expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`]);
    });

    it('somebody who reads for another system, or may not change staff, sees that nothing can be changed', async () => {
      const id = await add(ACCOUNT);
      const canChange = async (more: Partial<RequestUser>) => (await inCompany(() => accounts.of({ ...owner, ...more }, id))).canChange;
      expect(await canChange({})).toBe(true);
      for (const more of [{ apiKeyId: 'key' }, { supportSessionId: 'support' }, { permissions: ['employee:private'] }]) expect(await canChange(more)).toBe(false);
    });

    it('after a change of the vault key no line is added, and after one run nothing has to be opened', async () => {
      const id = await add(ACCOUNT);
      await enter(id, '2027-02-01', OTHER);
      process.env.SECRET_VAULT_KEYS = vaultKeys(oldKey, newKey);
      process.env.SECRET_VAULT_ACTIVE_KEY = newKey;
      expect((await rewrapStaleSecrets(prisma, keyringFromEnv(), companyId)).failed).toEqual([]);
      process.env.SECRET_VAULT_KEYS = vaultKeys(newKey);
      const open = jest.spyOn(vault, 'openSecret');
      const opened = async () => {
        open.mockClear();
        await hourly();
        return open.mock.calls.filter(([, of]) => of === companyId).length;
      };
      // Once to find the person, and once more under the lock.
      expect([await opened(), await opened()]).toEqual([4, 0]);
      open.mockRestore();
      expect(await linesOf(id)).toEqual([`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, `BANK 2027-02-01: Asha ${OTHER} ICIC0000456 (coming)`]);
      at('2027-02-01T12:00:00+05:30');
      await hourly();
      expect(await recordOf(id)).toBe(`Asha ${OTHER} ICIC0000456`);
    });

    it('a number whose key is gone changes nothing in the record, and one line follows once somebody types it again', async () => {
      const id = await add(ACCOUNT);
      const count = () => prisma.hrBankAccount.count({ where: { employeeId: id } });
      await older(id, OTHER);
      process.env.SECRET_VAULT_KEYS = vaultKeys(newKey);
      await hourly();
      await hourly();
      expect(await count()).toBe(1);
      await edit(id, { bankAccountNumber: NUMBER });
      await hourly();
      expect(await count()).toBe(2);
      expect(await recordOf(id)).toBe(`Asha ${NUMBER} HDFC0000123`);
    });

    it('two runs at once, beside somebody who edits or enters an account, write each account once', async () => {
      for (let round = 0; round < 6; round += 1) {
        const [untouched, edited, entered] = [await add(ACCOUNT), await add(ACCOUNT), await add(ACCOUNT)];
        for (const id of [untouched, edited, entered]) await older(id, OTHER);
        await Promise.all([hourly(), hourly(), edit(edited, { bankAccountName: 'Asha Raman' }), enter(entered, '2026-12-25', '700055556666')]);
        const both = [`BANK 2026-12-25: Asha ${NUMBER} HDFC0000123`, `BANK 2026-12-25: Asha ${OTHER} HDFC0000123`];
        expect(await linesOf(untouched)).toEqual(both);
        expect(await linesOf(edited)).toEqual([...both, `BANK 2026-12-25: Asha Raman ${OTHER} HDFC0000123`]);
        expect(await linesOf(entered)).toEqual([...both, 'BANK 2026-12-25: Asha 700055556666 ICIC0000456']);
      }
    });

    it('of two people who enter an account at once, one is told that the other was first', async () => {
      const id = await add(ACCOUNT);
      const version = await versionOf(id);
      const answers = await Promise.all([OTHER, '700055556666'].map((number) => refusal(enter(id, '2027-02-01', number, { version }))));
      expect(answers.map((answer) => answer.slice(0, 21)).sort()).toEqual(['409 CHANGED_MEANWHILE', 'done']);
      expect(await linesOf(id)).toHaveLength(2);
    });

    it('one person that fails keeps nobody else waiting, and is tried again', async () => {
      const people = [await add(ACCOUNT), await add(ACCOUNT)];
      for (const id of people) await older(id, OTHER);
      let calls = 0;
      const isFirst = (key: PropertyKey) => key === '$transaction' && TenantContext.get()?.companyId === companyId && (calls += 1) === 1;
      const broken = new Proxy(prisma, { get: (of, key) => (isFirst(key) ? async () => { throw new Error('Broken'); } : Reflect.get(of, key)) });
      // Counted apart: the answer is about the jobs.
      expect(await TenantContext.runWithSystemAccess(async () => await new JobUpkeepService(broken, office).run())).toMatchObject({ failed: 0 });
      expect((await Promise.all(people.map(linesOf))).map(({ length }) => length).sort()).toEqual([1, 2]);
      await hourly();
      expect((await Promise.all(people.map(linesOf))).map(({ length }) => length)).toEqual([2, 2]);
    });

    it('with nothing to do 200 people take as many queries as 3', async () => {
      const counted = async () => {
        queries = 0;
        expect(await inCompany(() => bringCompanyAccounts(prisma, companyId, new Date()))).toBe(0);
        return queries;
      };
      for (let n = 0; n < 3; n += 1) await add({ ...ACCOUNT, upiId: 'asha@bank' });
      // What the server remembers for a while is asked for once before.
      await counted();
      const few = await counted();
      const [seal] = await prisma.employeeSecret.findMany({ where: { companyId }, select: { hint: true, kekId: true, wrappedKey: true, ciphertext: true } });
      const people = Array.from({ length: 197 }, () => ({ id: randomUUID(), companyId, name: 'Asha', employeeCode: `E${++seq}`, bankAccountName: 'Asha' }));
      await prisma.employee.createMany({ data: people });
      await prisma.employeeSecret.createMany({ data: people.map(({ id }) => ({ companyId, employeeId: id, kind: 'BANK_ACCOUNT' as const, ...seal })) });
      await prisma.hrBankAccount.createMany({ data: people.map(({ id }) => ({ companyId, employeeId: id, way: 'BANK' as const, holder: 'Asha', ...seal, applied: true, enteredAt: new Date() })) });
      expect(few).toBeGreaterThan(0);
      expect(await counted()).toBe(few);
    });
  });
});
