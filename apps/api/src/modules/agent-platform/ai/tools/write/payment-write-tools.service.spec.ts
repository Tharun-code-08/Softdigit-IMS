import { Prisma } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { amountText, methodCode, PaymentWriteToolsService, RECORD_PAYMENT, RECORD_SUPPLIER_PAYMENT } from './payment-write-tools.service';
import { partnerChanges } from './partner-update-tools.service';

const user = { id: 'u1', companyId: 'c1', permissions: ['billing:write'] } as unknown as RequestUser;
const ctx: AgentToolContext = { user, companyId: 'c1', conversationId: 'conv-1' };
const D = (n: number) => new Prisma.Decimal(n);

function harness(opts: { plan?: string; used?: number } = {}) {
  const registry = new ToolRegistry();
  const executor = { registerRunner: jest.fn() };
  const tasks = { createDraft: jest.fn(async (input: Record<string, unknown>) => ({ taskNumber: 5, status: 'WAITING_APPROVAL', summary: input.summary, payload: input.payload })) };
  const invoices = { list: jest.fn().mockResolvedValue({ data: [] }) };
  const bills = { list: jest.fn().mockResolvedValue({ data: [] }) };
  const payments = { create: jest.fn().mockResolvedValue({ id: 'p1', receiptNumber: 'RCPT-1', amount: D(400), invoice: { invoiceNumber: 'INV-1', currency: 'INR' } }) };
  const supplierPayments = { create: jest.fn().mockResolvedValue({ id: 'sp1' }) };
  const subscriptions = { currentPlan: jest.fn().mockResolvedValue(opts.plan ?? 'PRO'), trialDocumentCount: jest.fn().mockResolvedValue(opts.used ?? 0) };
  const service = new PaymentWriteToolsService(registry, executor as never, tasks as never, invoices as never, bills as never, payments as never, supplierPayments as never, subscriptions as never);
  service.onModuleInit();
  const runners = Object.fromEntries(executor.registerRunner.mock.calls.map((c) => [c[0].name, c[0]]));
  return { registry, tasks, invoices, bills, payments, supplierPayments, runners };
}

const invoice = (over: Record<string, unknown> = {}) => ({ id: 'i1', invoiceNumber: 'INV-1', status: 'ISSUED', totalValue: D(1000), paidValue: D(250), creditedValue: D(0), currency: 'INR', customer: { customerName: 'Ravi' }, ...over });
const bill = (over: Record<string, unknown> = {}) => ({ id: 'b1', billNumber: 'BILL-1', supplierInvoiceNumber: 'S-77', status: 'ISSUED', totalValue: D(500), paidValue: D(0), debitedValue: D(0), tdsAmount: D(0), currency: 'INR', supplier: { supplierName: 'Acme' }, ...over });

describe('payment write tools (AI-4)', () => {
  it('are money tools: step-up, any of the REST route’s permissions', () => {
    const { registry } = harness();
    for (const [id, requiredModule] of [[RECORD_PAYMENT, 'payments'], [RECORD_SUPPLIER_PAYMENT, 'supplier-payments']] as const) {
      const tool = registry.get(id)!;
      expect(tool.stepUp).toBe(true);
      expect(tool.requiredModule).toBe(requiredModule);
      expect(ToolRegistry.missingPermission(user, tool)).toBeNull();
      expect(ToolRegistry.missingPermission({ ...user, permissions: ['shop:read'] } as RequestUser, tool)).toBe('shop:write or billing:write');
    }
  });

  it('drafts the full amount still owed by default, with its own idempotency key', async () => {
    const h = harness();
    h.invoices.list.mockResolvedValue({ data: [invoice()] });
    const out = (await h.registry.get(RECORD_PAYMENT)!.handler(ctx, { invoice_number: 'inv-1', method: 'phonepe' })) as { summary: string };
    expect(out.summary).toContain('Amount received: ₹750');
    expect(out.summary).toContain('Still owed after this: ₹0 (paid in full)');
    expect(out.summary).toContain('Method: UPI');
    const payload = h.tasks.createDraft.mock.calls[0][0].payload as Record<string, unknown>;
    expect(payload).toMatchObject({ invoiceId: 'i1', amount: 750, method: 'UPI' });
    expect(payload.idempotencyKey).toMatch(/^ai-pay-/);
  });

  it('finds an invoice numbered by digits alone among the bills of customers with those digits in their phone', async () => {
    const h = harness();
    const others = Array.from({ length: 30 }, (_, i) => invoice({ id: `other-${i}`, invoiceNumber: String(2000 + i) }));
    h.invoices.list.mockImplementation(async (_user: unknown, query: { take: number }) => ({ data: [...others, invoice({ invoiceNumber: '1024' })].slice(0, query.take) }));
    await h.registry.get(RECORD_PAYMENT)!.handler(ctx, { invoice_number: '1024' });
    expect(h.tasks.createDraft.mock.calls[0][0].payload).toMatchObject({ invoiceId: 'i1' });
  });

  it('asks instead of drafting for an overpayment, a void or paid invoice, or an unknown number', async () => {
    const h = harness();
    const run = (input: Record<string, unknown>) => h.registry.get(RECORD_PAYMENT)!.handler(ctx, input) as Promise<{ clarify?: string }>;
    h.invoices.list.mockResolvedValue({ data: [invoice()] });
    expect((await run({ invoice_number: 'INV-1', amount: 800 })).clarify).toContain('Only ₹750 is still owed');
    expect((await run({ invoice_number: 'INV-1', amount: -5 })).clarify).toContain('above zero');
    h.invoices.list.mockResolvedValue({ data: [invoice({ status: 'VOID' })] });
    expect((await run({ invoice_number: 'INV-1' })).clarify).toContain('is void');
    h.invoices.list.mockResolvedValue({ data: [invoice({ paidValue: D(1000) })] });
    expect((await run({ invoice_number: 'INV-1' })).clarify).toContain('already fully paid');
    h.invoices.list.mockResolvedValue({ data: [invoice({ invoiceNumber: 'INV-10' })] });
    expect((await run({ invoice_number: 'INV-1' })).clarify).toContain('No invoice numbered');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('finds a bill by the supplier’s own invoice number, and asks when two bills match', async () => {
    const h = harness();
    h.bills.list.mockResolvedValue({ data: [bill({ tdsAmount: D(50) })] });
    const out = (await h.registry.get(RECORD_SUPPLIER_PAYMENT)!.handler(ctx, { bill_number: 's-77', amount: '200' })) as { summary: string };
    expect(out.summary).toContain('Bill: BILL-1 (their invoice S-77), Acme');
    expect(out.summary).toContain('Still owed after this: ₹250');
    h.bills.list.mockResolvedValue({ data: [bill(), bill({ id: 'b2', billNumber: 'BILL-2', supplier: { supplierName: 'Beta' } })] });
    expect(((await h.registry.get(RECORD_SUPPLIER_PAYMENT)!.handler(ctx, { bill_number: 'S-77' })) as { clarify: string }).clarify).toContain('matches 2 bills');
  });

  it('runs through the payments service, inside the trial’s payment cap', async () => {
    const h = harness();
    const payload = { invoiceId: '0b6f5c38-6b4f-4f63-9b39-2d7cfb4bca10', amount: 400, idempotencyKey: 'ai-pay-1' };
    await h.runners[RECORD_PAYMENT].run(user, payload);
    expect(h.payments.create).toHaveBeenCalledWith(user, expect.objectContaining({ amount: 400, idempotencyKey: 'ai-pay-1' }));
    expect(h.runners[RECORD_PAYMENT].describe(await h.payments.create.mock.results[0].value)).toBe('✅ Payment of ₹400 recorded on invoice INV-1 (receipt RCPT-1).');

    const trial = harness({ plan: 'TRIAL', used: 100 });
    await expect(trial.runners[RECORD_PAYMENT].run(user, payload)).rejects.toThrow('The trial allows up to 100 payments');
    expect(trial.payments.create).not.toHaveBeenCalled();
  });
});

describe('helpers', () => {
  it.each([
    ['upi', 'UPI'],
    ['Bank transfer', 'BANK_TRANSFER'],
    ['gpay', 'UPI'],
    ['chq', 'CHEQUE'],
    ['credit card', 'CARD'],
    ['barter', null],
    ['', null],
  ])('methodCode(%s)', (raw, code) => expect(methodCode(raw)).toBe(code));

  it('formats amounts in the document’s currency', () => {
    expect(amountText(D(1234.5))).toBe('₹1,234.50');
    expect(amountText(100000, 'INR')).toBe('₹1,00,000');
    expect(amountText(D(99.99), 'USD')).toBe('USD 99.99');
  });

  it('lists only the fields that change, old → new', () => {
    const fields = { phone: ['phone', 'Phone'], city: ['city', 'City'], new_name: ['customerName', 'Name'] } as Record<string, [string, string]>;
    expect(partnerChanges({ phone: '111', city: 'Chennai', customerName: 'Ravi' }, { phone: '222', city: ' chennai ', new_name: '' }, fields)).toEqual({ changes: { phone: '222' }, lines: ['Phone: 111 → 222'] });
    expect(partnerChanges({}, { city: 'Madurai' }, fields)).toEqual({ changes: { city: 'Madurai' }, lines: ['City: Madurai'] });
  });
});
