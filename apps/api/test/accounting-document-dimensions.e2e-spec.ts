import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Value = { id: string; code: string };
type Dimension = { id: string; name: string };
type Section = { total: string[] };
type ByDimension = { columns: { label: string }[]; income: Section; expense: Section; netProfit: string[] };

/**
 * Accounting dimensions on documents (accounting roadmap 2, slice 10.1b): invoices, credit notes and supplier bills
 * (and each bill line) carry dimension values onto their income and expense lines in the ledger; a credit note takes its
 * invoice's, deferred revenue is recognized with them, and a void reverses them.
 */
describe('Accounting dimensions on documents (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  it('puts invoice, credit note and bill dimensions on their income and expense lines', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);

    const project = ok<Dimension>(await api.post('/api/v1/accounting/dimensions').send({ name: 'Project', requiredOnPnl: true }));
    const p1 = ok<Value>(await api.post(`/api/v1/accounting/dimensions/${project.id}/values`).send({ code: 'P-1', name: 'Fit-out' }));
    const p2 = ok<Value>(await api.post(`/api/v1/accounting/dimensions/${project.id}/values`).send({ code: 'P-2', name: 'Launch' }));
    const old = ok<Value>(await api.post(`/api/v1/accounting/dimensions/${project.id}/values`).send({ code: 'P-0', name: 'Old' }));
    ok(await api.patch(`/api/v1/accounting/dimensions/values/${old.id}`).send({ isActive: false }));
    const department = ok<Dimension>(await api.post('/api/v1/accounting/dimensions').send({ name: 'Department' }));
    const sales = ok<Value>(await api.post(`/api/v1/accounting/dimensions/${department.id}/values`).send({ code: 'S', name: 'Sales' }));

    // An invoice for project P-1, and a credit note on it that takes the invoice's project.
    const invoice = ok<{ id: string; dimensions: Record<string, string> }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, dimensions: { [project.id]: p1.id }, items: [{ description: 'Fit-out works', quantity: 1, unitPrice: 1000, gstRate: 0 }] }),
    );
    expect(invoice.dimensions).toEqual({ [project.id]: p1.id });
    const note = ok<{ dimensions: Record<string, string> }>(
      await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, invoiceId: invoice.id, creditDate: today, reason: 'Price agreed lower', items: [{ description: 'Adjustment', quantity: 1, unitPrice: 200, gstRate: 0 }] }),
    );
    expect(note.dimensions).toEqual({ [project.id]: p1.id });
    // A service for today on another invoice of P-1: its revenue is deferred, then recognized with the project.
    ok(
      await api.post('/api/v1/invoices').send({
        shopId: ctx.shopId,
        customerId: ctx.customerId,
        invoiceDate: today,
        dimensions: { [project.id]: p1.id },
        items: [{ description: 'Site visit', quantity: 1, unitPrice: 300, gstRate: 0, serviceStartDate: today, serviceEndDate: today }],
      }),
    );
    expect(ok<{ posted: number }>(await api.post('/api/v1/accounting/deferred/process').send({})).posted).toBe(1);

    // A bill for project P-2 and department Sales; its second line is P-1's (still Sales). No project is required on it.
    const bill = ok<{ id: string; items: { dimensions: Record<string, string> }[] }>(
      await api.post('/api/v1/supplier-bills').send({
        supplierId: ctx.supplierId,
        shopId: ctx.shopId,
        billDate: today,
        supplierInvoiceNumber: uniqueCode('DIM'),
        dimensions: { [project.id]: p2.id, [department.id]: sales.id },
        items: [
          { description: 'Launch rent', accountId: accounts.office_rent, quantity: 1, unitCost: 400, gstRate: 0 },
          { description: 'Fit-out rent', accountId: accounts.office_rent, quantity: 1, unitCost: 600, gstRate: 0, dimensions: { [project.id]: p1.id } },
        ],
      }),
    );
    expect(bill.items.map((i) => i.dimensions)).toEqual([{}, { [project.id]: p1.id }]);
    ok(await api.post('/api/v1/supplier-bills').send({ supplierId: ctx.supplierId, shopId: ctx.shopId, billDate: today, supplierInvoiceNumber: uniqueCode('DIM'), items: [{ description: 'Untagged', accountId: accounts.office_rent, quantity: 1, unitCost: 50, gstRate: 0 }] }));

    const byDimension = async (dimensionId: string) => ok<ByDimension>(await api.get(`/api/v1/accounting/reports/profit-and-loss-by-dimension?dimensionId=${dimensionId}&from=${today}&to=${today}`));
    let split = await byDimension(project.id);
    expect(split.columns.map((c) => c.label)).toEqual(['P-1 Fit-out', 'P-2 Launch', 'No Project', 'Total']);
    expect(split.netProfit).toEqual(['500.00', '-400.00', '-50.00', '50.00']);
    const byDepartment = await byDimension(department.id);
    expect(byDepartment.expense.total).toEqual(['1000.00', '50.00', '1050.00']);

    // Only income and expense lines carry them: Debtors, Creditors and tax lines do not.
    const taggedAccounts = await TenantContext.runWithSystemAccess(() =>
      prisma.$queryRaw<{ template_key: string | null }[]>`
        SELECT DISTINCT a.template_key FROM gl_entry_dimensions d JOIN gl_entries e ON e.id = d.gl_entry_id JOIN gl_accounts a ON a.id = e.account_id
        WHERE d.company_id = ${ctx.companyId}::uuid ORDER BY 1`,
    );
    expect(taggedAccounts.map((r) => r.template_key)).toEqual(['deferred_revenue', 'office_rent', 'sales', 'sales_returns']);

    // Voiding the bill reverses its lines with the same values: P-2 nets to nothing, so it has no column.
    ok(await api.post(`/api/v1/supplier-bills/${bill.id}/void`).send({ reason: 'Entered twice' }));
    split = await byDimension(project.id);
    expect(split.columns.map((c) => c.label)).toEqual(['P-1 Fit-out', 'No Project', 'Total']);
    expect(split.netProfit).toEqual(['1100.00', '-50.00', '1050.00']);

    // Values are checked: of the dimension named and in use.
    const wrong = await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, dimensions: { [department.id]: p1.id }, items: [{ description: 'X', quantity: 1, unitPrice: 10, gstRate: 0 }] });
    expect(wrong.status).toBe(400);
    expect(messageOf(wrong)).toMatch(/Dimensions: the value given for Department is not one of its values/);
    const inactive = await api.post('/api/v1/supplier-bills').send({
      supplierId: ctx.supplierId,
      shopId: ctx.shopId,
      billDate: today,
      supplierInvoiceNumber: uniqueCode('DIM'),
      items: [{ description: 'Old project', accountId: accounts.office_rent, quantity: 1, unitCost: 10, gstRate: 0, dimensions: { [project.id]: old.id } }],
    });
    expect(inactive.status).toBe(400);
    expect(messageOf(inactive)).toMatch(/Line 1: Project "Old" is no longer in use/);
    const notIds = await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, reason: 'Goodwill', dimensions: { project: 'P-1' }, items: [{ description: 'D', quantity: 1, unitPrice: 5 }] });
    expect(notIds.status).toBe(400);

    // A value used on a document cannot be deleted.
    expect((await api.delete(`/api/v1/accounting/dimensions/values/${p2.id}`)).status).toBe(409);
  });
});
