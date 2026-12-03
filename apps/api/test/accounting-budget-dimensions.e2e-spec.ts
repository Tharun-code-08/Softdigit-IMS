import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type FiscalYear = { id: string; label: string; startDate: string; endDate: string };
type CostCenter = { id: string; code: string; name: string; parentId: string | null };
type Ref = { id: string; code: string; name: string };
type Budget = { id: string; status: string; dimensionValue: (Ref & { dimension: string }) | null };
type Variance = { budgets: { id: string; dimensionValue: (Ref & { dimension: string }) | null; lines: { account: Ref; actualYear: string }[] }[] };

const day = (iso: string) => iso.slice(0, 10);

/**
 * Budgets by dimension (accounting roadmap 2, slice 10.1c): a budget for one dimension value within its cost center is
 * checked against, and reported with, only the ledger lines carrying that value, from journals and supplier bills
 * alike; it lives beside the cost center's own budget, and a value a budget uses cannot be deleted.
 */
describe('Budgets by dimension (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');
  const warningsOf = (res: Response): string[] => (res.headers['x-warnings'] ? (JSON.parse(decodeURIComponent(String(res.headers['x-warnings']))) as string[]) : []);

  it('checks and reports a budget for one project on that project’s lines only, beside the cost center’s own budget', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const fy = ok<FiscalYear[]>(await api.get('/api/v1/accounting/fiscal-years')).find((f) => day(f.startDate) <= today && today <= day(f.endDate))!;
    const main = ok<CostCenter[]>(await api.get('/api/v1/accounting/cost-centers')).find((c) => !c.parentId)!;

    const project = ok<{ id: string }>(await api.post('/api/v1/accounting/dimensions').send({ name: 'Project' }));
    const value = async (code: string, name: string) => ok<Ref>(await api.post(`/api/v1/accounting/dimensions/${project.id}/values`).send({ code, name }));
    const p1 = await value('P-1', 'Fit-out');
    const p2 = await value('P-2', 'Launch');
    const old = await value('P-0', 'Old');
    ok(await api.patch(`/api/v1/accounting/dimensions/values/${old.id}`).send({ isActive: false }));

    const rentBudget = (amount: number, dimensionValueId?: string | null) => ({
      fiscalYearId: fy.id,
      costCenterId: main.id,
      ...(dimensionValueId === undefined ? {} : { dimensionValueId }),
      annualAction: 'STOP',
      monthlyAction: 'IGNORE',
      accounts: [{ accountId: accounts.office_rent, amount }],
    });
    /** A journal of `amount` to Office Rent for the shop, tagged with `valueId` when given, against Cash, submitted. */
    const journal = async (amount: number, valueId?: string, approverId?: string) => {
      const draft = ok<{ id: string }>(
        await api.post('/api/v1/accounting/journal-entries').send({
          remarks: 'Budget by project',
          lines: [
            { accountId: accounts.office_rent, debit: amount, shopId: ctx.shopId, ...(valueId ? { dimensions: { [project.id]: valueId } } : {}) },
            { accountId: accounts.cash, credit: amount },
          ],
        }),
      );
      return api.post(`/api/v1/accounting/journal-entries/${draft.id}/submit`).send(approverId ? { approverId } : {});
    };

    // P-1's rent: 1,000 for the year, stopped there. The company's rent as a whole: 100,000.
    const forP1 = ok<Budget>(await api.post('/api/v1/accounting/budgets').send(rentBudget(1000, p1.id)));
    expect(forP1.dimensionValue).toEqual({ id: p1.id, code: 'P-1', name: 'Fit-out', dimension: 'Project' });
    const whole = ok<Budget>(await api.post('/api/v1/accounting/budgets').send(rentBudget(100000)));
    expect(whole.dimensionValue).toBeNull();

    // One live budget per cost center, value and year; a value not in use, or not the company's, is refused.
    const twice = await api.post('/api/v1/accounting/budgets').send(rentBudget(500, p1.id));
    expect(twice.status).toBe(409);
    expect(messageOf(twice)).toContain(`${main.name} already has a budget for Project P-1 Fit-out in ${fy.label}`);
    const stopped = await api.post('/api/v1/accounting/budgets').send(rentBudget(500, old.id));
    expect(stopped.status).toBe(400);
    expect(messageOf(stopped)).toContain('Project P-0 is not in use');
    const unknown = await api.post('/api/v1/accounting/budgets').send(rentBudget(500, '00000000-0000-4000-8000-000000000000'));
    expect(unknown.status).toBe(400);
    expect(messageOf(unknown)).toContain('Dimension value not found');

    ok(await api.post(`/api/v1/accounting/budgets/${forP1.id}/activate`).send({}));
    ok(await api.post(`/api/v1/accounting/budgets/${whole.id}/activate`).send({}));

    // Rent for P-2, and rent with no project, are not P-1's: they post.
    expect((await journal(5000, p2.id)).status).toBe(201);
    expect((await journal(300)).status).toBe(201);
    // P-1 up to its budget posts; past it is refused, naming the project.
    expect((await journal(800, p1.id)).status).toBe(201);
    const over = await journal(300, p1.id);
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('BUDGET_EXCEEDED');
    expect(messageOf(over)).toContain(`5202 Office Rent at ${main.name} for Project P-1 Fit-out: the budget for ${fy.label} is 1000.00; this takes it to 1100.00, 100.00 over`);
    expect(over.body.error.details.breaches[0].dimensionValue).toEqual({ id: p1.id, code: 'P-1', name: 'Fit-out', dimension: 'Project' });

    // A supplier bill line for P-1 is checked the same way; one for P-2 on the same bill account goes through.
    const bill = (valueId: string) =>
      api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        billDate: today,
        supplierInvoiceNumber: uniqueCode('BD'),
        items: [{ description: 'Site rent', accountId: accounts.office_rent, quantity: 1, unitCost: 250, gstRate: 0, dimensions: { [project.id]: valueId } }],
      });
    const refusedBill = await bill(p1.id);
    expect(refusedBill.status).toBe(409);
    expect(messageOf(refusedBill)).toContain('for Project P-1 Fit-out');
    expect((await bill(p2.id)).status).toBe(201);

    // The variance: P-1's budget counts P-1's 800; the company's counts all 6,350. Filtered, only P-1's.
    const variance = ok<Variance>(await api.get('/api/v1/accounting/budgets/variance').query({ fiscalYearId: fy.id }));
    expect(variance.budgets.map((b) => [b.dimensionValue?.code ?? null, b.lines[0].actualYear])).toEqual([
      [null, '6350.00'],
      ['P-1', '800.00'],
    ]);
    const onlyP1 = ok<Variance>(await api.get('/api/v1/accounting/budgets/variance').query({ fiscalYearId: fy.id, dimensionValueId: p1.id }));
    expect(onlyP1.budgets.map((b) => b.id)).toEqual([forP1.id]);
    const csv = await api.get('/api/v1/accounting/budgets/variance/csv').query({ fiscalYearId: fy.id });
    expect(csv.text.split('\n')[0]).toContain('"Cost center","Account code","Account","Budget for the year"');
    expect(csv.text).toContain(`"${main.code} ${main.name}, only Project P-1 Fit-out","5202"`);

    // An active budget keeps its value: a change leaving it out keeps it; moving it to P-2 is refused.
    const revised = ok<Budget>(await api.patch(`/api/v1/accounting/budgets/${forP1.id}`).send(rentBudget(1200)));
    expect(revised.dimensionValue?.id).toBe(p1.id);
    expect((await journal(150, p1.id)).status).toBe(201);
    const moved = await api.patch(`/api/v1/accounting/budgets/${forP1.id}`).send(rentBudget(1200, p2.id));
    expect(moved.status).toBe(400);
    expect(messageOf(moved)).toContain('keeps its fiscal year, cost center and dimension value');

    // A journal sent for approval is warned about P-1's budget ahead (posting is checked on approval), and only when
    // it is for P-1.
    const approver = await TenantContext.runWithSystemAccess(async () => {
      const prisma = app.get(PrismaService);
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ACCOUNTANT } });
      const passwordHash = await bcrypt.hash('E2eApprover@123', 4);
      return prisma.user.create({ data: { name: 'Approver', email: `bd-approver-${Date.now()}@e2e.local`, passwordHash, roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    ok(await api.patch('/api/v1/accounting/settings').send({ journalApprovalThreshold: 10000 }));
    const aheadP1 = await journal(20000, p1.id, approver.id);
    expect(aheadP1.status).toBe(201);
    expect(warningsOf(aheadP1)).toEqual([expect.stringContaining(`When approved, this goes over budget: 5202 Office Rent at ${main.name} for Project P-1 Fit-out`)]);
    const aheadP2 = await journal(20000, p2.id, approver.id);
    expect(aheadP2.status).toBe(201);
    expect(warningsOf(aheadP2)).toEqual([]);

    // Cancelled, P-1 is free for another budget.
    ok(await api.post(`/api/v1/accounting/budgets/${forP1.id}/cancel`).send({ reason: 'Re-planned' }));
    ok(await api.post('/api/v1/accounting/budgets').send(rentBudget(2000, p1.id)));

    // A value (or dimension) used only by a budget still cannot be deleted.
    const department = ok<{ id: string }>(await api.post('/api/v1/accounting/dimensions').send({ name: 'Department' }));
    const sales = ok<Ref>(await api.post(`/api/v1/accounting/dimensions/${department.id}/values`).send({ code: 'S', name: 'Sales' }));
    ok(await api.post('/api/v1/accounting/budgets').send(rentBudget(10, sales.id)));
    const deleteValue = await api.delete(`/api/v1/accounting/dimensions/values/${sales.id}`);
    expect(deleteValue.status).toBe(409);
    expect(deleteValue.body.error.code).toBe('DIMENSION_VALUE_IN_USE');
    const deleteDimension = await api.delete(`/api/v1/accounting/dimensions/${department.id}`);
    expect(deleteDimension.status).toBe(409);
    expect(deleteDimension.body.error.code).toBe('DIMENSION_IN_USE');
  });
});
