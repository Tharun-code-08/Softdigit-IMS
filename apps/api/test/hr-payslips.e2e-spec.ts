import { randomUUID } from 'node:crypto';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { MyPayslipsService } from '../src/modules/payroll/payslips/my-payslips.service';
import type { KeptPayslip } from '../src/modules/payroll/payslips/kept-payslip';
import { takeBackPayslips } from '../src/modules/payroll/payslips/payslip-versions';
import { PayslipsService } from '../src/modules/payroll/payslips/payslips.service';
import type { Printed } from '../src/modules/payroll/run/printed';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Payslips that are given out, against the database. The PDFs, the queue and the emails are made up here (no Redis, no HTTP). */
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
    company: 'Example Stores', name, employeeCode: 'X', relative: null, designation: null, department: null, shop: null, joined: null, lastDay: null,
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
    expect((await actionsOf(companyId)).at(-1)).toBe('PAYSLIP_EMAILED');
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
