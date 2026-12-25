import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { EmployeeSecretsBackfillService } from '../src/modules/employees/employee-secrets-backfill.service';
import { rewrapStaleSecrets, secretsByKey } from '../src/modules/secret-vault/vault-rotation';
import { keyringFromEnv } from '../src/modules/secret-vault/vault-crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;

const MIGRATION = join(__dirname, '../prisma/migrations/20270704000000_hr_privacy/migration.sql');
const key = (byte: number) => Buffer.alloc(32, byte).toString('base64');

/** Who sees and changes pay, bank and ID numbers of staff, and what is kept about it, on a real database. */
describe('HR privacy (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  const env = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `hr1:${key(1)}`;
    process.env.SECRET_VAULT_ACTIVE_KEY = 'hr1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
  });

  afterAll(async () => {
    for (const [name, value] of [['SECRET_VAULT_KEYS', env.keys], ['SECRET_VAULT_ACTIVE_KEY', env.active]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (app) await app.close();
  });

  async function call(method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json) {
    const request = authed(app, ctx.token)[method](`/api/v1${path}`);
    const res = await (body ? request.send(body) : request);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }

  /** Runs `work` with the same login in another role: rights are worked out again on every request. */
  async function as(name: 'ADMIN' | 'ACCOUNTANT' | 'INVENTORY_MANAGER', work: () => Promise<void>) {
    const roleId = async (role: string) => (await prisma.role.findFirstOrThrow({ where: { name: role as never } })).id;
    const setRole = async (id: string) => {
      await prisma.user.update({ where: { id: ctx.user.id }, data: { roleId: id } });
      await prisma.companyMembership.updateMany({ where: { userId: ctx.user.id, companyId: ctx.companyId }, data: { roleId: id } });
    };
    await setRole(await roleId(name));
    try {
      await work();
    } finally {
      await setRole(await roleId('OWNER'));
    }
  }

  let sequence = 0;
  const hire = (over: Json = {}) => call('post', '/employees', 201, { name: `Private ${(sequence += 1)}`, employeeCode: `P-${sequence}`, ...over });
  const historyOf = (employeeId: string) => prisma.hrHistory.findMany({ where: { employeeId }, orderBy: { createdAt: 'asc' } });

  it('stores bank and ID numbers sealed, shows the end, and shows all of it only on request', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await hire({ bankAccountNumber: '1234 5678 9012', idProofType: 'PAN', idProofNumber: 'ABCDE1234F' });
    expect(person).toMatchObject({ bankAccountNumber: '•••• 9012', idProofNumber: '•••• 234F' });
    expect(person).not.toHaveProperty('secrets');
    const stored = JSON.stringify([
      await prisma.employee.findUniqueOrThrow({ where: { id: person.id } }),
      await prisma.employeeSecret.findMany({ where: { employeeId: person.id } }),
    ]);
    expect(stored).not.toMatch(/123456789012|ABCDE1234F/);

    // An old page sends back what it was shown.
    await call('patch', `/employees/${person.id}`, 400, { bankAccountNumber: '•••• 9012' });
    await call('patch', `/employees/${person.id}`, 200, { designation: 'Lead' });
    expect(await call('post', `/employees/${person.id}/reveal`, 201, { field: 'bankAccountNumber' })).toEqual({ value: '123456789012' });
    await call('post', `/employees/${person.id}/reveal`, 400, { field: 'name' });

    await call('patch', `/employees/${person.id}`, 200, { bankAccountNumber: '99887766', idProofNumber: null });
    expect(await call('get', `/employees/${person.id}`, 200)).toMatchObject({ bankAccountNumber: '•••• 7766', idProofNumber: null });
    await call('post', `/employees/${person.id}/reveal`, 404, { field: 'idProofNumber' });

    const kept = await historyOf(person.id);
    expect(kept.map((entry) => entry.action)).toEqual(['EMPLOYEE_ADDED', 'EMPLOYEE_CHANGED', 'NUMBER_SHOWN', 'EMPLOYEE_CHANGED']);
    expect(kept[3].changes).toEqual([
      { field: 'bankAccountNumber', from: '•••• 9012', to: '•••• 7766' },
      { field: 'idProofNumber', from: '•••• 234F', to: null },
    ]);
    const log = await prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityId: person.id } });
    expect(log.map((entry) => entry.action)).toContain('SECRET_ACCESSED');
    expect(JSON.stringify([kept, log.map((entry) => [entry.oldValues, entry.newValues])])).not.toMatch(/123456789012|99887766|ABCDE1234F/);
  });

  it('an Admin sees and changes neither pay nor bank details', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await hire({ basicSalary: 41_500, bankAccountNumber: '5555666677', upiId: 'asha@bank' });
    for (const role of ['ADMIN', 'INVENTORY_MANAGER'] as const) {
      await as(role, async () => {
        const seen = await call('get', `/employees/${person.id}`, 200);
        for (const field of ['basicSalary', 'payType', 'bankAccountNumber', 'bankIfsc', 'upiId', 'idProofNumber']) expect(seen).not.toHaveProperty(field);
        await call('get', '/payroll/runs', 403);
        await call('get', `/payroll/employees/${person.id}/structure`, 403);
        await call('post', `/employees/${person.id}/reveal`, 403, { field: 'bankAccountNumber' });
      });
    }
    await as('ADMIN', async () => {
      expect(await call('patch', `/employees/${person.id}`, 200, { designation: 'Lead' })).not.toHaveProperty('basicSalary');
      await call('patch', `/employees/${person.id}`, 403, { basicSalary: 1 });
      await call('patch', `/employees/${person.id}`, 403, { bankAccountNumber: '111122223333' });
      await call('patch', `/employees/${person.id}`, 403, { upiId: null });
      // The empty pay and bank fields of the form do not stop an Admin from adding somebody.
      await hire({ payType: 'MONTHLY', basicSalary: null, bankAccountNumber: null, upiId: null });
    });
    expect(await call('get', `/employees/${person.id}`, 200)).toMatchObject({ basicSalary: '41500', upiId: 'asha@bank', bankAccountNumber: '•••• 6677' });
  });

  it('an Accountant sees pay, changes nothing, and sees no bank details', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await hire({ basicSalary: 30_000, bankAccountNumber: '5555666677' });
    await as('ACCOUNTANT', async () => {
      const seen = await call('get', `/employees/${person.id}`, 200);
      expect(seen).toMatchObject({ basicSalary: '30000' });
      expect(seen).not.toHaveProperty('bankAccountNumber');
      await call('get', '/payroll/runs', 200);
      await call('post', '/payroll/runs', 403, { periodYear: 2026, periodMonth: 1 });
      await call('post', `/payroll/runs/${person.id}/approve`, 403, { expectedNetTotal: '1' });
      await call('post', `/payroll/runs/${person.id}/pay`, 403, { expectedNetTotal: '1', paymentReference: 'x', paymentDate: '2026-01-01' });
    });
  });

  it('keeps pay changes with their amounts, and nobody can change what is kept', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await hire();
    const part = await call('post', '/payroll/components', 201, { code: `HP${Date.now() % 1e6}`, name: 'Basic pay' });
    const line = await call('post', `/payroll/employees/${person.id}/structure`, 201, { componentId: part.id, amount: 18_000, effectiveFrom: '2026-01-01' });
    await call('delete', `/payroll/structure/${line.id}?lastDay=2025-12-31`, 200);
    const kept = await historyOf(person.id);
    expect(kept.map((entry) => entry.action)).toEqual(['EMPLOYEE_ADDED', 'PAY_SET', 'PAY_TAKEN_OUT']);
    expect(kept[1]).toMatchObject({ actorId: ctx.user.id, companyId: ctx.companyId });
    expect(kept[1].changes).toContainEqual({ field: 'amount', to: '18000.00' });
    await expect(prisma.hrHistory.update({ where: { id: kept[1].id }, data: { reason: 'x' } })).rejects.toThrow(/APPEND_ONLY/);
  });

  it('saves nothing when the server has no key', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await hire();
    const keys = process.env.SECRET_VAULT_KEYS;
    delete process.env.SECRET_VAULT_KEYS;
    try {
      await call('patch', `/employees/${person.id}`, 503, { designation: 'Lead', bankAccountNumber: '12345678' });
      await call('patch', `/employees/${person.id}`, 200, { notes: 'Works without a key' });
    } finally {
      process.env.SECRET_VAULT_KEYS = keys;
    }
    expect(await call('get', `/employees/${person.id}`, 200)).toMatchObject({ designation: null, bankAccountNumber: null, notes: 'Works without a key' });
  });

  it('moves numbers saved before, and follows a change of the vault key', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await hire();
    await prisma.employee.update({ where: { id: person.id }, data: { bankAccountNumber: '00001111222233', idProofNumber: ' ' } });
    // Masked from the first moment, also before the move.
    expect(await call('get', `/employees/${person.id}`, 200)).toMatchObject({ bankAccountNumber: '•••• 2233' });
    await new EmployeeSecretsBackfillService(prisma, app.get(HrOffice, { strict: false })).moveAll();
    expect(await prisma.employee.findUniqueOrThrow({ where: { id: person.id } })).toMatchObject({ bankAccountNumber: null, idProofNumber: null });
    const reveal = () => call('post', `/employees/${person.id}/reveal`, 201, { field: 'bankAccountNumber' });
    expect(await reveal()).toEqual({ value: '00001111222233' });

    const before = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
    try {
      process.env.SECRET_VAULT_KEYS = `hr1:${key(1)},hr2:${key(2)}`;
      process.env.SECRET_VAULT_ACTIVE_KEY = 'hr2';
      expect((await secretsByKey(prisma)).hr1).toBeGreaterThan(0);
      expect((await rewrapStaleSecrets(prisma, keyringFromEnv(), ctx.companyId)).failed).toEqual([]);
      process.env.SECRET_VAULT_KEYS = `hr2:${key(2)}`;
      expect(await reveal()).toEqual({ value: '00001111222233' });
    } finally {
      process.env.SECRET_VAULT_KEYS = `${before.keys},hr2:${key(2)}`;
      process.env.SECRET_VAULT_ACTIVE_KEY = before.active;
    }
  });

  it('moving numbers and editing at the same moment never brings a removed number back', async () => {
    if (!E2E_DB_ENABLED) return;
    const job = new EmployeeSecretsBackfillService(prisma, app.get(HrOffice, { strict: false }));
    for (let round = 0; round < 8; round += 1) {
      const [cleared, replaced] = [await hire(), await hire()];
      await prisma.employee.updateMany({ where: { id: { in: [cleared.id, replaced.id] } }, data: { bankAccountNumber: '00001111222233' } });
      // Two API processes starting, while HR removes one number and replaces the other.
      await Promise.all([
        job.moveAll(),
        call('patch', `/employees/${cleared.id}`, 200, { bankAccountNumber: null }),
        call('patch', `/employees/${replaced.id}`, 200, { bankAccountNumber: '99990000' }),
        job.moveAll(),
      ]);
      expect(await call('get', `/employees/${cleared.id}`, 200)).toMatchObject({ bankAccountNumber: null });
      expect(await prisma.employeeSecret.count({ where: { employeeId: cleared.id } })).toBe(0);
      expect(await call('post', `/employees/${replaced.id}/reveal`, 201, { field: 'bankAccountNumber' })).toEqual({ value: '99990000' });
    }
  });

  it('a number the old release wrote after a rollback counts, not the sealed one before it', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await hire({ bankAccountNumber: '11112222' });
    await prisma.employee.update({ where: { id: person.id }, data: { bankAccountNumber: '33334444' } });
    expect(await call('get', `/employees/${person.id}`, 200)).toMatchObject({ bankAccountNumber: '•••• 4444' });
    expect(await call('post', `/employees/${person.id}/reveal`, 201, { field: 'bankAccountNumber' })).toEqual({ value: '33334444' });
  });

  it('the migration gives the rights by role, and takes salary amounts out of the audit log', async () => {
    if (!E2E_DB_ENABLED) return;
    const done = new Error('done');
    const sql = readFileSync(MIGRATION, 'utf8');
    await prisma
      .$transaction(async (tx) => {
        const settingKey = `role_permissions_v1:company:${ctx.companyId}`;
        await tx.systemSetting.deleteMany({ where: { key: settingKey } });
        await tx.systemSetting.create({ data: { key: settingKey, value: { ACCOUNTANT: ['accounting:read'], SALES: ['shop:read'] } } });
        const log = await tx.auditLog.create({
          data: { companyId: ctx.companyId, action: 'UPDATE', entityType: 'EMPLOYEE_SALARY', entityId: 'e', oldValues: { componentId: 'HRA', amount: '1.00' }, newValues: { componentId: 'HRA', amount: '2.00' } },
        });
        for (let run = 0; run < 2; run += 1) await tx.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
        await tx.$executeRawUnsafe(`SELECT set_config('app.allow_unscoped_access', 'true', true)`);
        expect((await tx.systemSetting.findUniqueOrThrow({ where: { key: settingKey } })).value).toEqual({ ACCOUNTANT: ['accounting:read', 'payroll:read'], SALES: ['shop:read'] });
        expect(await tx.auditLog.findUniqueOrThrow({ where: { id: log.id } })).toMatchObject({ oldValues: { componentId: 'HRA' }, newValues: { componentId: 'HRA' } });
        const holders = await tx.role.findMany({ where: { permissions: { array_contains: ['payroll:read'] } }, select: { name: true } });
        expect(holders.map((role) => role.name).sort()).toEqual(['ACCOUNTANT', 'OWNER']);
        throw done;
      }, { timeout: 60_000 })
      .catch((error: unknown) => {
        if (error !== done) throw error;
      });
  });
});
