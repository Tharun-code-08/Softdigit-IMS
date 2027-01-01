import { ProductsService } from '../src/modules/products/products.service';
import { GoodsReceiptsService } from '../src/modules/goods-receipts/goods-receipts.service';
import { buildInvoicePdfViewModel, loadInvoiceForPdf } from '../src/common/pdf/builders/invoice.builder';
import { E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { anyText, asSystem, WhatsAppShop } from './whatsapp-cases/harness';

/**
 * What a message really saves. The other WhatsApp suites check that a message becomes the right draft; here the draft is approved
 * and the quantity, the money and the stock are read back from the database. "500 g" once became 500 kg while every draft looked right.
 */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;
const item = (code: string, name: string, uom: string, buy: number, sell: number) => ({ code, name, uom, category: 'Grocery', buy, sell });
const shop = new WhatsAppShop({
  products: [item('SUG01', 'Sugar', 'kg', 45, 50), item('BIS01', 'Biscuit', 'pcs', 10, 15), item('SOP01', 'Soap', 'pcs', 9, 12), item('MAS01', 'Masala', 'pcs', 5, 8), item('SYR01', 'Syrup', 'pcs', 80, 100)],
  suppliers: ['Kumar Agencies'],
  customers: ['Asha Stores'],
});

beforeAll(async () => {
  if (!E2E_DB_ENABLED) return;
  await shop.open();
  const api = authed(shop.app, shop.ctx.token);
  const units = unwrap<{ units: Array<{ id: string; code: string }> }>((await api.post('/api/v1/uoms/standard')).body).units;
  const unit = async (code: string, name: string) => units.find((u) => u.code === code)?.id ?? (await shop.post('uoms', { code, name })).id;
  for (const [product, code, factor] of [['BIS01', 'BOX', 12], ['MAS01', 'PKT', 24]] as const) {
    const res = await api.put(`/api/v1/products/${shop.id(product)}/units`).send({ units: [{ uomId: await unit(code, code), factor }] });
    if (res.status >= 300) throw new Error(`Units of ${product}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  await asSystem(() => shop.prisma.product.update({ where: { id: shop.id('SYR01') }, data: { expiryTracking: 'MANDATORY' } }));
}, 300_000);
afterAll(async () => {
  await shop.close();
});

const paste = (heading: string, ...lines: string[]) => [heading, 'Supplier: Kumar Agencies', ...lines].join('\n');
const stockOf = async (code: string): Promise<number> => (await asSystem(() => shop.app.get(ProductsService).stockOnHand(shop.ctx.shopId, [shop.id(code)]))).get(shop.id(code)) ?? 0;
const ordered = (code: string) => asSystem(() => shop.prisma.purchaseOrderItem.findFirstOrThrow({ where: { productId: shop.id(code) }, orderBy: { createdAt: 'desc' } })) as unknown as Promise<Record<string, unknown>>;
/** The receipt just made, posted as the person would with its button; the stock it brought in. */
async function received(code: string, before: number): Promise<number> {
  const made = await asSystem(() => shop.prisma.goodsReceiptHeader.findFirstOrThrow({ where: { shopId: shop.ctx.shopId }, orderBy: { createdAt: 'desc' } }));
  if (made.status === 'DRAFT') await asSystem(() => shop.app.get(GoodsReceiptsService).post(shop.user, made.id, `post-${made.id}`));
  return Math.round(((await stockOf(code)) - before) * 1000) / 1000;
}

/** A line as it is written, what the person is asked about it (and answers), and what must be saved: in stock units, and its worth. */
const LINES: Array<{ why: string; code: string; line: string; tool: Record<string, unknown>; asked?: [RegExp, string]; quantity: number; worth: number }> = [
  { why: 'grams of a product kept in kilos', code: 'SUG01', line: 'Sugar - 500 g', tool: { quantity: 500, unit: 'g' }, quantity: 0.5, worth: 22.5 },
  { why: 'grams in Tamil', code: 'SUG01', line: 'Sugar - 250 கிராம்', tool: { quantity: 250, unit: 'கிராம்' }, quantity: 0.25, worth: 11.25 },
  { why: 'grams at a price for a kilo', code: 'SUG01', line: 'Sugar - 500 g - ₹48/kg', tool: { quantity: 500, unit: 'g', rate: '48/kg' }, quantity: 0.5, worth: 24 },
  { why: 'grams at a price for who knows what', code: 'SUG01', line: 'Sugar - 500 g x ₹48', tool: { quantity: 500, unit: 'g', rate: 48 }, asked: [/price of 1 kg/i, '48'], quantity: 0.5, worth: 24 },
  { why: 'kilos', code: 'SUG01', line: 'Sugar - 3 kilo', tool: { quantity: 3, unit: 'kilo' }, quantity: 3, worth: 135 },
  { why: 'a box set up on the product, at its price', code: 'BIS01', line: 'Biscuit - 2 Box x ₹110', tool: { quantity: 2, unit: 'Box', rate: 110 }, quantity: 24, worth: 220 },
  { why: 'a box set up on the product, no price said', code: 'BIS01', line: 'Biscuit - 2 boxes', tool: { quantity: 2, unit: 'boxes' }, quantity: 24, worth: 240 },
  { why: 'a packet that holds 24', code: 'MAS01', line: 'Masala - 2 pkt', tool: { quantity: 2, unit: 'pkt' }, quantity: 48, worth: 240 },
  { why: 'a box nobody has set up', code: 'SOP01', line: 'Soap - 2 Box x ₹120', tool: { quantity: 2, unit: 'Box', rate: 120 }, asked: [/how many pcs are in one box/i, '12'], quantity: 24, worth: 240 },
  { why: 'a packet of a product counted one by one', code: 'SOP01', line: 'Soap - 10 pkt', tool: { quantity: 10, unit: 'pkt' }, quantity: 10, worth: 90 },
  { why: 'a dozen', code: 'SOP01', line: 'Soap - 2 dozen x ₹96', tool: { quantity: 2, unit: 'dozen', rate: 96 }, quantity: 24, worth: 192 },
  { why: 'boxes with what they hold', code: 'SOP01', line: 'Soap - 10 Box x 6 Pcs = 60 Pcs', tool: { quantity: 60, unit: 'pcs' }, quantity: 60, worth: 540 },
];

describeDb('WhatsApp: what is saved (e2e)', () => {
  jest.setTimeout(60_000);
  beforeEach(async () => {
    shop.useModel();
    await shop.freshChat();
  });

  /** Answers what is asked, approves, and fails with the last reply when nothing is approved. */
  async function approve(asked: [RegExp, string] | undefined, summary: string): Promise<void> {
    if (asked) {
      expect(summary).toMatch(asked[0]);
      await shop.say(asked[1]);
    }
    const { taskNumber } = (await shop.waiting())!;
    // The confirmation may be followed by the document itself, so what happened to the draft is asked, not the last message.
    const reply = await shop.say('approve');
    const task = await asSystem(() => shop.prisma.agentTask.findFirstOrThrow({ where: { companyId: shop.ctx.companyId, taskNumber } }));
    expect({ status: task.status, reply }).toEqual({ status: 'COMPLETED', reply: anyText() });
  }

  for (const how of ['pasted', 'tool'] as const) {
    describe(how, () => {
      for (const c of LINES) {
        it(`purchase order: ${c.why}`, async () => {
          const summary = how === 'pasted' ? await shop.say(paste('PURCHASE ORDER', c.line)) : (await shop.call('create_purchase_order', { supplier: 'Kumar Agencies', items: [{ product_query: c.code, ...c.tool }] })).task?.summary;
          await approve(c.asked, summary ?? '');
          const row = await ordered(c.code);
          expect({ quantity: Number(row.orderQty), worth: Math.round((row.entryQuantity ? Number(row.entryQuantity) * Number(row.entryRate) : Number(row.orderQty) * Number(row.rate)) * 100) / 100 }).toEqual({ quantity: c.quantity, worth: c.worth });
        });
        it(`goods received and posted: ${c.why}`, async () => {
          const before = await stockOf(c.code);
          const { rate, ...tool } = c.tool;
          const summary = how === 'pasted' ? await shop.say(paste('PURCHASE INWARD', c.line)) : (await shop.call('create_goods_receipt', { supplier_name: 'Kumar Agencies', items: [{ product_query: c.code, ...tool, ...(rate === undefined ? {} : { purchase_rate: rate }) }] })).task?.summary;
          await approve(c.asked, summary ?? '');
          expect(await received(c.code, before)).toBe(c.quantity);
        });
      }
    });
  }

  for (const unit of ['pkt', 'packets']) {
    for (const how of ['tool', 'list'] as const) {
      it(`goods issue: 2 ${unit} of 24 take 48 out (${how})`, async () => {
        await shop.say(paste('PURCHASE INWARD', 'Masala - 100 pcs'));
        await approve(undefined, '');
        await received('MAS01', 0);
        const before = await stockOf('MAS01');
        if (how === 'tool') await shop.call('create_goods_issue', { issue_type: 'Production', items: [{ product_query: 'MAS01', quantity: 2, unit }] });
        else await shop.say(['GOODS ISSUE', 'Purpose: production', `Masala - 2 ${unit}`].join('\n'));
        await approve(undefined, '');
        expect(before - (await stockOf('MAS01'))).toBe(48);
      });
    }
  }

  it('a customer return of 2 boxes is 24 pieces, at the price of a piece', async () => {
    const { task } = await shop.call('draft_sales_document_from_message', { action: 'customer_return', customer: 'Asha Stores', lines: [{ name: 'Biscuit', quantity: 2, unit: 'Box', rate: 180 }] });
    // Nothing of theirs is billed, so the owner says it comes back without a bill.
    expect(task?.summary).toContain('without a bill');
    await shop.call('edit_draft', { edits: [{ op: 'header', field: 'document', value: 'No bill' }] });
    await approve(undefined, '');
    const row = (await asSystem(() => shop.prisma.customerReturnItem.findFirstOrThrow({ where: { productId: shop.id('BIS01') } })));
    expect([Number(row.quantity), Number(row.unitPrice)]).toEqual([24, 15]);
  });

  it('a sales order takes a box as a box', async () => {
    const { task } = await shop.call('create_sales_order', { customer_query: 'Asha Stores', items: [{ product_query: 'BIS01', quantity: 2, unit: 'box' }, { product_query: 'SUG01', quantity: 500, unit: 'g' }] });
    await approve(undefined, task?.summary ?? '');
    const row = async (code: string) => Number((await asSystem(() => shop.prisma.salesOrderItem.findFirstOrThrow({ where: { productId: shop.id(code) }, orderBy: { createdAt: 'desc' } }))).quantity);
    expect([await row('BIS01'), await row('SUG01')]).toEqual([24, 0.5]);
  });

  it('an invoice has its items, GST and buyer, and prints them', async () => {
    await asSystem(() => shop.prisma.product.update({ where: { id: shop.id('BIS01') }, data: { gstRate: 18, hsnCode: '1905' } }));
    const { task } = await shop.call('create_invoice', { walk_in_name: 'Ravi', walk_in_phone: '9876500000', items: [{ product_query: 'Biscuit', quantity: 20 }, { product_query: 'SUG01', quantity: 500, unit: 'g' }, { description: 'Delivery', quantity: 1, unit_price: 50 }] });
    expect(task?.summary).toContain('Ravi, 9876500000');
    await approve(undefined, '');
    const made = await asSystem(() => shop.prisma.invoiceHeader.findFirstOrThrow({ where: { shopId: shop.ctx.shopId }, orderBy: { createdAt: 'desc' }, include: { items: { orderBy: { lineNo: 'asc' } } } }));
    // 20 at 15 with 18% GST, half a kilo at 50, and the delivery.
    expect([made.walkInName, made.items.map((i) => [i.description, Number(i.quantity), Number(i.lineValue)]), Number(made.taxAmount), Number(made.totalValue)]).toEqual(['Ravi', [['Biscuit', 20, 354], ['Sugar', 0.5, 25], ['Delivery', 1, 50]], 54, 429]);
    const page = await asSystem(async () => buildInvoicePdfViewModel(shop.prisma, await loadInvoiceForPdf(shop.prisma, made.id)));
    expect(page.partyName).toBe('Ravi');
    expect(page.lines.map((l) => [l.code, l.qty, l.description])).toEqual([['BIS01', '20 pcs', 'Biscuit | HSN: 1905'], ['SUG01', '0.5 kg', 'Sugar'], ['SERVICE', expect.stringMatching(/^1 /), 'Delivery']]);
  });

  it('a write-off of 500 g takes half a kilo, and stock without an expiry date can leave', async () => {
    await shop.say(paste('PURCHASE INWARD', 'Sugar - 5 kg'));
    await approve(undefined, '');
    await received('SUG01', 0);
    const before = await stockOf('SUG01');
    const { task } = await shop.call('write_off_stock', { product_query: 'Sugar', quantity: 500, unit: 'g', reason: 'Damaged' });
    expect(task?.summary).toContain('500 g = 0.5 kg');
    await approve(undefined, '');
    expect(Math.round((before - (await stockOf('SUG01'))) * 1000) / 1000).toBe(0.5);
  });

  it('asks for the expiry date where the product must have one, and never makes one up', async () => {
    const asked = await shop.say(paste('PURCHASE INWARD', 'Syrup - 4 pcs', 'Sugar - 1 kg'));
    expect(asked).toMatch(/expiry date/i);
    await approve([/expiry/i, '12/2028'], asked);
    await received('SYR01', 0);
    const lot = (code: string) => asSystem(() => shop.prisma.goodsReceiptItem.findFirstOrThrow({ where: { productId: shop.id(code) }, orderBy: { createdAt: 'desc' }, select: { expiryDate: true } }));
    expect((await lot('SYR01')).expiryDate?.toISOString().slice(0, 10)).toBe('2028-12-31');
  });

  describe('a draft is approved only by someone who has seen it', () => {
    const order = paste('PURCHASE ORDER', 'Sugar - 10 kg');
    const status = async (taskNumber: number) => (await asSystem(() => shop.prisma.agentTask.findFirstOrThrow({ where: { companyId: shop.ctx.companyId, taskNumber } }))).status;

    for (const word of ['ok', 'super', 'done', 'yes', '👍']) {
      it(`"${word}" after another answer does not approve; after the draft it does`, async () => {
        await shop.say(order);
        const { taskNumber } = (await shop.waiting())!;
        shop.useModel(() => 'Sugar costs ₹50 a kilo.');
        await shop.say('what does sugar cost at the shop next door');
        await shop.say(word);
        expect(await status(taskNumber)).toBe('WAITING_APPROVAL');
        await shop.say('approve');
        expect(await status(taskNumber)).toBe('COMPLETED');
      });
      it(`"${word}" right after the draft approves it`, async () => {
        await shop.say(order);
        const { taskNumber } = (await shop.waiting())!;
        await shop.say(word);
        expect(await status(taskNumber)).toBe('COMPLETED');
      });
    }

    it('"ok" sent together with a change waits for the person to see the change', async () => {
      await shop.say(order);
      const { taskNumber } = (await shop.waiting())!;
      const before = (await shop.replies()).length;
      await Promise.all([shop.send('sugar 25 kg'), new Promise((r) => setTimeout(r, 5)).then(() => shop.send('ok'))]);
      for (let i = 0; i < 200 && (await shop.replies()).length < before + 2; i += 1) await new Promise((r) => setTimeout(r, 100));
      expect(await status(taskNumber)).toBe('WAITING_APPROVAL');
      expect(JSON.stringify((await shop.waiting())!.payload)).toContain('"quantity":25');
    });

    it('an order sent right behind "start fresh" is kept, and can be approved', async () => {
      const before = (await shop.replies()).length;
      await shop.send('start fresh');
      await shop.send(order);
      for (let i = 0; i < 200 && (await shop.replies()).length < before + 2; i += 1) await new Promise((r) => setTimeout(r, 100));
      const { taskNumber } = (await shop.waiting())!;
      await shop.say('approve');
      expect(await status(taskNumber)).toBe('COMPLETED');
    });
  });

  describe('the supplier asked for', () => {
    const supplier = async () => ((await shop.waiting())?.payload as { supplier?: { id: string | null; name: string | null } }).supplier;
    beforeEach(() => shop.say(['PURCHASE ORDER', 'Sugar - 10 kg', 'Soap - 5 pcs'].join('\n')));
    for (const said of ['thank you', 'wait', 'edit', 'retry', 'leave out 2', 'ok']) {
      it(`"${said}" is not a supplier's name`, async () => {
        await shop.say(said);
        expect((await supplier())?.name ?? null).toBeNull();
      });
    }
    it('another trade is another supplier', async () => {
      await shop.say('Kumar Traders');
      expect(await supplier()).toMatchObject({ id: null, name: 'Kumar Traders' });
    });
    it('another spelling is the one on file, and the draft says so', async () => {
      expect(await shop.say('Kumar Agency')).toContain('you wrote “Kumar Agency”');
      expect((await supplier())?.name).toBe('Kumar Agencies');
    });
  });
});
