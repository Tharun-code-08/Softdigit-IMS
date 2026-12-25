import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HrBankAccount, Prisma } from '@prisma/client';
import { openEmployeeSecret, saveSecret } from '../src/modules/employees/employee-secrets';
import { keyringFromEnv } from '../src/modules/secret-vault/vault-crypto';
import { rewrapStaleSecrets, secretsByKey } from '../src/modules/secret-vault/vault-rotation';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const NUMBER = '500011112222';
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

  beforeAll(async () => {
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
});
