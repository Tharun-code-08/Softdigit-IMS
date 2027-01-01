import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry, type AgentToolContext } from '../tool-registry';
import { InvoiceWriteToolsService } from './invoice-write-tools.service';
import { finderOver, partiesOver } from '../finders.testing';

const user = {
  id: 'u1',
  shopId: 'shop-1',
  companyId: 'c1',
  tenantShopIds: ['shop-1'],
  permissions: ['shop:write'],
} as unknown as RequestUser;

const ctx: AgentToolContext = {
  user,
  companyId: 'c1',
  conversationId: 'conv-1',
  linkId: 'link-1',
};

const acme = { id: 'cust-1', customerCode: 'CUST01', customerName: 'Acme Traders', shopId: 'shop-1' };
const apex = { id: 'cust-2', customerCode: 'CUST02', customerName: 'Apex Stores', shopId: 'shop-1' };

const confirmedSo = {
  id: 'so-1',
  soNumber: 'SO-00042',
  status: 'CONFIRMED',
  shopId: 'shop-1',
  customerId: 'cust-1',
  totalValue: 450,
  customer: acme,
};

const bulb = { id: 'p1', productCode: 'ELEC0001', description: 'LED Bulb 9W', uom: 'PCS', sellingPrice: 100 };

function buildHarness() {
  const registry = new ToolRegistry();
  const executor = { registerRunner: jest.fn() };
  const tasks = {
    createDraft: jest.fn(async (input: Record<string, unknown>) => ({
      id: 'task-1',
      taskNumber: 700,
      status: 'WAITING_APPROVAL',
      summary: input.summary,
    })),
  };
  const customers = { list: jest.fn().mockResolvedValue({ data: [acme] }) };
  const shops = { list: jest.fn().mockResolvedValue({ data: [{ id: 'shop-1', shopName: 'Main' }] }) };
  const salesOrders = {
    get: jest.fn().mockResolvedValue(confirmedSo),
    list: jest.fn().mockResolvedValue({ data: [confirmedSo] }),
  };
  const invoices = {
    create: jest.fn().mockResolvedValue({ id: 'inv1', invoiceNumber: 'INV-1', totalValue: 450 }),
    // 18% on every line, as the server would work it out.
    preview: jest.fn(async (_user: unknown, dto: { items: Array<{ productId?: string; description?: string; quantity: number; uom?: string; unitPrice?: number }> }) => {
      const lines = dto.items.map((i) => ({ description: i.description ?? 'LED Bulb 9W', quantity: i.quantity, uom: i.uom ?? 'PCS', unitPrice: i.unitPrice ?? 100, taxableValue: i.quantity * (i.unitPrice ?? 100), lineValue: i.quantity * (i.unitPrice ?? 100) * 1.18 }));
      const taxable = lines.reduce((sum, l) => sum + l.taxableValue, 0);
      return { lines, totals: { totalValue: taxable * 1.18, taxAmount: taxable * 0.18, discountAmount: 0 }, pricesIncludeTax: false, creditLimitWarning: null };
    }),
  };

  const service = new InvoiceWriteToolsService(
    registry,
    executor as never,
    tasks as never,
    shops as never,
    salesOrders as never,
    invoices as never,
    { assertTrialDocumentCap: jest.fn().mockResolvedValue(undefined) } as never,
    partiesOver({ customers }),
    finderOver({ list: jest.fn().mockResolvedValue({ data: [bulb] }) }),
  );
  service.onModuleInit();
  const tool = registry.get('sales.create_invoice')!;
  return { registry, executor, tasks, customers, shops, salesOrders, invoices, tool, service };
}

describe('InvoiceWriteToolsService — create_invoice tool', () => {
  it('registers under both the wire name and the domain.action id with Phase 3 metadata', () => {
    const h = buildHarness();
    expect(h.registry.get('create_invoice')).toBe(h.tool);
    expect(h.tool.confirmationRequired).toBe(true);
    expect(h.tool.auditRequired).toBe(true);
    expect(h.tool.requiredPermission).toBe('shop:write');
    expect(h.tool.featureFlag).toBe('sales');
    expect(h.tool.requiredModule).toBe('invoices');
    expect(h.executor.registerRunner).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'sales.create_invoice' }),
    );
  });

  it('drafts the items with their GST and never issues the invoice', async () => {
    const h = buildHarness();
    const result = (await h.tool.handler(ctx, { customer_id: 'cust-1', items: [{ product_query: 'ELEC0001', quantity: 20 }] })) as { task_number: number; summary: string };
    expect(h.invoices.create).not.toHaveBeenCalled();
    expect(result.task_number).toBe(700);
    expect(result.summary).toContain('- 20 PCS × LED Bulb 9W @ ₹100 = ₹2,000');
    expect(result.summary).toContain('GST: ₹360');
    expect(result.summary).toContain('*Total: ₹2,360*');
    expect(result.summary).toContain('issues it at once');
    // The total is sent with the items, so a price that changes before the approval stops the invoice instead of changing it.
    expect(h.tasks.createDraft).toHaveBeenCalledWith(expect.objectContaining({ type: 'sales.create_invoice', payload: expect.objectContaining({ customerId: 'cust-1', totalValue: 2360, items: [{ productId: 'p1', quantity: 20 }] }) }));
  });

  it('bills a walk-in buyer by name and phone, with no customer to add first', async () => {
    const h = buildHarness();
    const result = (await h.tool.handler(ctx, { walk_in_name: 'Ravi', walk_in_phone: '9876500000', items: [{ product_query: 'bulb', quantity: 1, unit_price: 90 }] })) as { summary: string };
    expect(result.summary).toContain('Customer: Ravi, 9876500000 (walk-in)');
    const { payload } = h.tasks.createDraft.mock.calls[0][0] as { payload: Record<string, unknown> };
    expect(payload).toMatchObject({ walkIn: true, walkInName: 'Ravi', walkInPhone: '9876500000', items: [{ productId: 'p1', quantity: 1, unitPrice: 90 }] });
    expect(payload).not.toHaveProperty('customerId');
  });

  it('takes a service with its price, and asks for what it does not know', async () => {
    const h = buildHarness();
    await h.tool.handler(ctx, { customer_id: 'cust-1', items: [{ description: 'Installation', quantity: 1, unit_price: 500 }] });
    expect((h.tasks.createDraft.mock.calls[0][0] as { payload: { items: unknown[] } }).payload.items).toEqual([{ description: 'Installation', quantity: 1, unitPrice: 500 }]);
    await expect(h.tool.handler(ctx, { customer_id: 'cust-1', items: [{ description: 'Installation', quantity: 1 }] })).rejects.toThrow(/how much/);
    expect(await h.tool.handler(ctx, { customer_id: 'cust-1', items: [{ product_query: 'bulb', quantity: 2, unit: 'box' }] })).toMatchObject({ clarify: expect.stringContaining('how many PCS are in one box') });
  });

  it('invoices a sales order by id — customer, total, and shop default from the order', async () => {
    const h = buildHarness();
    const result = (await h.tool.handler(ctx, { sales_order_id: 'so-1' })) as { summary: string };
    const payload = (h.tasks.createDraft.mock.calls[0][0] as { payload: Record<string, unknown> }).payload;
    expect(payload).toEqual(
      expect.objectContaining({
        shopId: 'shop-1',
        customerId: 'cust-1',
        salesOrderId: 'so-1',
        totalValue: 450,
      }),
    );
    expect(result.summary).toContain('SO-00042');
    expect(result.summary).toContain('Acme Traders');
  });

  it('resolves a sales order by exact number (case-insensitive) and clarifies when unknown', async () => {
    const h = buildHarness();
    await h.tool.handler(ctx, { sales_order_number: 'so-00042' });
    const payload = (h.tasks.createDraft.mock.calls[0][0] as { payload: { salesOrderId?: string } }).payload;
    expect(payload.salesOrderId).toBe('so-1');

    const result = (await h.tool.handler(ctx, { sales_order_number: 'SO-99999' })) as { clarify?: string };
    expect(result.clarify).toMatch(/No recent sales order/);
    expect(h.tasks.createDraft).toHaveBeenCalledTimes(1);
  });

  it('refuses to draft against a DRAFT or CANCELLED sales order', async () => {
    const h = buildHarness();
    h.salesOrders.get.mockResolvedValue({ ...confirmedSo, status: 'DRAFT' });
    const result = (await h.tool.handler(ctx, { sales_order_id: 'so-1' })) as { clarify?: string };
    expect(result.clarify).toMatch(/DRAFT and cannot be invoiced/);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('an explicit total_value overrides the sales-order total', async () => {
    const h = buildHarness();
    await h.tool.handler(ctx, { sales_order_id: 'so-1', total_value: 500 });
    const payload = (h.tasks.createDraft.mock.calls[0][0] as { payload: { totalValue: number } }).payload;
    expect(payload.totalValue).toBe(500);
  });

  it('asks for clarification when the customer query is ambiguous', async () => {
    const h = buildHarness();
    h.customers.list.mockResolvedValue({ data: [apex, { ...apex, id: 'cust-3', customerName: 'Apex Traders', customerCode: 'CUST03' }] });
    const result = (await h.tool.handler(ctx, {
      customer_query: 'apex',
      items: [{ product_query: 'bulb', quantity: 1 }],
    })) as { clarify?: string; candidates?: unknown[] };
    expect(result.clarify).toMatch(/Several customers are close/);
    expect(result.candidates).toHaveLength(2);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('never makes an invoice of only a total, and needs a customer', async () => {
    const h = buildHarness();
    await expect(h.tool.handler(ctx, { customer_id: 'cust-1', total_value: 43090.4, remarks: '20 pieces of ELEC0001' })).rejects.toThrow(/items are missing/);
    await expect(h.tool.handler(ctx, { items: [{ product_query: 'bulb', quantity: 1 }] })).rejects.toThrow(/who the invoice is for/);
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });

  it('rejects future invoice dates, due dates before the invoice date, and missing context', async () => {
    const h = buildHarness();
    await expect(
      h.tool.handler(ctx, { customer_id: 'cust-1', total_value: 100, invoice_date: '2999-01-01' }),
    ).rejects.toThrow(/future/);
    await expect(
      h.tool.handler(ctx, {
        customer_id: 'cust-1',
        total_value: 100,
        invoice_date: '2026-07-04',
        due_date: '2026-07-01',
      }),
    ).rejects.toThrow(/before the invoice date/);
    await expect(
      h.tool.handler({ user } as AgentToolContext, { customer_id: 'cust-1', total_value: 100 }),
    ).rejects.toThrow(/conversation/);
  });

  it('step runner executes through InvoicesService with a deterministic idempotency key', async () => {
    const h = buildHarness();
    const runner = h.executor.registerRunner.mock.calls[0][0] as {
      run: (u: unknown, p: unknown, t: unknown, s: unknown) => Promise<unknown>;
      verify: (r: unknown) => void;
      describe: (r: unknown) => string;
    };

    const result = await runner.run(
      user,
      { shopId: 'shop-1', customerId: 'cust-1', totalValue: 450 },
      { id: 'task-1' },
      { order: 1 },
    );
    expect(h.invoices.create).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ customerId: 'cust-1', idempotencyKey: 'agent-task:task-1:1' }),
    );
    expect(() => runner.verify(result)).not.toThrow();
    expect(() => runner.verify({})).toThrow(/unexpected result/);
    expect(runner.describe(result)).toContain('INV-1');
    expect(runner.describe(result)).toContain('₹450');
    expect(runner.describe(result)).toContain('issued');
  });
});

describe('InvoiceWriteToolsService — a customer chosen by id (the WhatsApp form)', () => {
  it('names the customer in the draft, read as this person, and keeps the chosen warehouse', async () => {
    const h = buildHarness();
    const out = (await h.service.draftInvoiceFromForm(ctx, { customer_id: 'cust-1', shop_id: 'shop-1', total_value: 1200, due_date: '2099-01-31', remarks: 'Repair work' })) as { summary: string };
    const payload = (h.tasks.createDraft.mock.calls[0][0] as { payload: Record<string, unknown> }).payload;
    expect(payload).toMatchObject({ shopId: 'shop-1', customerId: 'cust-1', dueDate: '2099-01-31', remarks: 'Repair work', items: [{ description: 'Repair work', quantity: 1, unitPrice: 1200 }] });
    expect(out.summary).toContain('Acme Traders (CUST01)');
    expect(out.summary).toContain('issues it at once');
  });

  it('a customer this person cannot see is asked about, not drafted for', async () => {
    const h = buildHarness();
    const out = (await h.service.draftInvoiceFromForm(ctx, { customer_id: 'cust-9', total_value: 10 })) as { clarify: string };
    expect(out.clarify).toContain('cust-9');
    expect(h.tasks.createDraft).not.toHaveBeenCalled();
  });
});

describe('InvoiceWriteToolsService: the phone app\u2019s fingerprint', () => {
  it('asks for it before an invoice is issued', () => {
    const { tool } = buildHarness();
    expect(tool.phoneConfirm).toBe(true);
  });
});
