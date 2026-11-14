import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Allocation = { id: string; documentId: string; documentNumber: string; amount: string; reversed: boolean; reversesAllocationId: string | null };
type Entry = { id: string; entryNumber: string; status: string; amount: string; allocated: string; unallocated: string; voucherId: string | null; approvalId: string | null; allocations: Allocation[] };
type Invoice = { id: string; status: string; paidValue: string };
type HealthRun = { status: string; checks: { key: string; ok: boolean }[] };

/**
 * Payment entries (accounting roadmap slice 3.1): money received or paid posts
 * once and is allocated to invoices or bills now or later; unallocated money is
 * an advance; allocations can be unreconciled; an entry is cancelled only once
 * nothing is allocated; large entries wait for someone else's approval. The
 * ledger, the documents and the customer statement stay in agreement.
 */
describe('Payment entries (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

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

  const PASSWORD = 'E2eUser@123';
  async function addAccountant(ctx: WorkflowContext) {
    const user = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ACCOUNTANT } });
      return prisma.user.create({
        data: { name: 'Accountant', email: `pe-acct-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return { user, api: authed(app, (await login(app, user.email, PASSWORD)).accessToken) };
  }

  it('allocates, reconciles, unreconciles, cancels and approves, keeping the books and documents in step', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const { accounts } = await activateBooks(app, ctx);
    const invoice = async (total: number) => ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: total, invoiceDate: today }));
    const reread = async (id: string) => ok<Invoice>(await api.get(`/api/v1/invoices/${id}`));
    const inv1 = await invoice(100);
    const inv2 = await invoice(60);

    // 200 received in cash: 100 settles invoice 1, 50 goes on invoice 2, 50 is an advance.
    const received = ok<Entry>(
      await api.post('/api/v1/accounting/payment-entries').send({
        paymentType: 'RECEIVE',
        partyId: ctx.customerId,
        method: 'Cash',
        amount: 200,
        postingDate: today,
        allocations: [
          { documentType: 'INVOICE', documentId: inv1.id, amount: 100 },
          { documentType: 'INVOICE', documentId: inv2.id, amount: 50 },
        ],
      }),
    );
    expect(received).toMatchObject({ status: 'SUBMITTED', amount: '200.00', allocated: '150.00', unallocated: '50.00' });
    expect(received.entryNumber).toMatch(/^PE/);
    expect(received.voucherId).toBeTruthy();
    expect((await reread(inv1.id)).status).toBe('PAID');
    expect(await reread(inv2.id)).toMatchObject({ status: 'PARTIALLY_PAID' });
    // The whole 200 is in Cash; the customer's Debtors line is 160 owed less 200 received.
    expect(await accountBalance(app, ctx.companyId, accounts.cash)).toBe('200.00');
    expect(await accountBalance(app, ctx.companyId, accounts.debtors)).toBe('-40.00');
    // Each allocation wrote the receipt the invoice screens read, linked to the entry.
    const receipts = await TenantContext.runWithSystemAccess(() => prisma.paymentReceipt.findMany({ where: { paymentEntryId: received.id } }));
    expect(receipts.map((r) => Number(r.amount)).sort((a, b) => a - b)).toEqual([50, 100]);

    // Reconcile part of the advance later; more than is left is refused.
    const reconciled = ok<Entry>(await api.post(`/api/v1/accounting/payment-entries/${received.id}/allocations`).send({ allocations: [{ documentType: 'INVOICE', documentId: inv2.id, amount: 10 }] }));
    expect(reconciled.unallocated).toBe('40.00');
    expect((await reread(inv2.id)).status).toBe('PAID');
    const inv3 = await invoice(500);
    expect((await api.post(`/api/v1/accounting/payment-entries/${received.id}/allocations`).send({ allocations: [{ documentType: 'INVOICE', documentId: inv3.id, amount: 41 }] })).status).toBe(400);

    // Unreconcile invoice 1: owed again, the money is free again, the receipt is kept but reversed.
    const first = received.allocations.find((a) => a.documentId === inv1.id)!;
    const undone = ok<Entry>(await api.post(`/api/v1/accounting/payment-entries/${received.id}/allocations/${first.id}/unreconcile`).send({ reason: 'Wrong invoice' }));
    expect(undone.unallocated).toBe('140.00');
    expect(undone.allocations.find((a) => a.id === first.id)?.reversed).toBe(true);
    expect(await reread(inv1.id)).toMatchObject({ status: 'ISSUED' });
    const reversedReceipt = await TenantContext.runWithSystemAccess(() => prisma.paymentReceipt.findFirst({ where: { paymentEntryId: received.id, invoiceId: inv1.id } }));
    expect(reversedReceipt?.reversedAt).toBeTruthy();
    expect((await api.post(`/api/v1/accounting/payment-entries/${received.id}/allocations/${first.id}/unreconcile`).send({ reason: 'again' })).status).toBe(409);
    // The ledger did not move: allocations settle documents, not accounts.
    expect(await accountBalance(app, ctx.companyId, accounts.cash)).toBe('200.00');

    // Cancelling is refused while anything is allocated.
    expect((await api.post(`/api/v1/accounting/payment-entries/${received.id}/cancel`).send({ reason: 'test' })).status).toBe(409);

    // The customer statement counts the entry once, whole: 660 invoiced less 200 received.
    const statement = ok<{ closingBalance: number; entries: { reference: string; credit: number }[] }>(await api.get(`/api/v1/statements/customers/${ctx.customerId}`));
    expect(statement.closingBalance).toBeCloseTo(460, 2);
    expect(statement.entries.filter((e) => e.credit > 0).map((e) => e.reference)).toEqual([received.entryNumber]);

    // Paying a supplier: the bill from a goods receipt, paid from the bank through an entry.
    const supplier = await TenantContext.runWithSystemAccess(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: supplier.supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 30 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const bill = ok<{ id: string }>(await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send({ supplierId: ctx.supplierId, billDate: today }));
    const paid = ok<Entry>(
      await api.post('/api/v1/accounting/payment-entries').send({
        paymentType: 'PAY',
        partyId: ctx.supplierId,
        shopId: ctx.shopId,
        method: 'Bank transfer',
        amount: 300,
        allocations: [{ documentType: 'SUPPLIER_BILL', documentId: bill.id, amount: 300 }],
      }),
    );
    expect(paid).toMatchObject({ status: 'SUBMITTED', unallocated: '0.00' });
    const paidBill = await TenantContext.runWithSystemAccess(() => prisma.supplierBillHeader.findUniqueOrThrow({ where: { id: bill.id } }));
    expect(paidBill.status).toBe('PAID');
    expect(await accountBalance(app, ctx.companyId, accounts.creditors)).toBe('0.00');
    // Its supplier payment row is undone on the entry, not through the old reversal.
    const spay = await TenantContext.runWithSystemAccess(() => prisma.supplierPayment.findFirstOrThrow({ where: { paymentEntryId: paid.id } }));
    expect((await api.post(`/api/v1/supplier-payments/${spay.id}/reverse`).send({ reason: 'test' })).status).toBe(409);

    // An advance with nothing allocated can be cancelled: its voucher is reversed.
    const advance = ok<Entry>(await api.post('/api/v1/accounting/payment-entries').send({ paymentType: 'RECEIVE', partyId: ctx.customerId, method: 'Cash', amount: 25 }));
    expect(await accountBalance(app, ctx.companyId, accounts.cash)).toBe('225.00');
    const cancelled = ok<Entry>(await api.post(`/api/v1/accounting/payment-entries/${advance.id}/cancel`).send({ reason: 'Entered twice' }));
    expect(cancelled.status).toBe('CANCELLED');
    expect(await accountBalance(app, ctx.companyId, accounts.cash)).toBe('200.00');

    // At or above the threshold, someone else with accounting:approve must approve before anything posts.
    await api.patch('/api/v1/accounting/settings').send({ paymentApprovalThreshold: 1000 }).expect(200);
    const big = { paymentType: 'RECEIVE', partyId: ctx.customerId, method: 'Cheque', amount: 1500, allocations: [{ documentType: 'INVOICE', documentId: inv3.id, amount: 500 }] };
    expect((await api.post('/api/v1/accounting/payment-entries').send(big)).status).toBe(400);
    const accountant = await addAccountant(ctx);
    const pending = ok<Entry>(await api.post('/api/v1/accounting/payment-entries').send({ ...big, approverId: accountant.user.id }));
    expect(pending).toMatchObject({ status: 'PENDING_APPROVAL', voucherId: null, unallocated: '0.00' });
    expect((await reread(inv3.id)).status).toBe('ISSUED');
    await accountant.api.post(`/api/v1/approvals/${pending.approvalId}/approve`).send({}).expect(200);
    const approved = ok<Entry>(await api.get(`/api/v1/accounting/payment-entries/${pending.id}`));
    expect(approved).toMatchObject({ status: 'SUBMITTED', allocated: '500.00', unallocated: '1000.00' });
    expect(approved.voucherId).toBeTruthy();
    expect((await reread(inv3.id)).status).toBe('PAID');

    // What the customer has open: invoice 1 again, and the two entries with money left.
    const open = ok<{ documents: { documentId: string; open: string }[]; advances: { id: string; unallocated: string }[] }>(
      await api.get('/api/v1/accounting/payment-entries/outstanding').query({ paymentType: 'RECEIVE', partyId: ctx.customerId }),
    );
    expect(open.documents).toEqual([expect.objectContaining({ documentId: inv1.id, open: '100.00' })]);
    expect(open.advances.map((a) => [a.id, a.unallocated]).sort()).toEqual([[received.id, '140.00'], [pending.id, '1000.00']].sort());

    // The ledger health check agrees: customer advances count against open invoices.
    const health = ok<HealthRun>(await api.post('/api/v1/accounting/health/run'));
    expect(health.checks.filter((c) => !c.ok).map((c) => c.key)).toEqual([]);

    // Allocations are history: the database refuses to change one.
    await expect(
      TenantContext.runWithSystemAccess(() => prisma.paymentEntryAllocation.updateMany({ where: { paymentEntryId: received.id }, data: { reason: 'edited' } })),
    ).rejects.toThrow(/cannot be changed/);
  });
});
