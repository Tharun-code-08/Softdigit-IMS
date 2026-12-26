import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { AuditAction, BillingCycle, PlatformNotificationCategory, PlatformNotificationSeverity, SubscriptionPlan } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { BrandingProfileService } from '../src/common/branding/branding-profile.service';
import type { RequestUser } from '../src/common/types/request-user';
import { EmailNotificationsService } from '../src/modules/email-notifications/email-notifications.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { lawOn, loadLawValues, TAMIL_NADU } from '../src/modules/hr-settings/law-values';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * Every table without forced RLS, and why (#238). A new table must ship with RLS
 * or be added here with a reason, so nothing becomes tenant data without a
 * decision. Remove a table here in the migration that protects it: the list only
 * shrinks.
 */
const WITHOUT_RLS: Record<string, string> = {
  // No tenant owns these rows.
  _prisma_migrations: 'migration history',
  currencies: 'reference data shared by every tenant',
  fx_rates: 'reference data shared by every tenant',
  roles: 'the role catalogue shared by every tenant',
  system_settings: 'platform-wide settings',
  data_retention_config: 'platform-wide retention policy',
  barcode_template_versions: 'built-in label templates shared by every tenant',
  job_failures: 'platform operations: failed queue jobs',
  platform_notification_reads: "platform admins' read markers; platform_notifications is system-access only",
  signup_verifications: 'sign-up, before the company exists',
  subscription_invoice_counters: 'platform-wide invoice number per month; holds no tenant data',
  // Owned by a user: read during authentication, before any tenant context exists.
  auth_challenges: 'owned by a user, read while signing in',
  oauth_accounts: 'owned by a user, read while signing in',
  password_reset_requests: 'owned by a user, read while signing in',
  sessions: 'owned by a user, read while signing in',
  trusted_mfa_devices: 'owned by a user, read while signing in',
  user_backup_codes: 'owned by a user, read while signing in',
  user_consents: 'owned by a user, read while signing in',
  idempotency_keys: 'owned by a user, checked before the tenant context is set',
};

describe('Row-level security coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(60_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const asTenant = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  it('every table has forced RLS or is listed with the reason it has none', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = await TenantContext.runWithSystemAccess(() =>
      prisma.$queryRaw<{ table: string; protected: boolean }[]>`
        SELECT c.relname AS table, (c.relrowsecurity AND c.relforcerowsecurity) AS protected
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'`,
    );
    const unprotected = rows.filter((r) => !r.protected).map((r) => r.table).sort();
    // New tables must ship with RLS or be listed with a reason.
    expect(unprotected.filter((t) => !(t in WITHOUT_RLS))).toEqual([]);
    // Protected (or dropped) tables must leave the list, so it only shrinks.
    expect(Object.keys(WITHOUT_RLS).filter((t) => !unprotected.includes(t)).sort()).toEqual([]);
  });

  it("hides another company's line items, transfers and jobs, and refuses writes into them", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const tag = `RLS-${Date.now()}`;
    // In B: a quotation with a line, a transfer with a line, and a PDF job.
    const quote = await asTenant(b.companyId, () =>
      prisma.salesQuotationHeader.create({
        data: {
          quoteNumber: `SQ-${tag}`,
          quoteDate: new Date(),
          customerId: b.customerId,
          shopId: b.shopId,
          totalValue: 10,
          items: { create: [{ productId: b.productId, quantity: 1, uom: 'PCS', unitPrice: 10, lineValue: 10 }] },
        },
        select: { id: true },
      }),
    );
    const transfer = await asTenant(b.companyId, () =>
      prisma.stockTransferHeader.create({
        data: {
          transferNumber: `ST-${tag}`,
          transferDate: new Date(),
          fromShopId: b.shopId,
          toShopId: b.shopId,
          items: { create: [{ productId: b.productId, quantity: 1, uom: 'PCS' }] },
        },
        select: { id: true },
      }),
    );
    await asTenant(b.companyId, () => prisma.pdfJob.create({ data: { id: `pdf-${tag}`, tenantId: b.companyId, jobType: 'invoice', status: 'queued' } }));

    // B sees its own rows.
    expect(await asTenant(b.companyId, () => prisma.salesQuotationItem.count({ where: { quoteHeaderId: quote.id } }))).toBe(1);
    expect(await asTenant(b.companyId, () => prisma.stockTransferItem.count({ where: { transferId: transfer.id } }))).toBe(1);
    expect(await asTenant(b.companyId, () => prisma.pdfJob.count({ where: { id: `pdf-${tag}` } }))).toBe(1);

    // A sees none of them, even asking by B's ids: a child follows its parent.
    expect(await asTenant(a.companyId, () => prisma.salesQuotationItem.count({ where: { quoteHeaderId: quote.id } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.stockTransferHeader.count({ where: { id: transfer.id } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.stockTransferItem.count({ where: { transferId: transfer.id } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.pdfJob.count({ where: { id: `pdf-${tag}` } }))).toBe(0);

    // A cannot add a line to B's quotation, move stock into B's shop, or change B's lines.
    await expect(
      asTenant(a.companyId, () =>
        prisma.salesQuotationItem.create({ data: { quoteHeaderId: quote.id, productId: a.productId, quantity: 1, uom: 'PCS', unitPrice: 1, lineValue: 1 } }),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asTenant(a.companyId, () =>
        prisma.stockTransferHeader.create({ data: { transferNumber: `ST-${tag}-A`, transferDate: new Date(), fromShopId: a.shopId, toShopId: b.shopId } }),
      ),
    ).rejects.toThrow(/row-level security/);
    const changed = await asTenant(a.companyId, () =>
      prisma.stockTransferItem.updateMany({ where: { transferId: transfer.id }, data: { quantity: 99 } }),
    );
    expect(changed.count).toBe(0);
    expect(await TenantContext.runWithSystemAccess(() => prisma.stockTransferItem.count({ where: { transferId: transfer.id, quantity: 1 } }))).toBe(1);
  });

  it("hides another company's stock, plant and settings rows, and refuses writes into them", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    await asTenant(b.companyId, () =>
      prisma.companySetting.create({ data: { companyId: b.companyId, key: 'rls-probe', value: 'b' } }),
    );

    // B sees its own rows. The probe is counted by key: the background storage scan
    // (StorageInventoryService) may add its own setting for a new company meanwhile.
    expect(await asTenant(b.companyId, () => prisma.productPlant.count({ where: { shopId: b.shopId } }))).toBeGreaterThan(0);
    expect(await asTenant(b.companyId, () => prisma.companySetting.count({ where: { companyId: b.companyId, key: 'rls-probe' } }))).toBe(1);

    // A cannot see them, even when asking by B's ids.
    expect(await asTenant(a.companyId, () => prisma.productPlant.count({ where: { shopId: b.shopId } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.stockLedger.count({ where: { shopId: b.shopId } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.companySetting.count({ where: { companyId: b.companyId } }))).toBe(0);

    // A cannot write rows into B.
    await expect(
      asTenant(a.companyId, () =>
        prisma.companySetting.create({ data: { companyId: b.companyId, key: 'rls-probe-a', value: 'a' } }),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asTenant(a.companyId, () =>
        prisma.productPlant.create({ data: { productId: a.productId, shopId: b.shopId } }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("hides another company's staff, pay and payroll, and refuses writes into them", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const confirmed = { amounts: [0, 135, 315, 690, 1025, 1250], document: 'Notice', documentDate: new Date('2026-10-05'), confirmedAt: new Date() };
    const decided = { month: new Date('2027-01-01'), enteredById: b.user.id, enteredAt: new Date() };
    const inPf = { ...decided, cover: 'PF_AND_PENSION', employeeOn: 'CEILING', employerOn: 'CEILING' } as const;
    const asked = { kind: 'UPI', day: new Date('2027-01-01'), upiId: 'asha@bank', askedById: b.user.id, askedAt: new Date(), historyId: b.user.id } as const;
    const before = { firstMonth: new Date('2027-01-01'), pay: 1, payWithoutBonus: 1, incomeTax: 0, version: 1, changedById: b.user.id, changedAt: new Date() };
    const typed = { month: new Date('2027-01-01'), kind: 'UNPAID_DAYS', number: 1, reason: 'Unpaid leave', enteredById: b.user.id, enteredAt: new Date() } as const;
    const choice = { amount: 930, enteredById: b.user.id, enteredAt: new Date() };
    const advance = () => ({ kind: 'ADVANCE', amount: 100, givenOn: new Date('2027-01-05'), monthlyCut: 50, firstCut: new Date('2027-02-01'), reason: 'Rent', key: randomUUID(), madeById: b.user.id, madeAt: new Date() }) as const;
    const inCash = () => ({ how: 'CASH', amount: 10, paidOn: new Date('2027-01-06'), key: randomUUID(), enteredById: b.user.id, enteredAt: new Date() }) as const;
    // One row in each of the HR tables of B.
    const hr = await asTenant(b.companyId, async () => {
      const department = await prisma.department.create({ data: { companyId: b.companyId, name: 'Stores' } });
      const employee = await prisma.employee.create({ data: { companyId: b.companyId, employeeCode: 'E-1', name: 'Probe', departmentId: department.id } });
      const component = await prisma.salaryComponent.create({ data: { companyId: b.companyId, code: 'BASIC', name: 'Basic pay' } });
      const payLine = await prisma.employeeSalaryStructureLine.create({
        data: { companyId: b.companyId, employeeId: employee.id, componentId: component.id, amount: 100, payType: 'MONTHLY', typedOn: new Date('2026-01-01'), effectiveFrom: new Date('2026-01-01') },
      });
      const run = await prisma.payrollRun.create({ data: { companyId: b.companyId, periodYear: 2026, periodMonth: 1 } });
      const payslip = await prisma.payslip.create({ data: { runId: run.id, companyId: b.companyId, employeeId: employee.id, forYear: 2026, forMonth: 1 } });
      const payslipLine = await prisma.payslipLine.create({ data: { payslipId: payslip.id, name: 'Basic pay', type: 'EARNING', amount: 100 } });
      const secret = await prisma.employeeSecret.create({ data: { companyId: b.companyId, employeeId: employee.id, kind: 'BANK_ACCOUNT', hint: '1234', kekId: 'k', wrappedKey: 'x', ciphertext: 'x' } });
      const entry = await prisma.hrHistory.create({ data: { companyId: b.companyId, actorId: employee.id, employeeId: employee.id, action: 'EMPLOYEE_ADDED', changes: [] } });
      const alert = await prisma.hrOwnerAlert.create({ data: { companyId: b.companyId, historyId: entry.id, kind: 'PAY', marked: true } });
      const account = await prisma.hrBankAccount.create({ data: { companyId: b.companyId, employeeId: employee.id, way: 'UPI', upiId: 'probe@bank', applied: true, enteredAt: new Date() } });
      const payroll = await prisma.hrPayroll.create({ data: { companyId: b.companyId, version: 1, changedById: employee.id, changedAt: new Date() } });
      const place = await prisma.hrLocalBody.create({ data: { companyId: b.companyId, name: 'Madurai', kind: 'TOWN' } });
      const rate = await prisma.hrLocalBodyRate.create({ data: { ...confirmed, companyId: b.companyId, localBodyId: place.id, validFrom: new Date('2026-10-01'), confirmedById: employee.id } });
      const facts = await prisma.hrPersonStatutory.create({ data: { companyId: b.companyId, employeeId: employee.id, version: 1, changedById: employee.id, changedAt: new Date() } });
      const pfCover = await prisma.hrPfCover.create({ data: { ...inPf, companyId: b.companyId, employeeId: employee.id } });
      const esiCover = await prisma.hrEsiCover.create({ data: { ...decided, cover: 'IN', companyId: b.companyId, employeeId: employee.id } });
      const payChange = await prisma.hrPayChange.create({ data: { ...asked, companyId: b.companyId, employeeId: employee.id } });
      const totals = await prisma.hrOpeningTotals.create({ data: { ...before, companyId: b.companyId, employeeId: employee.id } });
      const payInput = await prisma.hrPayInput.create({ data: { ...typed, companyId: b.companyId, employeeId: employee.id, key: randomUUID() } });
      const owed = await prisma.hrOwed.create({ data: { ...advance(), companyId: b.companyId, employeeId: employee.id } });
      const paidBack = await prisma.hrOwedPayment.create({ data: { ...inCash(), companyId: b.companyId, owedId: owed.id } });
      const statutory = await prisma.payslipStatutory.create({ data: { payslipId: payslip.id, month: new Date('2026-01-01'), companyId: b.companyId, wages: 100, law: {} } });
      const taxChoice = await prisma.hrPtChoice.create({ data: { ...choice, companyId: b.companyId, employeeId: employee.id, halfYear: new Date('2026-10-01') } });
      const runPerson = await prisma.hrRunPerson.create({ data: { companyId: b.companyId, runId: run.id, employeeId: employee.id } });
      return {
        department, employee, component, payLine, run, payslip, payslipLine, secret, entry, alert, account, payroll, place, rate, facts, pfCover, esiCover,
        payChange, totals, payInput, owed, paidBack, statutory, taxChoice, runPerson,
      };
    });
    const visible = (companyId: string) =>
      asTenant(companyId, () =>
        Promise.all([
          prisma.department.count({ where: { id: hr.department.id } }),
          prisma.employee.count({ where: { id: hr.employee.id } }),
          prisma.salaryComponent.count({ where: { id: hr.component.id } }),
          prisma.employeeSalaryStructureLine.count({ where: { id: hr.payLine.id } }),
          prisma.payrollRun.count({ where: { id: hr.run.id } }),
          prisma.payslip.count({ where: { id: hr.payslip.id } }),
          prisma.payslipLine.count({ where: { id: hr.payslipLine.id } }),
          prisma.employeeSecret.count({ where: { id: hr.secret.id } }),
          prisma.hrHistory.count({ where: { id: hr.entry.id } }),
          prisma.hrOwnerAlert.count({ where: { id: hr.alert.id } }),
          prisma.hrBankAccount.count({ where: { id: hr.account.id } }),
          prisma.hrPayroll.count({ where: { companyId: hr.payroll.companyId } }),
          prisma.hrLocalBody.count({ where: { id: hr.place.id } }),
          prisma.hrLocalBodyRate.count({ where: { id: hr.rate.id } }),
          prisma.hrPersonStatutory.count({ where: { employeeId: hr.facts.employeeId } }),
          prisma.hrPfCover.count({ where: { id: hr.pfCover.id } }),
          prisma.hrEsiCover.count({ where: { id: hr.esiCover.id } }),
          prisma.hrPayChange.count({ where: { id: hr.payChange.id } }),
          prisma.hrOpeningTotals.count({ where: { employeeId: hr.totals.employeeId } }),
          prisma.hrPayInput.count({ where: { id: hr.payInput.id } }),
          prisma.hrOwed.count({ where: { id: hr.owed.id } }),
          prisma.hrOwedPayment.count({ where: { id: hr.paidBack.id } }),
          prisma.payslipStatutory.count({ where: { payslipId: hr.payslip.id } }),
          prisma.hrPtChoice.count({ where: { id: hr.taxChoice.id } }),
          prisma.hrRunPerson.count({ where: { runId: hr.runPerson.runId } }),
        ]),
      );
    expect(await visible(b.companyId)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(await visible(a.companyId)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

    // A cannot change B's rows, by B's ids...
    const changed = await asTenant(a.companyId, () =>
      Promise.all([
        prisma.department.updateMany({ where: { id: hr.department.id }, data: { name: 'from A' } }),
        prisma.employee.updateMany({ where: { id: hr.employee.id }, data: { bankAccountNumber: 'from A' } }),
        prisma.salaryComponent.updateMany({ where: { id: hr.component.id }, data: { name: 'from A' } }),
        prisma.employeeSalaryStructureLine.updateMany({ where: { id: hr.payLine.id }, data: { amount: 1 } }),
        prisma.payrollRun.updateMany({ where: { id: hr.run.id }, data: { status: 'APPROVED' } }),
        prisma.payslip.deleteMany({ where: { id: hr.payslip.id } }),
        prisma.payslipLine.updateMany({ where: { id: hr.payslipLine.id }, data: { amount: 1 } }),
        prisma.employeeSecret.updateMany({ where: { id: hr.secret.id }, data: { hint: 'A' } }),
        prisma.hrHistory.deleteMany({ where: { id: hr.entry.id } }),
        prisma.hrOwnerAlert.deleteMany({ where: { id: hr.alert.id } }),
        prisma.hrBankAccount.updateMany({ where: { id: hr.account.id }, data: { upiId: 'from-a@bank' } }),
        prisma.hrPayroll.updateMany({ where: { companyId: hr.payroll.companyId }, data: { firstMonth: new Date('2027-01-01') } }),
        prisma.hrLocalBody.updateMany({ where: { id: hr.place.id }, data: { name: 'from A' } }),
        prisma.hrLocalBodyRate.deleteMany({ where: { id: hr.rate.id } }),
        prisma.hrPersonStatutory.updateMany({ where: { employeeId: hr.facts.employeeId }, data: { disabilityFrom: new Date('2027-01-01') } }),
        prisma.hrPfCover.updateMany({ where: { id: hr.pfCover.id }, data: { cover: 'OUT' } }),
        prisma.hrEsiCover.deleteMany({ where: { id: hr.esiCover.id } }),
        prisma.hrPayChange.updateMany({ where: { id: hr.payChange.id }, data: { upiId: 'from-a@bank' } }),
        prisma.hrOpeningTotals.updateMany({ where: { employeeId: hr.totals.employeeId }, data: { pay: 2 } }),
        prisma.hrPayInput.deleteMany({ where: { id: hr.payInput.id } }),
        prisma.hrOwed.updateMany({ where: { id: hr.owed.id }, data: { reason: 'from A' } }),
        prisma.hrOwedPayment.updateMany({ where: { id: hr.paidBack.id }, data: { amount: 1 } }),
        prisma.payslipStatutory.updateMany({ where: { payslipId: hr.payslip.id }, data: { wages: 1 } }),
        prisma.hrPtChoice.updateMany({ where: { id: hr.taxChoice.id }, data: { amount: 0 } }),
        prisma.hrRunPerson.deleteMany({ where: { runId: hr.runPerson.runId } }),
      ]),
    );
    expect(changed.map((result) => result.count)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

    // ...nor add rows to B. A payslip line has no company of its own: it follows its payslip.
    const companyId = b.companyId;
    const writes = [
      () => prisma.department.create({ data: { companyId, name: 'x' } }),
      () => prisma.employee.create({ data: { companyId, employeeCode: 'x', name: 'x' } }),
      () => prisma.salaryComponent.create({ data: { companyId, code: 'x', name: 'x' } }),
      () => prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId: hr.employee.id, componentId: hr.component.id, amount: 1, payType: 'MONTHLY', typedOn: new Date('2026-02-01'), effectiveFrom: new Date('2026-02-01') } }),
      () => prisma.payrollRun.create({ data: { companyId, periodYear: 2026, periodMonth: 2 } }),
      () => prisma.payslip.create({ data: { runId: hr.run.id, companyId, employeeId: hr.employee.id, forYear: 2026, forMonth: 2 } }),
      () => prisma.payslipLine.create({ data: { payslipId: hr.payslip.id, name: 'x', type: 'EARNING', amount: 1 } }),
      () => prisma.employeeSecret.create({ data: { companyId, employeeId: hr.employee.id, kind: 'ID_PROOF', hint: 'x', kekId: 'k', wrappedKey: 'x', ciphertext: 'x' } }),
      () => prisma.hrHistory.create({ data: { companyId, actorId: hr.employee.id, action: 'EMPLOYEE_ADDED', changes: [] } }),
      () => prisma.hrOwnerAlert.create({ data: { companyId, historyId: hr.entry.id, kind: 'BANK', marked: false } }),
      () => prisma.hrBankAccount.create({ data: { companyId, employeeId: hr.employee.id, way: 'UPI', upiId: 'from-a@bank', applied: false, enteredAt: new Date() } }),
      () => prisma.hrPayroll.create({ data: { companyId, version: 1, changedById: hr.employee.id, changedAt: new Date() } }),
      () => prisma.hrLocalBody.create({ data: { companyId, name: 'x', kind: 'VILLAGE' } }),
      () => prisma.hrLocalBodyRate.create({ data: { ...confirmed, companyId, localBodyId: hr.place.id, validFrom: new Date('2027-04-01'), confirmedById: hr.employee.id } }),
      () => prisma.hrPersonStatutory.create({ data: { companyId, employeeId: hr.employee.id, version: 1, changedById: hr.employee.id, changedAt: new Date() } }),
      () => prisma.hrPfCover.create({ data: { ...inPf, companyId, employeeId: hr.employee.id, month: new Date('2027-02-01') } }),
      () => prisma.hrEsiCover.create({ data: { ...decided, cover: 'OUT', companyId, employeeId: hr.employee.id, month: new Date('2027-02-01') } }),
      () => prisma.hrPayChange.create({ data: { ...asked, companyId, employeeId: hr.employee.id } }),
      () => prisma.hrOpeningTotals.create({ data: { ...before, companyId, employeeId: hr.employee.id } }),
      () => prisma.hrPayInput.create({ data: { ...typed, companyId, employeeId: hr.employee.id, month: new Date('2027-02-01'), key: randomUUID() } }),
      () => prisma.hrOwed.create({ data: { ...advance(), companyId, employeeId: hr.employee.id } }),
      () => prisma.hrOwedPayment.create({ data: { ...inCash(), companyId, owedId: hr.owed.id } }),
      () => prisma.payslipStatutory.create({ data: { payslipId: hr.payslip.id, month: new Date('2026-02-01'), companyId, wages: 1, law: {} } }),
      () => prisma.hrPtChoice.create({ data: { ...choice, companyId, employeeId: hr.employee.id, halfYear: new Date('2027-04-01') } }),
      () => prisma.hrRunPerson.create({ data: { companyId, runId: hr.run.id, employeeId: randomUUID() } }),
    ];
    for (const write of writes) {
      await expect(asTenant(a.companyId, async () => await write())).rejects.toThrow(/row-level security/);
    }
  });

  it("hides another company's leave types, leave days and files with balances, and refuses writes into them", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const { companyId } = await seedWorkflowMasterData(app);
    const rules = { companyId, credit: 'YEARLY', days: 12, afterMonths: 0, joining: 'ALL', halfDays: true, onlyHr: false } as const;
    const file = () => ({ companyId, key: randomUUID(), checksum: 'a'.repeat(64), people: 1, changed: 1, savedAt: new Date() });
    // One row in each of the tables of B.
    const leave = await asTenant(companyId, async () => {
      const employee = await prisma.employee.create({ data: { companyId, employeeCode: 'E-1', name: 'Probe' } });
      const type = await prisma.hrLeaveType.create({ data: { companyId, kind: 'CASUAL', name: 'Casual leave', shortName: 'Casual' } });
      // No company has leave without its first day. These rows stay, and the work at night of other tests finds them.
      await prisma.hrCompanyRule.create({ data: { companyId, key: 'LEAVE_FROM', value: '2026-01-01', validFrom: new Date('2026-01-01'), reason: 'x', setById: randomUUID() } });
      const days = { companyId, employeeId: employee.id, typeId: type.id, day: new Date('2027-01-01'), days: 12, kind: 'CREDIT', enteredAt: new Date() } as const;
      return {
        type, days,
        version: await prisma.hrLeaveTypeVersion.create({ data: { ...rules, typeId: type.id } }),
        line: await prisma.hrLeaveLine.create({ data: days }),
        file: await prisma.hrLeaveImport.create({ data: file() }),
      };
    });
    const visible = (reader: string) =>
      asTenant(reader, () => Promise.all([
        prisma.hrLeaveType.count({ where: { id: leave.type.id } }),
        prisma.hrLeaveTypeVersion.count({ where: { id: leave.version.id } }),
        prisma.hrLeaveLine.count({ where: { id: leave.line.id } }),
        prisma.hrLeaveImport.count({ where: { id: leave.file.id } }),
      ]));
    expect(await visible(companyId)).toEqual([1, 1, 1, 1]);
    expect(await visible(a.companyId)).toEqual([0, 0, 0, 0]);

    // A cannot change B's rows, by B's ids...
    const changed = await asTenant(a.companyId, () =>
      Promise.all([
        prisma.hrLeaveType.updateMany({ where: { id: leave.type.id }, data: { name: 'from A' } }),
        prisma.hrLeaveTypeVersion.updateMany({ where: { id: leave.version.id }, data: { days: 1 } }),
        prisma.hrLeaveLine.deleteMany({ where: { id: leave.line.id } }),
        prisma.hrLeaveImport.updateMany({ where: { id: leave.file.id }, data: { people: 9 } }),
      ]),
    );
    expect(changed.map((result) => result.count)).toEqual([0, 0, 0, 0]);

    // ...nor add rows to B.
    const writes = [
      () => prisma.hrLeaveType.create({ data: { companyId, kind: 'OTHER', name: 'x', shortName: 'x' } }),
      () => prisma.hrLeaveTypeVersion.create({ data: { ...rules, typeId: leave.type.id, validFrom: new Date('2028-01-01') } }),
      () => prisma.hrLeaveLine.create({ data: leave.days }),
      () => prisma.hrLeaveImport.create({ data: file() }),
    ];
    for (const write of writes) {
      await expect(asTenant(a.companyId, async () => await write())).rejects.toThrow(/row-level security/);
    }
  });

  it("hides another company's requests and leave, and refuses writes into them", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const { companyId } = await seedWorkflowMasterData(app);
    const day = new Date('2027-01-04');
    const request = (employeeId: string) => ({ companyId, employeeId, kind: 'LEAVE', status: 'APPROVED', key: randomUUID(), reason: 'Family', askedAt: day, decidedAt: day }) as const;
    const { employee, type, row } = await asTenant(companyId, async () => {
      const employee = await prisma.employee.create({ data: { companyId, employeeCode: 'E-1', name: 'Probe' } });
      const type = await prisma.hrLeaveType.create({ data: { companyId, kind: 'CASUAL', name: 'Casual leave', shortName: 'Casual' } });
      const row = await prisma.hrRequest.create({ data: request(employee.id) });
      await prisma.hrLeaveRequest.create({ data: { requestId: row.id, companyId, typeId: type.id, firstDay: day, lastDay: day, part: 'WHOLE' } });
      await prisma.hrRequestStep.create({ data: { companyId, requestId: row.id, kind: 'RECORDED', at: day } });
      await prisma.hrLeaveDay.create({ data: { companyId, employeeId: employee.id, date: day, half: 'FIRST', requestId: row.id, typeId: type.id, paid: true } });
      return { employee, type, row };
    });
    const visible = (reader: string) =>
      asTenant(reader, () => Promise.all([
        prisma.hrRequest.count({ where: { id: row.id } }), prisma.hrLeaveRequest.count({ where: { requestId: row.id } }),
        prisma.hrRequestStep.count({ where: { requestId: row.id } }), prisma.hrLeaveDay.count({ where: { requestId: row.id } }),
      ]));
    expect(await visible(companyId)).toEqual([1, 1, 1, 1]);
    expect(await visible(a.companyId)).toEqual([0, 0, 0, 0]);

    const changed = await asTenant(a.companyId, () => Promise.all([
      prisma.hrRequest.updateMany({ where: { id: row.id }, data: { reason: 'from A' } }), prisma.hrLeaveRequest.updateMany({ where: { requestId: row.id }, data: { part: 'FIRST' } }),
      prisma.hrRequestStep.deleteMany({ where: { requestId: row.id } }), prisma.hrLeaveDay.deleteMany({ where: { requestId: row.id } }),
    ]));
    expect(changed.map(({ count }) => count)).toEqual([0, 0, 0, 0]);

    const writes = [
      () => prisma.hrRequest.create({ data: request(employee.id) }),
      () => prisma.hrRequestStep.create({ data: { companyId, requestId: row.id, kind: 'CHANGED', at: day } }),
      () => prisma.hrLeaveRequest.create({ data: { requestId: randomUUID(), companyId, typeId: type.id, firstDay: day, lastDay: day, part: 'WHOLE' } }),
      () => prisma.hrLeaveDay.create({ data: { companyId, employeeId: employee.id, date: day, half: 'SECOND', requestId: row.id, typeId: type.id, paid: true } }),
    ];
    for (const write of writes) await expect(asTenant(a.companyId, async () => await write())).rejects.toThrow(/row-level security/);
  });

  it('lets every company read the rates of the law, and none change them', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    await asTenant(a.companyId, async () => {
      const before = await prisma.hrLawValue.findMany({ orderBy: { id: 'asc' } });
      expect(lawOn(await loadLawValues(prisma), 'LEAVE_EARNED', TAMIL_NADU, new Date('2026-12-25'))).toEqual({ days: 12, afterMonths: 12 });
      const { id, state, key, value, source, checkedOn } = before[0];
      await expect(prisma.hrLawValue.create({ data: { state, key, source, checkedOn, value: value as object, validFrom: new Date('2099-01-01') } })).rejects.toThrow(/row-level security/);
      expect(await prisma.hrLawValue.updateMany({ where: { id }, data: { source: 'from a company' } })).toEqual({ count: 0 });
      expect(await prisma.hrLawValue.deleteMany({ where: { id } })).toEqual({ count: 0 });
      expect(await prisma.hrLawValue.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
    });
  });

  it("hides another company's documents (sales quotations) and refuses updates to them", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const quote = await asTenant(b.companyId, () =>
      prisma.salesQuotationHeader.create({
        data: {
          quoteNumber: `SQ-RLS-${Date.now()}`,
          quoteDate: new Date(),
          customerId: b.customerId,
          shopId: b.shopId,
          totalValue: 10,
        },
        select: { id: true },
      }),
    );

    expect(await asTenant(b.companyId, () => prisma.salesQuotationHeader.count({ where: { id: quote.id } }))).toBe(1);
    expect(await asTenant(a.companyId, () => prisma.salesQuotationHeader.count({ where: { id: quote.id } }))).toBe(0);
    // An update from A matches no rows: RLS hides B's row from A's UPDATE.
    const updated = await asTenant(a.companyId, () =>
      prisma.salesQuotationHeader.updateMany({ where: { id: quote.id }, data: { remarks: 'from A' } }),
    );
    expect(updated.count).toBe(0);
  });

  it("hides another company's notifications and AI settings, and refuses writes into them", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    await asTenant(b.companyId, async () => {
      await prisma.notification.create({ data: { userId: b.user.id, companyId: b.companyId, title: 'rls', message: 'probe', type: 'GOODS_RECEIPT_CREATED', module: 'GOODS_RECEIPT' } });
      await prisma.aiSettings.create({ data: { companyId: b.companyId } });
    });

    expect(await asTenant(b.companyId, () => prisma.notification.count({ where: { userId: b.user.id } }))).toBe(1);
    expect(await asTenant(a.companyId, () => prisma.notification.count({ where: { userId: b.user.id } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.aiSettings.findUnique({ where: { companyId: b.companyId } }))).toBeNull();

    await expect(
      asTenant(a.companyId, () =>
        prisma.notification.create({ data: { userId: b.user.id, companyId: b.companyId, title: 'x', message: 'from A', type: 'GOODS_RECEIPT_CREATED', module: 'GOODS_RECEIPT' } }),
      ),
    ).rejects.toThrow(/row-level security/);
    const updated = await asTenant(a.companyId, () =>
      prisma.notification.updateMany({ where: { userId: b.user.id }, data: { isRead: true } }),
    );
    expect(updated.count).toBe(0);
  });

  it('keeps platform rows (no tenant key) from tenants, and ties shop-less invitations to the inviter', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const tag = `rls-${Date.now()}`;

    // audit_logs: AuditService writes a platform (NULL company) event from inside a tenant's
    // request; the tenant can't read it back, nor read or forge another company's rows.
    await asTenant(a.companyId, () => app.get(AuditService).log({ action: AuditAction.EXPORT_AUDIT, entityType: tag }));
    await expect(
      asTenant(a.companyId, () => prisma.auditLog.create({ data: { action: AuditAction.EXPORT_AUDIT, entityType: tag } })),
    ).rejects.toThrow(/row-level security/);
    await asTenant(b.companyId, () =>
      prisma.auditLog.create({ data: { action: AuditAction.EXPORT_AUDIT, entityType: tag, companyId: b.companyId } }),
    );
    // Services audit from inside their own transaction; the row must still be written.
    await asTenant(b.companyId, () =>
      prisma.$transaction(async () => {
        await app.get(AuditService).log({ action: AuditAction.EXPORT_AUDIT, entityType: tag, companyId: b.companyId });
      }),
    );
    expect(await asTenant(a.companyId, () => prisma.auditLog.count({ where: { entityType: tag } }))).toBe(0);
    expect(await asTenant(b.companyId, () => prisma.auditLog.count({ where: { entityType: tag } }))).toBe(2);
    expect(await TenantContext.runWithSystemAccess(() => prisma.auditLog.count({ where: { entityType: tag } }))).toBe(3);
    await expect(
      asTenant(a.companyId, () =>
        prisma.auditLog.create({ data: { action: AuditAction.EXPORT_AUDIT, entityType: tag, companyId: b.companyId } }),
      ),
    ).rejects.toThrow(/row-level security/);

    // platform_notifications: system access only, even for rows about the tenant itself.
    await TenantContext.runWithSystemAccess(() =>
      prisma.platformNotification.create({
        data: {
          category: PlatformNotificationCategory.SYSTEM,
          severity: PlatformNotificationSeverity.INFO,
          notificationKey: tag,
          title: 'probe',
          message: 'probe',
          companyId: a.companyId,
        },
      }),
    );
    expect(await asTenant(a.companyId, () => prisma.platformNotification.count({ where: { notificationKey: tag } }))).toBe(0);

    // user_invitations: through the shop, or the inviter's shop when there is none.
    const role = await TenantContext.runWithSystemAccess(() => prisma.role.findFirstOrThrow());
    const invite = (shopId: string | null, invitedById: string, email: string) => ({
      email,
      roleId: role.id,
      shopId,
      tokenHash: `${tag}-${email}`,
      invitedById,
      expiresAt: new Date(Date.now() + 3600_000),
    });
    await asTenant(b.companyId, async () => {
      await prisma.userInvitation.create({ data: invite(b.shopId, b.user.id, `${tag}-shop@e2e.local`) });
      await prisma.userInvitation.create({ data: invite(null, b.user.id, `${tag}-noshop@e2e.local`) });
    });
    const invites = (companyId: string) =>
      asTenant(companyId, () => prisma.userInvitation.count({ where: { email: { startsWith: tag } } }));
    expect(await invites(b.companyId)).toBe(2);
    expect(await invites(a.companyId)).toBe(0);
    await expect(
      asTenant(a.companyId, () => prisma.userInvitation.create({ data: invite(null, b.user.id, `${tag}-forged@e2e.local`) })),
    ).rejects.toThrow(/row-level security/);
  });

  it('keeps Google onboarding sessions platform-only, and the payment check still sees them from a tenant request', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const tag = `rls-intent-${Date.now()}`;
    await TenantContext.runWithSystemAccess(() =>
      prisma.signupIntent.create({
        data: {
          plan: SubscriptionPlan.PRO,
          billingCycle: BillingCycle.MONTHLY,
          amountPaise: 39_900,
          pricingVersion: 'test',
          sessionHash: `${tag}-session`,
          stateHash: `${tag}-state`,
          nonceHash: `${tag}-nonce`,
          oauthExpiresAt: new Date(Date.now() + 600_000),
          expiresAt: new Date(Date.now() + 3_600_000),
          companyId: a.companyId,
          orderId: `${tag}-order`,
        },
      }),
    );

    // Not visible to a tenant, not even the company it was for, and not writable.
    expect(await asTenant(a.companyId, () => prisma.signupIntent.count({ where: { orderId: `${tag}-order` } }))).toBe(0);
    await expect(
      asTenant(a.companyId, () =>
        prisma.signupIntent.updateMany({ where: { orderId: `${tag}-order` }, data: { linkAttempts: 99 } }),
      ),
    ).resolves.toEqual({ count: 0 });

    // The billing upgrade route runs as the tenant; it must still refuse an onboarding order.
    const subscriptions = app.get(SubscriptionService);
    expect(await asTenant(a.companyId, () => subscriptions.isOnboardingOrder(`${tag}-order`))).toBe(true);
    expect(await asTenant(a.companyId, () => subscriptions.isOnboardingOrder(`${tag}-other`))).toBe(false);
    expect(await asTenant(a.companyId, () => subscriptions.applyBoundPayment(`${tag}-order`, 'pay_x'))).toBeNull();
  });

  it("follows a row's user: saved report filters and barcode print jobs stay in the user's company", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const tag = `RLS-USER-${Date.now()}`;
    // In B: a saved filter and a print job of B's owner (system access, as test setup).
    const filter = await prisma.reportSavedFilter.create({
      data: { userId: b.user.id, reportType: 'sales', name: tag, filterJson: { from: '2026-01-01' } },
    });
    const job = await prisma.barcodePrintJob.create({
      data: { userId: b.user.id, templateId: '00000000-0000-4000-8000-000000000000', status: tag },
    });

    // B sees its own rows.
    expect(await asTenant(b.companyId, () => prisma.reportSavedFilter.count({ where: { id: filter.id } }))).toBe(1);
    expect(await asTenant(b.companyId, () => prisma.barcodePrintJob.count({ where: { id: job.id } }))).toBe(1);

    // A sees neither, and can't change or delete them.
    expect(await asTenant(a.companyId, () => prisma.reportSavedFilter.count({ where: { name: tag } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.barcodePrintJob.count({ where: { status: tag } }))).toBe(0);
    await expect(
      asTenant(a.companyId, () => prisma.reportSavedFilter.deleteMany({ where: { id: filter.id } })),
    ).resolves.toEqual({ count: 0 });
    await expect(
      asTenant(a.companyId, () => prisma.barcodePrintJob.updateMany({ where: { id: job.id }, data: { status: 'hijacked' } })),
    ).resolves.toEqual({ count: 0 });

    // Nor create rows for B's user.
    await expect(
      asTenant(a.companyId, () =>
        prisma.reportSavedFilter.create({ data: { userId: b.user.id, reportType: 'sales', name: 'forged', filterJson: {} } }),
      ),
    ).rejects.toThrow();
    await expect(
      asTenant(a.companyId, () =>
        prisma.barcodePrintJob.create({ data: { userId: b.user.id, templateId: '00000000-0000-4000-8000-000000000000' } }),
      ),
    ).rejects.toThrow();
    expect((await prisma.barcodePrintJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe(tag);
  });

  it('branding profiles belong to their company: created under RLS, invisible to other companies', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const branding = app.get(BrandingProfileService);
    const owner = (t: typeof a) => ({ ...t.user, companyId: t.companyId, shopId: t.shopId }) as unknown as RequestUser;
    const tag = `RLS-BRAND-${Date.now()}`;

    // The real create paths, inside each tenant's context as a request runs them:
    // the profile is inserted, then the company or shop is pointed at it.
    await asTenant(b.companyId, () => branding.updateCompanyBranding(owner(b), b.companyId, { footerText: tag }));
    await asTenant(b.companyId, () => branding.updateShopBranding(owner(b), b.shopId, { footerText: `${tag}-shop` }));

    const bCompany = await prisma.company.findUniqueOrThrow({ where: { id: b.companyId }, select: { brandingProfileId: true } });
    const bShop = await prisma.shop.findUniqueOrThrow({ where: { id: b.shopId }, select: { brandingProfileId: true } });
    const ids = [bCompany.brandingProfileId!, bShop.brandingProfileId!];
    const rows = await prisma.brandingProfile.findMany({ where: { id: { in: ids } }, select: { companyId: true, footerText: true } });
    expect(rows.map((r) => r.companyId)).toEqual([b.companyId, b.companyId]);

    // B sees both; A sees neither, can't change them, and can't create one for B.
    expect(await asTenant(b.companyId, () => prisma.brandingProfile.count({ where: { id: { in: ids } } }))).toBe(2);
    expect(await asTenant(a.companyId, () => prisma.brandingProfile.count({ where: { id: { in: ids } } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.brandingProfile.count({ where: { footerText: { startsWith: tag } } }))).toBe(0);
    await expect(
      asTenant(a.companyId, () => prisma.brandingProfile.updateMany({ where: { id: { in: ids } }, data: { footerText: 'hijacked' } })),
    ).resolves.toEqual({ count: 0 });
    await expect(
      asTenant(a.companyId, () => prisma.brandingProfile.create({ data: { companyId: b.companyId, footerText: 'forged' } })),
    ).rejects.toThrow();
    // A profile no company points at, with no owner, is system-only.
    const orphan = await prisma.brandingProfile.create({ data: { footerText: `${tag}-orphan` } });
    expect(await asTenant(b.companyId, () => prisma.brandingProfile.count({ where: { id: orphan.id } }))).toBe(0);
  });

  it("email delivery logs belong to the company they were sent for; another company's dedupe never sees them", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const notifications = app.get(EmailNotificationsService);
    const key = { templateId: 'payment_reminder_3', entityType: 'invoice', entityId: randomUUID(), recipient: 'Customer@Example.test' };

    // B's reminder, logged the way PaymentReminderProcessor logs it, inside B's context.
    await asTenant(b.companyId, () => notifications.logDelivery({ ...key, companyId: b.companyId }));
    const row = await prisma.emailDeliveryLog.findFirstOrThrow({ where: { entityId: key.entityId } });
    expect(row.companyId).toBe(b.companyId);

    // B's next run finds it and won't resend; A's dedupe can't see it.
    expect(await asTenant(b.companyId, () => notifications.hasDeliveryLog(key))).toBe(true);
    expect(await asTenant(a.companyId, () => notifications.hasDeliveryLog(key))).toBe(false);
    expect(await asTenant(a.companyId, () => prisma.emailDeliveryLog.count({ where: { entityId: key.entityId } }))).toBe(0);

    // A can't log a delivery as B, or change B's row.
    await expect(
      asTenant(a.companyId, () => notifications.logDelivery({ ...key, entityId: randomUUID(), companyId: b.companyId })),
    ).rejects.toThrow();
    await expect(
      asTenant(a.companyId, () => prisma.emailDeliveryLog.updateMany({ where: { id: row.id }, data: { openCount: 99 } })),
    ).resolves.toEqual({ count: 0 });

    // Platform mail (no company) is system-only: no tenant sees it.
    const platform = await prisma.emailDeliveryLog.create({
      data: { templateId: 'platform_admin_alert', entityType: 'platform', entityId: randomUUID(), recipient: 'ops@example.test' },
    });
    expect(await asTenant(b.companyId, () => prisma.emailDeliveryLog.count({ where: { id: platform.id } }))).toBe(0);
  });

  it("a workspace's blocked addresses are its own: another workspace neither sees them nor can block for it", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const email = `bounced-${randomUUID().slice(0, 8)}@example.test`;
    await asTenant(b.companyId, () => prisma.companyEmailSuppression.create({ data: { companyId: b.companyId, email, reason: 'BOUNCE' } }));
    expect(await asTenant(b.companyId, () => prisma.companyEmailSuppression.count({ where: { email } }))).toBe(1);
    // A sends to the same address freely: B's list is not A's.
    expect(await asTenant(a.companyId, () => prisma.companyEmailSuppression.count({ where: { email } }))).toBe(0);
    await expect(asTenant(a.companyId, () => prisma.companyEmailSuppression.create({ data: { companyId: b.companyId, email: `x-${email}`, reason: 'BOUNCE' } }))).rejects.toThrow();
    // The same address can be blocked by both workspaces, but only once each.
    await asTenant(a.companyId, () => prisma.companyEmailSuppression.create({ data: { companyId: a.companyId, email, reason: 'COMPLAINT' } }));
    await expect(asTenant(a.companyId, () => prisma.companyEmailSuppression.create({ data: { companyId: a.companyId, email, reason: 'BOUNCE' } }))).rejects.toThrow();
  });

  it('system email messages: a workspace sees mail about itself, never platform mail or another workspace\'s', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const about = await prisma.systemEmailMessage.create({ data: { kind: 'notice', recipient: 'owner@b.test', subject: 'Mail resumed', companyId: b.companyId } });
    const platform = await prisma.systemEmailMessage.create({ data: { kind: 'platform', recipient: 'person@x.test', subject: 'Welcome', sensitive: true } });
    expect(await asTenant(b.companyId, () => prisma.systemEmailMessage.count({ where: { id: about.id } }))).toBe(1);
    expect(await asTenant(a.companyId, () => prisma.systemEmailMessage.count({ where: { id: about.id } }))).toBe(0);
    expect(await asTenant(b.companyId, () => prisma.systemEmailMessage.count({ where: { id: platform.id } }))).toBe(0);
    expect(await asTenant(a.companyId, () => prisma.systemEmailMessage.updateMany({ where: { id: about.id }, data: { status: 'FAILED' } }))).toEqual({ count: 0 });
  });

  it('the email log keeps mail that is not about a document, and one email per idempotency key per workspace', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const key = `reminder-${randomUUID()}`;
    const base = { entityType: 'invoice-reminder', documentNumber: '', templateId: 'payment_reminder', recipient: 'c@example.test', payloadJson: { kind: 'prepared' }, subject: 'Reminder', bodyHtml: '<p>x</p>', bodyText: 'x' };
    await asTenant(a.companyId, () => prisma.documentEmailOutbox.create({ data: { ...base, companyId: a.companyId, idempotencyKey: key } }));
    await expect(asTenant(a.companyId, () => prisma.documentEmailOutbox.create({ data: { ...base, companyId: a.companyId, idempotencyKey: key } }))).rejects.toThrow();
    // Another workspace can use the same key; rows without a key never collide.
    await asTenant(b.companyId, () => prisma.documentEmailOutbox.create({ data: { ...base, companyId: b.companyId, idempotencyKey: key } }));
    await asTenant(a.companyId, () => prisma.documentEmailOutbox.create({ data: { ...base, companyId: a.companyId } }));
    await asTenant(a.companyId, () => prisma.documentEmailOutbox.create({ data: { ...base, companyId: a.companyId } }));
    expect(await asTenant(a.companyId, () => prisma.documentEmailOutbox.count({ where: { entityType: 'invoice-reminder' } }))).toBe(3);
    expect(await asTenant(b.companyId, () => prisma.documentEmailOutbox.count({ where: { entityType: 'invoice-reminder' } }))).toBe(1);
  });

});
