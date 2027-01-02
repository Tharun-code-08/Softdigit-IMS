import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { PreCommitTaskStepError } from '../../../tasks/task-executor.service';
import { OwedBillsService, amountText } from '../owed-bills.service';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { methodCode, PaymentWriteToolsService, RECORD_PAYMENT, RECORD_SUPPLIER_PAYMENT } from './payment-write-tools.service';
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
  const parties = {
    customer: jest.fn(async (_user: unknown, said: string) => (/ravi/i.test(said) ? { id: 'c-ravi', customerName: 'Ravi', customerCode: 'C1', shopId: 's1' } : { clarify: `No customer is named "${said}".` })),
    supplier: jest.fn(async (_user: unknown, said: string) => (/acme/i.test(said) ? { id: 's-acme', supplierName: 'Acme', supplierCode: 'S1' } : null)),
  };
  const prisma = { shop: { findMany: jest.fn().mockResolvedValue([{ id: 's1', shopName: 'Main Store' }, { id: 's2', shopName: 'Town Store' }]) }, tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ accountingCurrency: 'INR' }) } };
  const payments = { list: jest.fn().mockResolvedValue({ data: [] }), create: jest.fn().mockResolvedValue({ id: 'p1', receiptNumber: 'RCPT-1', amount: D(400), invoice: { invoiceNumber: 'INV-1', currency: 'INR' } }) };
  const supplierPayments = { list: jest.fn().mockResolvedValue({ data: [] }), create: jest.fn().mockResolvedValue({ id: 'sp1' }) };
  const subscriptions = { currentPlan: jest.fn().mockResolvedValue(opts.plan ?? 'PRO'), trialDocumentCount: jest.fn().mockResolvedValue(opts.used ?? 0) };
  const service = new PaymentWriteToolsService(registry, executor as never, tasks as never, new OwedBillsService(prisma as never, invoices as never, bills as never, parties as never), payments as never, supplierPayments as never, subscriptions as never);
  service.onModuleInit();
  const runners = Object.fromEntries(executor.registerRunner.mock.calls.map((c) => [c[0].name, c[0]]));
  const draft = (id: string, input: Record<string, unknown>, said?: AgentToolContext['said']) => registry.get(id)!.handler({ ...ctx, said }, input) as Promise<{ summary?: string; clarify?: string }>;
  const payloadOf = () => tasks.createDraft.mock.calls[0]![0].payload as Record<string, unknown>;
  return { registry, tasks, invoices, bills, payments, supplierPayments, parties, runners, draft, payloadOf };
}

const invoice = (over: Record<string, unknown> = {}) => ({ id: 'i1', invoiceNumber: 'INV-1', shopId: 's1', customerId: 'c-ravi', walkInName: null, invoiceDate: new Date('2026-12-01'), dueDate: null, fxRateUsed: null, status: 'ISSUED', totalValue: D(1000), paidValue: D(250), creditedValue: D(0), currency: 'INR', customer: { customerName: 'Ravi' }, ...over });
const bill = (over: Record<string, unknown> = {}) => ({ id: 'b1', billNumber: 'BILL-1', shopId: 's1', supplierId: 's-acme', billDate: new Date('2026-12-01'), dueDate: null, fxRateUsed: null, supplierInvoiceNumber: 'S-77', status: 'ISSUED', totalValue: D(500), paidValue: D(0), debitedValue: D(0), tdsAmount: D(0), currency: 'INR', supplier: { supplierName: 'Acme' }, ...over });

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

  it('asks when two shops have an invoice with one number, and never takes the first', async () => {
    const h = harness();
    h.invoices.list.mockResolvedValue({ data: [invoice(), invoice({ id: 'i2', shopId: 's2', customerId: 'c-asha', customer: { customerName: 'Asha' } })] });
    const asked = await h.draft(RECORD_PAYMENT, { invoice_number: 'INV-1', amount: 100 });
    expect(asked.clarify).toMatch(/matches 2 bills.*Ravi.*Main Store.*Asha.*Town Store/);
    expect(asked).toMatchObject({ candidates: [{ id: 'i1', number: 'INV-1' }, { id: 'i2', number: 'INV-1' }] });
    await h.draft(RECORD_PAYMENT, { invoice_number: 'INV-1', customer: 'Ravi', amount: 100 });
    expect(h.payloadOf()).toMatchObject({ invoiceId: 'i1', shopId: 's1' });
  });

  it('finds the invoice of a customer by the amount, and asks when none fits for sure', async () => {
    const h = harness();
    h.invoices.list.mockResolvedValue({ data: [invoice(), invoice({ id: 'i2', invoiceNumber: 'INV-2', paidValue: D(0), creditedValue: D(600) })] });
    expect((await h.draft(RECORD_PAYMENT, { customer: 'Ravi', amount: 400, method: 'upi', paid_on: '2025-12-18' })).summary).toMatch(/INV-2 \(Ravi\)[\s\S]*Paid on: 18 December 2025/);
    // A shop where their role may not record payments is left out, as on the page.
    expect(h.invoices.list).toHaveBeenCalledWith({ ...user, routePermissions: { all: [], any: ['shop:write', 'billing:write'] } }, { customer_id: 'c-ravi', unpaid: true, take: 100 });
    expect(h.payloadOf()).toMatchObject({ invoiceId: 'i2', amount: 400, receiptDate: '2025-12-18' });
    h.tasks.createDraft.mockClear();
    expect((await h.draft(RECORD_PAYMENT, { customer: 'Ravi', amount: 300 })).clarify).toMatch(/several unpaid bills: INV-1 .*₹750 open.*INV-2 .*₹400 open/);
    expect((await h.draft(RECORD_PAYMENT, { customer: 'Ravi', amount: 1150 })).clarify).toContain('bill by bill');
    expect((await h.draft(RECORD_PAYMENT, { customer: 'Ravi' })).clarify).toContain('how much was paid by Ravi');
    expect((await h.draft(RECORD_PAYMENT, { customer: 'Nobody', amount: 5 })).clarify).toContain('No customer is named');
    expect((await h.draft(RECORD_PAYMENT, { amount: 5 })).clarify).toContain('which invoice');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('asks for the number when a customer has more unpaid invoices than are read at once', async () => {
    const h = harness();
    h.invoices.list.mockResolvedValue({ data: Array.from({ length: 100 }, (_, i) => invoice({ id: `i${i}`, invoiceNumber: `INV-${i}`, totalValue: D(1000 + i) })) });
    expect((await h.draft(RECORD_PAYMENT, { customer: 'Ravi', amount: 750 })).clarify).toContain('100 unpaid bills or more');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('never goes on to the amount when the number on the paper is another customer’s, or is not found', async () => {
    const h = harness();
    h.invoices.list.mockResolvedValue({ data: [invoice({ customerId: 'c-asha', customer: { customerName: 'Asha' } })] });
    expect((await h.draft(RECORD_PAYMENT, { invoice_number: 'INV-1', customer: 'Ravi', amount: 750 })).clarify).toMatch(/INV-1 is a bill of Asha, not of Ravi/);
    expect((await h.draft(RECORD_PAYMENT, { invoice_number: 'INV-9', customer: 'Ravi', amount: 750 })).clarify).toContain('No invoice numbered "INV-9"');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('takes no day to come and no number of a card', async () => {
    const h = harness();
    h.invoices.list.mockResolvedValue({ data: [invoice()] });
    expect((await h.draft(RECORD_PAYMENT, { invoice_number: 'INV-1', paid_on: '2999-01-01' })).clarify).toContain('still to come');
    expect((await h.draft(RECORD_PAYMENT, { invoice_number: 'INV-1', paid_on: 'soon' })).clarify).toContain('is not a date');
    const out = await h.draft(RECORD_PAYMENT, { invoice_number: 'INV-1', method: 'card', reference: '4111 1111 1111 1111' });
    expect(out.summary).toContain('can be the number of a card');
    expect(JSON.stringify([out.summary, h.payloadOf()])).not.toMatch(/4111/);
    expect(h.payloadOf()).not.toHaveProperty('reference');
  });

  describe('a slip that was recorded before', () => {
    const recorded = (over: Record<string, unknown> = {}) => ({ id: 'p0', receiptNumber: 'RCPT-0012', amount: D(5000), reference: 'UTR 4312 5678 9012', reversedAt: null, customer: { customerName: 'Ravi' }, walkInName: null, invoice: { invoiceNumber: 'INV-0' }, ...over });
    const slip = { customer: 'Ravi', amount: 750, reference: '431256789012' };
    const person = ['yes, another one'];

    it('makes no draft, though another invoice is open', async () => {
      const h = harness();
      h.invoices.list.mockResolvedValue({ data: [invoice()] });
      h.payments.list.mockResolvedValue({ data: [recorded()] });
      expect((await h.draft(RECORD_PAYMENT, slip)).clarify).toMatch(/reference 431256789012 is already recorded: RCPT-0012/);
      expect(h.payments.list).toHaveBeenCalledWith(user, { search: '9012', take: 100 });
      // The model alone cannot say that it is another one: the person has to have been asked about that payment.
      expect((await h.draft(RECORD_PAYMENT, { ...slip, is_another: true })).clarify).toContain('already recorded');
      expect((await h.draft(RECORD_PAYMENT, { ...slip, is_another: true }, { person, assistant: ['Which invoice is it for?'] })).clarify).toContain('already recorded');
      // That it was recorded in this chat is no question.
      expect((await h.draft(RECORD_PAYMENT, { ...slip, is_another: true }, { person, assistant: ['✅ Payment of ₹5,000 recorded on invoice INV-0 (receipt RCPT-0012).'] })).clarify).toContain('already recorded');
      expect(h.tasks.createDraft).not.toHaveBeenCalled();
      const asked = await h.draft(RECORD_PAYMENT, { ...slip, is_another: true }, { person, assistant: ['RCPT-0012 has this reference already. Is this another payment?'] });
      expect(asked.summary).toMatch(/RCPT-0012 .*has the same reference/);
      expect(h.payloadOf()).toMatchObject({ isAnother: true, reference: '431256789012' });
    });

    it('counts not when it was taken back, or when its reference only ends the same', async () => {
      for (const row of [recorded({ reversedAt: new Date() }), recorded({ reference: '999999999012' })]) {
        const h = harness();
        h.invoices.list.mockResolvedValue({ data: [invoice()] });
        h.payments.list.mockResolvedValue({ data: [row] });
        expect((await h.draft(RECORD_PAYMENT, slip)).summary).toContain('Reference: 431256789012');
      }
    });

    it('is looked for once more at the approval, and then nothing is recorded', async () => {
      const h = harness();
      h.payments.list.mockResolvedValue({ data: [recorded()] });
      const payload = { invoiceId: '0b6f5c38-6b4f-4f63-9b39-2d7cfb4bca10', shopId: 's1', amount: 750, reference: '431256789012', idempotencyKey: 'ai-pay-1' };
      await expect(h.runners[RECORD_PAYMENT].run(user, payload)).rejects.toBeInstanceOf(PreCommitTaskStepError);
      expect(h.payments.create).not.toHaveBeenCalled();
      await h.runners[RECORD_PAYMENT].run(user, { ...payload, isAnother: true });
      expect(h.payments.create).toHaveBeenCalledWith(user, expect.not.objectContaining({ isAnother: true }));
    });

    it('is found on the supplier side too', async () => {
      const h = harness();
      h.bills.list.mockResolvedValue({ data: [bill()] });
      h.supplierPayments.list.mockResolvedValue({ data: [{ id: 'sp0', paymentNumber: 'PAY-3', amount: D(500), reference: 'CHQ 000123', reversedAt: null, supplier: { supplierName: 'Acme' }, oneTimeSupplierName: null, supplierBill: { billNumber: 'BILL-0' } }] });
      expect((await h.draft(RECORD_SUPPLIER_PAYMENT, { supplier: 'Acme', amount: 500, reference: '000123' })).clarify).toContain('PAY-3');
      expect((await h.draft(RECORD_SUPPLIER_PAYMENT, { supplier: 'Acme', amount: 500, reference: '000124', paid_on: '2025-12-10' })).summary).toContain('Bill: BILL-1');
      expect(h.payloadOf()).toMatchObject({ supplierBillId: 'b1', amount: 500, paymentDate: '2025-12-10' });
    });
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

  it('says that nothing was recorded when the payment is refused, and leaves any other failure open', async () => {
    const sale = { invoiceId: '0b6f5c38-6b4f-4f63-9b39-2d7cfb4bca10', amount: 400, idempotencyKey: 'ai-pay-1' };
    const purchase = { supplierBillId: '0b6f5c38-6b4f-4f63-9b39-2d7cfb4bca10', amount: 400, idempotencyKey: 'ai-spay-1' };
    const lost = new Error('connection lost');
    for (const [id, service, payload] of [[RECORD_PAYMENT, 'payments', sale], [RECORD_SUPPLIER_PAYMENT, 'supplierPayments', purchase]] as const) {
      const h = harness();
      h[service].create.mockRejectedValueOnce(new BadRequestException('Payment amount exceeds open balance (100)')).mockRejectedValueOnce(lost);
      await expect(h.runners[id].run(user, payload)).rejects.toMatchObject({ name: 'PreCommitTaskStepError', message: 'Payment amount exceeds open balance (100)' });
      await expect(h.runners[id].run(user, payload)).rejects.toBe(lost);
    }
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
