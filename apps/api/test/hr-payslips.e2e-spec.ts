import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { BrandingResolverService } from '../src/common/branding/branding-resolver.service';
import { TenantStorageService } from '../src/common/observability/tenant-storage.service';
import { TenantUsageService } from '../src/common/observability/tenant-usage.service';
import { closePdfBrowser } from '../src/common/pdf/html-to-pdf.service';
import { LocalStorageProvider } from '../src/common/storage/local-storage.provider';
import { StorageProviderFactory } from '../src/common/storage/storage-provider.factory';
import { StorageService } from '../src/common/storage/storage.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { runSerializableTxWithRetry } from '../src/common/utils/serializable-tx';
import { AuditService } from '../src/modules/audit/audit.service';
import { saveSecret } from '../src/modules/employees/employee-secrets';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { MyPayslipsService } from '../src/modules/payroll/payslips/my-payslips.service';
import type { KeptPayslip } from '../src/modules/payroll/payslips/kept-payslip';
import { PayslipFilesProcessor } from '../src/modules/payroll/payslips/payslip-files.jobs';
import { PayslipFilesService } from '../src/modules/payroll/payslips/payslip-files.service';
import { takeBackPayslips } from '../src/modules/payroll/payslips/payslip-versions';
import { PayslipsService } from '../src/modules/payroll/payslips/payslips.service';
import type { Printed } from '../src/modules/payroll/run/printed';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Payslips that are given out, against the database. The queue, the emails and, but for the last tests, the PDFs are made up here (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Payslips of the new payroll (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  const audit = { logRequired: jest.fn(async () => undefined) };
  const files = { read: jest.fn(async () => Buffer.from('%PDF-')), forSignatures: jest.fn(async () => Buffer.from('%PDF-sign')) };
  const queue = { begin: jest.fn(async () => undefined) };
  const mailer = { sendPlatformMail: jest.fn(async (_mail: { to: string; text: string; html: string }) => ({})) };
  const service = () => new PayslipsService(prisma, audit as never, files as never, queue as never, mailer as never);

  const printedFor = (name: string): Printed => ({
    company: 'Example Stores', name, employeeCode: 'X', fatherOrHusband: null, designation: null, department: null, shop: null, joined: null, lastDay: null,
    days: { month: 31, employed: 31, unpaid: '0', hours: null }, rates: [], account: null, uanEnding: '0001', esiEnding: null, leave: null,
  });
  const userOf = (companyId: string, role: RoleName, isHr = false) =>
    ({ id: randomUUID(), companyId, role, isHr, permissions: ['payroll:read', 'payroll:manage', 'employee:private'] }) as unknown as RequestUser;

  /** An approved run of January 2027 with Asha and Bala, as the steps before leave it. */
  async function approved(more: Partial<Prisma.PayrollRunUncheckedCreateInput> = {}) {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `PS${tag}${++seq}`, companyName: `Payslips ${tag} ${seq}` } });
    companies.push(companyId);
    const run = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'APPROVED', ...more } });
    const slipOf = async (name: string, email: string | null = null) => {
      const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name, email } });
      const { id } = await prisma.payslip.create({
        data: {
          runId: run.id, companyId, employeeId, forYear: 2027, forMonth: 1, gross: 18_000, net: 18_000, printed: printedFor(name),
          lines: { create: { name: 'Basic', type: 'EARNING', amount: 18_000, kind: 'BASIC', source: 'PAY', wageGroup: 'FULL' } },
        },
      });
      return { id, employeeId };
    };
    return { companyId, run, asha: await slipOf('Asha', 'asha@example.com'), bala: await slipOf('Bala'), owner: userOf(companyId, RoleName.OWNER), hr: userOf(companyId, RoleName.SALES, true) };
  }
  const versionsOf = (runId: string) => prisma.payslipVersion.findMany({ where: { runId }, orderBy: [{ version: 'asc' }, { employee: { name: 'asc' } }], include: { employee: { select: { name: true } } } });
  const fileFor = (id: string, companyId: string) => prisma.payslipFile.create({ data: { id, companyId, createdAt: new Date(), storageKey: `tenant-${companyId}/payslips/${id}`, kekId: 'k', wrappedKey: 'w', ciphertext: 'c' } });
  const actionsOf = async (companyId: string) => (await prisma.hrHistory.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } })).map(({ action }) => action);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });
  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => {
    if (!prisma) return;
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('are given out for some people and then for the others, each once', async () => {
    const { companyId, run, asha, hr } = await approved();
    expect(await service().release(hr, run.id, [asha.employeeId])).toEqual({ released: 1 });
    expect(await service().release(hr, run.id)).toEqual({ released: 1 });
    expect(await service().release(hr, run.id)).toEqual({ released: 0 });
    expect(queue.begin).toHaveBeenCalledTimes(2);
    const versions = await versionsOf(run.id);
    expect(versions.map(({ employee, version, ownerOnly }) => [employee.name, version, ownerOnly])).toEqual([['Asha', 1, false], ['Bala', 1, false]]);
    expect(versions[0].printed as KeptPayslip).toMatchObject({ net: '18000.00', employee: { name: 'Asha', uan: '0001' }, issue: { version: 1 } });
    expect(await actionsOf(companyId)).toEqual(['PAYSLIP_RELEASED', 'PAYSLIP_RELEASED']);
  });

  it('only from an approved run of the new payroll that was frozen at its review', async () => {
    const [draft, simple] = [await approved({ status: 'REVIEW' }), await approved({ method: 'SIMPLE' })];
    await expect(service().release(draft.owner, draft.run.id)).rejects.toMatchObject({ response: { code: 'RUN_NOT_APPROVED' } });
    await expect(service().release(simple.owner, simple.run.id)).rejects.toMatchObject({ response: { code: 'RUN_IS_SIMPLE' } });
    const { run, asha, owner } = await approved();
    await prisma.$executeRaw`UPDATE payslips SET printed = NULL WHERE id = ${asha.id}::uuid`;
    await expect(service().release(owner, run.id)).rejects.toMatchObject({ response: { code: 'RUN_NOT_READY' } });
    expect(await versionsOf(run.id)).toEqual([]);
  });

  it('are taken back with the run, and the next one is version 2, also after the payslip was made again', async () => {
    const { companyId, run, bala, owner } = await approved();
    await service().release(owner, run.id);
    await prisma.$transaction((tx) => takeBackPayslips(tx, owner, run));
    await expect(service().pdf(owner, bala.id, {})).rejects.toMatchObject({ response: { code: 'NOT_RELEASED' } });
    await prisma.payslip.delete({ where: { id: bala.id } });
    await prisma.payslip.create({ data: { runId: run.id, companyId, employeeId: bala.employeeId, forYear: 2027, forMonth: 1, printed: printedFor('Bala'), lines: { create: { name: 'Basic', type: 'EARNING', amount: 1, kind: 'BASIC', source: 'PAY', wageGroup: 'FULL' } } } });
    expect(await service().release(owner, run.id)).toEqual({ released: 2 });
    expect((await versionsOf(run.id)).map(({ version, takenBackAt }) => [version, takenBackAt !== null])).toEqual([[1, true], [1, true], [2, false], [2, false]]);
    expect(await service().ofEmployee(owner, bala.employeeId)).toMatchObject({ payslips: [{ month: '2027-01', type: 'MONTHLY', versions: [{ version: 2, file: 'MAKING' }, { version: 1 }] }] });
    // The earlier one is still there for HR, by its number.
    expect(await service().pdf(owner, bala.id, { version: 1 })).toMatchObject({ name: expect.stringMatching(/^payslip-2027-01-E-\d+\.pdf$/) });
  });

  it('of a run of the Owner are not there for others, and of a hidden person only the Owner sees them', async () => {
    const own = await approved({ ownerOnly: true });
    await expect(service().release(own.hr, own.run.id)).rejects.toMatchObject({ status: 404 });
    await service().release(own.owner, own.run.id);
    await expect(service().pdf(own.hr, own.asha.id, {})).rejects.toMatchObject({ response: { code: 'PAYSLIP_NOT_FOUND' } });
    await expect(service().all(own.hr, own.run.id)).rejects.toMatchObject({ response: { code: 'NOT_RELEASED' } });
    expect(await service().ofEmployee(own.hr, own.asha.employeeId)).toMatchObject({ payslips: [] });
    await service().pdf(own.owner, own.asha.id, {});
    expect(audit.logRequired).not.toHaveBeenCalled();

    const { run, asha, bala, hr, owner } = await approved();
    await prisma.employee.update({ where: { id: asha.employeeId }, data: { payHiddenAt: new Date() } });
    await expect(service().release(hr, run.id, [asha.employeeId])).rejects.toMatchObject({ status: 404 });
    expect(await service().release(hr, run.id)).toEqual({ released: 1 });
    expect(await service().release(owner, run.id)).toEqual({ released: 1 });
    await expect(service().pdf(hr, asha.id, {})).rejects.toMatchObject({ response: { code: 'PAY_HIDDEN' } });
    await expect(service().ofEmployee(hr, asha.employeeId)).rejects.toMatchObject({ response: { code: 'PAY_HIDDEN' } });
    expect(await service().pdf(hr, bala.id, {})).toMatchObject({ content: Buffer.from('%PDF-') });
    expect(audit.logRequired).toHaveBeenCalledWith(expect.objectContaining({ entityType: 'PAYSLIP' }));
  });

  it('of a run go out as one file, without one whose PDF does not come', async () => {
    const { companyId, run, asha, bala, owner } = await approved();
    await service().release(owner, run.id);
    const idOf = async (employeeId: string) => (await versionsOf(run.id)).find((version) => version.employeeId === employeeId)!.id;
    await fileFor(await idOf(asha.employeeId), companyId);
    await expect(service().all(owner, run.id)).rejects.toMatchObject({ response: { code: 'PDF_NOT_READY' } });
    await prisma.payslipVersion.update({ where: { id: await idOf(bala.employeeId) }, data: { fileProblem: 'STORAGE_FULL' } });
    const { name, content } = await service().all(owner, run.id);
    expect([name, content.toString('latin1').split('PK\x01\x02').length - 1]).toEqual(['payslips-2027-01.zip', 1]);
    const downloaded = await prisma.hrHistory.findMany({ where: { companyId, action: 'PAYSLIP_DOWNLOADED' } });
    expect(downloaded.map(({ employeeId }) => employeeId)).toEqual([asha.employeeId]);
  });

  it('in one file have a name that says whether pay stands in it that only the Owner sees', async () => {
    const withFiles = async (more?: Partial<Prisma.PayrollRunUncheckedCreateInput>) => {
      const made = await approved(more);
      await service().release(made.owner, made.run.id);
      for (const { id } of await versionsOf(made.run.id)) await fileFor(id, made.companyId);
      return made;
    };
    const nameFor = async (user: RequestUser, runId: string) => (await service().all(user, runId)).name;
    const { run, asha, owner, hr } = await withFiles();
    expect([await nameFor(owner, run.id), await nameFor(hr, run.id)]).toEqual(['payslips-2027-01.zip', 'payslips-2027-01.zip']);
    // That of HR leaves her out.
    await prisma.employee.update({ where: { id: asha.employeeId }, data: { payHiddenAt: new Date() } });
    expect([await nameFor(owner, run.id), await nameFor(hr, run.id)]).toEqual(['payslips-2027-01-with-hidden-pay.zip', 'payslips-2027-01.zip']);
    const own = await withFiles({ ownerOnly: true });
    expect(await nameFor(own.owner, own.run.id)).toBe('payslips-2027-01-own.zip');
  });

  it('go by email only to the address that was confirmed, and the text has no amount', async () => {
    const { companyId, run, asha, bala, owner } = await approved();
    await service().release(owner, run.id);
    await expect(service().email(owner, bala.id, { to: 'bala@example.com' })).rejects.toMatchObject({ response: { code: 'NO_EMAIL' } });
    await expect(service().email(owner, asha.id, { to: 'other@example.com' })).rejects.toMatchObject({ response: { code: 'EMAIL_CHANGED' } });
    expect(mailer.sendPlatformMail).not.toHaveBeenCalled();
    await service().email(owner, asha.id, { to: 'asha@example.com' });
    const [mail] = mailer.sendPlatformMail.mock.calls[0];
    expect(mail).toMatchObject({ to: 'asha@example.com', sensitive: true, template: 'payslip', attachments: [{ contentType: 'application/pdf' }] });
    for (const text of [mail.text, mail.html]) expect(text).not.toMatch(/18,?000/);
    expect(mail.text).toContain('Ask HR when something on it is not right.');
    expect((await actionsOf(companyId)).at(-1)).toBe('PAYSLIP_EMAILED');

    // Of a run of the Owner HR knows nothing, so nobody is sent there with it.
    const own = await approved({ ownerOnly: true });
    await service().release(own.owner, own.run.id);
    await service().email(own.owner, own.asha.id, { to: 'asha@example.com' });
    const [ofOwn] = mailer.sendPlatformMail.mock.calls[1];
    for (const text of [ofOwn.text, ofOwn.html]) expect(text).not.toMatch(/Ask HR/);
  });

  it('show in the app to the person alone, once the PDF is there', async () => {
    const { companyId, run, asha, bala, owner } = await approved();
    await service().release(owner, run.id);
    const app = (employeeId: string) => new MyPayslipsService(prisma, { isEnabled: async () => true } as never, { get: async () => ({ companyId, employeeId }) } as never, files as never);
    const mine = app(asha.employeeId);
    expect(await mine.list(owner, {})).toEqual([]);
    const [version] = await versionsOf(run.id);
    await fileFor(version.id, companyId);
    expect(await mine.list(owner, {})).toEqual([{ id: asha.id, month: '2027-01', status: 'NEW', title: null }]);
    await mine.pdf(owner, {}, asha.id);
    expect(await mine.list(owner, {})).toMatchObject([{ status: 'READY' }]);
    await expect(app(bala.employeeId).pdf(owner, {}, asha.id)).rejects.toMatchObject({ response: { code: 'PAYSLIP_NOT_FOUND' } });
    await prisma.$transaction((tx) => takeBackPayslips(tx, owner, run));
    await expect(mine.pdf(owner, {}, asha.id)).rejects.toMatchObject({ response: { code: 'PAYSLIP_TAKEN_BACK' } });
    await prisma.payslip.delete({ where: { id: asha.id } });
    await expect(mine.pdf(owner, {}, asha.id)).rejects.toMatchObject({ response: { code: 'PAYSLIP_NOT_FOUND' } });
  });

  it('one of a run of the Owner that was taken back is not awaited in the app once the month belongs to the run of HR', async () => {
    const { companyId, run, asha, owner } = await approved({ ownerOnly: true });
    const mine = new MyPayslipsService(prisma, { isEnabled: async () => true } as never, { get: async () => ({ companyId, employeeId: asha.employeeId }) } as never, files as never);
    await prisma.employee.update({ where: { id: asha.employeeId }, data: { payHiddenAt: new Date() } });
    await service().release(owner, run.id);
    await prisma.$transaction((tx) => takeBackPayslips(tx, owner, run));
    await prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'DRAFT' } });
    expect(await mine.list(owner, {})).toMatchObject([{ id: asha.id, status: 'BEING_CORRECTED' }]);
    // The pay is shown again, and the run of HR takes the month.
    await prisma.employee.update({ where: { id: asha.employeeId }, data: { payHiddenAt: null } });
    expect(await mine.list(owner, {})).toEqual([]);
    await expect(mine.pdf(owner, {}, asha.id)).rejects.toMatchObject({ response: { code: 'PAYSLIP_NOT_FOUND' } });
    // With nothing but arrears of a month of the Owner's it still comes with that draft.
    const source = (to: 'ARREARS' | 'PAY') => prisma.payslipLine.updateMany({ where: { payslipId: asha.id }, data: to === 'ARREARS' ? { kind: to, source: to, month: new Date('2026-12-01') } : { kind: 'BASIC', source: to, month: null } });
    await source('ARREARS');
    expect(await mine.list(owner, {})).toMatchObject([{ id: asha.id, status: 'BEING_CORRECTED' }]);
    await expect(mine.pdf(owner, {}, asha.id)).rejects.toMatchObject({ response: { code: 'PAYSLIP_TAKEN_BACK' } });
    await source('PAY');
    // Finished without her, that run cannot take it any more, so the draft of the Owner still does.
    await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'APPROVED' } });
    expect(await mine.list(owner, {})).toMatchObject([{ status: 'BEING_CORRECTED' }]);
  });

  describe('the PDFs', () => {
    const uploads = mkdtempSync(join(tmpdir(), 'hr-payslips-'));
    const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
    let storage: StorageService;
    const makerWith = (db: PrismaService = prisma) => new PayslipFilesService(db, storage, new BrandingResolverService(prisma, storage));
    /** As the job runs it. */
    const makeAll = (maker = makerWith()) => new PayslipFilesProcessor(maker).process();
    const stored = (companyId: string) => {
      const folder = join(uploads, `tenant-${companyId}`, 'payslips');
      return existsSync(folder) ? readdirSync(folder) : [];
    };

    beforeAll(() => {
      Object.assign(process.env, { SECRET_VAULT_KEYS: `slip:${Buffer.alloc(32, 7).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'slip' });
      const config = { get: (key: string, otherwise?: string) => (key === 'UPLOAD_STORAGE_DIR' ? uploads : otherwise) } as unknown as ConfigService;
      const log = new AuditService(prisma);
      storage = new StorageService(new StorageProviderFactory(config, new LocalStorageProvider(config), {} as never, {} as never), new TenantStorageService(prisma, new TenantUsageService(prisma, config, log), log));
    });
    afterAll(async () => {
      await closePdfBrowser();
      rmSync(uploads, { recursive: true, force: true });
      for (const [key, value] of [['SECRET_VAULT_KEYS', saved.keys], ['SECRET_VAULT_ACTIVE_KEY', saved.active]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    it('are made after the release, lie encrypted in the store, and then the payslip shows in the app', async () => {
      const { companyId, run, asha, owner } = await approved();
      await prisma.$transaction((tx) => saveSecret(tx, { companyId, employeeId: asha.employeeId }, 'UAN', '100000000001'));
      await service().release(owner, run.id, [asha.employeeId]);
      await makeAll();
      const [version] = await versionsOf(run.id);
      const { storageKey } = await prisma.payslipFile.findUniqueOrThrow({ where: { id: version.id } });
      expect(storageKey.startsWith(`tenant-${companyId}/payslips/`)).toBe(true);
      expect(readFileSync(join(uploads, storageKey)).includes('%PDF')).toBe(false);
      const pdf = await makerWith().read(version);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      // The whole number is nowhere but in the file.
      expect(JSON.stringify(version.printed)).not.toContain('100000000001');
      const mine = new MyPayslipsService(prisma, { isEnabled: async () => true } as never, { get: async () => ({ companyId, employeeId: asha.employeeId }) } as never, makerWith());
      expect(await mine.list(owner, {})).toMatchObject([{ status: 'NEW' }]);
      expect((await mine.pdf(owner, {}, asha.id)).equals(pdf)).toBe(true);
      // Nothing is left to do.
      await makeAll();
      expect(stored(companyId)).toHaveLength(1);
    }, 120_000);

    it('say what the company has to put right when its storage is full, and come once it is', async () => {
      const { companyId, run, asha, owner } = await approved();
      await service().release(owner, run.id, [asha.employeeId]);
      const [{ id }] = await versionsOf(run.id);
      const full = { ...storage, writeBuffer: async () => { throw new HttpException({ code: 'TENANT_QUOTA_EXCEEDED' }, 429); } } as unknown as StorageService;
      await makeAll(new PayslipFilesService(prisma, full, new BrandingResolverService(prisma, storage)));
      expect(await service().ofEmployee(owner, asha.employeeId)).toMatchObject({ payslips: [{ versions: [{ file: 'STORAGE_FULL' }] }] });
      await prisma.payslipVersion.update({ where: { id }, data: { fileNextAt: new Date(0) } });
      await makeAll();
      expect(await service().ofEmployee(owner, asha.employeeId)).toMatchObject({ payslips: [{ versions: [{ file: 'READY' }] }] });
      expect(stored(companyId)).toHaveLength(1);
    }, 120_000);

    it('are made again when a try broke off after the file was stored, and nothing of it stays behind', async () => {
      const { companyId, run, asha, owner } = await approved();
      await service().release(owner, run.id, [asha.employeeId]);
      const [{ id }] = await versionsOf(run.id);
      const real = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
      let times = 0;
      // The first one takes the place of the file, the second would write its row.
      const breaking = new Proxy(prisma, { get: (target, name) => {
        if (name === '$transaction') return (...args: unknown[]) => (++times === 2 ? Promise.reject(new Error('The server stopped')) : real(...args));
        const value = Reflect.get(target, name);
        return typeof value === 'function' ? value.bind(target) : value;
      } });
      await makeAll(makerWith(breaking));
      expect([stored(companyId).length, await prisma.payslipFile.count({ where: { id } })]).toEqual([1, 0]);
      const [first] = stored(companyId);
      // Not at once again.
      await makeAll();
      expect(await prisma.payslipFile.count({ where: { id } })).toBe(0);
      await prisma.payslipVersion.update({ where: { id }, data: { fileNextAt: new Date(0) } });
      await makeAll();
      expect(await prisma.payslipVersion.findUniqueOrThrow({ where: { id } })).toMatchObject({ fileTries: 2 });
      expect((await makerWith().read({ id, companyId })).subarray(0, 5).toString()).toBe('%PDF-');
      expect(stored(companyId)).toHaveLength(1);
      expect(stored(companyId)).not.toEqual([first]);
    }, 120_000);
  });

  it('somebody who sends the run back in the same moment takes back what was just given out', async () => {
    const { run, owner } = await approved();
    let read!: () => void;
    let released!: () => void;
    const [hasRead, isReleased] = [new Promise<void>((done) => { read = done; }), new Promise<void>((done) => { released = done; })];
    let tries = 0;
    const back = runSerializableTxWithRetry(prisma, async (tx) => {
      tries += 1;
      await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
      read();
      await isReleased;
      await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'DRAFT' } });
      await takeBackPayslips(tx, owner, run);
    });
    await hasRead;
    await service().release(owner, run.id);
    released();
    await back;
    expect([tries, (await versionsOf(run.id)).map(({ takenBackAt }) => takenBackAt !== null)]).toEqual([2, [true, true]]);
  });

  it('another company reads and writes nothing of them', async () => {
    const [here, there] = [await approved(), await approved()];
    await service().release(here.owner, here.run.id);
    const [version] = await versionsOf(here.run.id);
    await fileFor(version.id, here.companyId);
    await TenantContext.run({ companyId: there.companyId, inRLSTx: false, systemAccess: false }, async () => {
      expect([await prisma.payslipVersion.count({ where: { id: version.id } }), await prisma.payslipFile.count({ where: { id: version.id } })]).toEqual([0, 0]);
      expect((await prisma.payslipVersion.updateMany({ where: { id: version.id }, data: { openedAt: new Date() } })).count).toBe(0);
      const { printed, ...row } = version;
      const { employee: _employee, ...copy } = row;
      await expect(prisma.payslipVersion.create({ data: { ...copy, id: randomUUID(), version: 9, takenBackAt: new Date(), takenBackById: randomUUID(), printed: printed as object, month: parseDay('2027-01-01') } })).rejects.toThrow();
    });
    await expect(service().release(there.owner, here.run.id)).rejects.toMatchObject({ status: 404 });
  });
});
