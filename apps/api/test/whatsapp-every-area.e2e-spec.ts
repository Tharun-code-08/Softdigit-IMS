import { ConversationService } from '../src/modules/agent-platform/conversation/conversation.service';
import { TypedReadingService } from '../src/modules/agent-platform/reading/typed-reading.service';
import { PLATFORM_CHANNEL } from '../src/modules/whatsapp-intake/intake.constants';
import { IntakeService } from '../src/modules/whatsapp-intake/intake.service';
import { E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { CORRECTIONS, CUSTOMER_NAMES, DATES_WRITTEN, DOCUMENT_REQUESTS, MEDIA, MODEL_SLIPS, QUESTIONS, REPORTS, SUPPLIER_NAMES } from './whatsapp-cases/areas';
import { CUSTOMERS, PRODUCTS, SUPPLIERS } from './whatsapp-cases/cases';
import { asSystem, sleep, anyText, WhatsAppShop } from './whatsapp-cases/harness';

/** The rest of WhatsApp, area by area (whatsapp-cases/areas.ts), on the real tools and a real database. The model is a stand-in. */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;
const shop = new WhatsAppShop({ products: PRODUCTS, suppliers: SUPPLIERS, customers: CUSTOMERS });
const call = shop.call.bind(shop);
const say = shop.say.bind(shop);
const WEBSITE = /in the ERP|on the website|in the app\b|whatsapp-inbox/i;

beforeAll(async () => {
  if (E2E_DB_ENABLED) await shop.open();
}, 300_000);
afterAll(async () => {
  await shop.close();
});

describeDb('WhatsApp, every area (e2e)', () => {
  jest.setTimeout(60_000);
  beforeEach(() => shop.useModel());

  const pen = { product_query: 'Blue Pen', quantity: 10 };
  const stock = async () => Number((await asSystem(() => shop.prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId: shop.ctx.shopId, productId: shop.id('PEN01') } } })))?.currentStock ?? 0);
  const numbers: Record<string, string> = {};

  // In order: each step uses what the one before it made, as a day at the shop does.
  describe('a whole job without leaving the chat', () => {
    let poReply = '';
    let grReply = '';
    it('orders goods', async () => {
      await call('create_purchase_order', { supplier: 'Kumar Agencies', items: [pen] });
      poReply = await say('approve');
      const made = await asSystem(() => shop.prisma.purchaseOrderHeader.findFirst({ where: { shopId: shop.ctx.shopId }, orderBy: { createdAt: 'desc' }, select: { poNumber: true } }));
      numbers.po = made?.poNumber ?? '';
      expect({ poReply, made: Boolean(made) }).toEqual({ poReply: anyText(), made: true });
    });
    it('says why that order cannot be received yet, and what can be done instead', async () => {
      const { told } = await call('receive_purchase_order', { po_number: numbers.po });
      expect(told).toMatch(/draft[\s\S]*confirm[\s\S]*without the order/i);
    });
    it('confirms it, by a yes like any draft', async () => {
      const { told } = await call('confirm_purchase_order', { po_number: numbers.po });
      const status = () => asSystem(() => shop.prisma.purchaseOrderHeader.findFirst({ where: { shopId: shop.ctx.shopId, poNumber: numbers.po }, select: { status: true } }));
      expect([told.includes(numbers.po), await status()]).toEqual([true, { status: 'DRAFT' }]);
      const before = (await shop.replies()).length;
      await say('approve');
      // The order itself follows as a PDF, so the answer need not be the last message.
      const answers = (await shop.replies()).slice(before).map((one) => one.body ?? '');
      expect([answers, await status()]).toEqual([expect.arrayContaining([expect.stringContaining('confirmed')]), { status: 'CONFIRMED' }]);
    });
    it('receives goods with no order, and posts them to stock', async () => {
      const before = await stock();
      await call('create_goods_receipt', { supplier_name: 'Kumar Agencies', items: [{ ...pen, quantity: 50 }] });
      grReply = await say('approve');
      const gr = await asSystem(() => shop.prisma.goodsReceiptHeader.findFirst({ where: { shopId: shop.ctx.shopId }, orderBy: { createdAt: 'desc' }, select: { grNumber: true } }));
      numbers.gr = gr?.grNumber ?? '';
      const { told } = await call('post_goods_receipt', { gr_number: numbers.gr });
      const posted = await say('approve');
      expect({ grReply, told: told.slice(0, 200), posted, added: (await stock()) - before }).toEqual({ grReply: anyText(), told: anyText(), posted: anyText(), added: 50 });
    });
    it('sells, confirms and invoices', async () => {
      await call('create_sales_order', { customer_query: 'Asha Stores', items: [{ ...pen, quantity: 5 }] });
      const sold = await say('approve');
      const so = await asSystem(() => shop.prisma.salesOrderHeader.findFirst({ where: { shopId: shop.ctx.shopId }, orderBy: { createdAt: 'desc' }, select: { soNumber: true } }));
      numbers.so = so?.soNumber ?? '';
      await call('confirm_sales_order', { so_number: numbers.so });
      const confirmed = await say('approve');
      const { told } = await call('create_invoice', { sales_order_number: numbers.so });
      const invoiced = await say('approve');
      const invoice = await asSystem(() => shop.prisma.invoiceHeader.findFirst({ where: { shopId: shop.ctx.shopId }, orderBy: { createdAt: 'desc' }, select: { invoiceNumber: true } }));
      numbers.invoice = invoice?.invoiceNumber ?? '';
      expect({ sold, confirmed, told: told.slice(0, 200), invoiced, made: Boolean(invoice) }).toEqual({ sold: anyText(), confirmed: anyText(), told: anyText(), invoiced: anyText(), made: true });
    });
    it('writes off damaged goods', async () => {
      const before = await stock();
      await call('write_off_stock', { product_query: 'Blue Pen', quantity: 2, reason: 'damaged' });
      const reply = await say('approve');
      expect({ reply, change: (await stock()) - before }).toEqual({ reply: anyText(), change: -2 });
    });
    it('issues goods', async () => {
      const before = await stock();
      await call('create_goods_issue', { issue_type: 'Production', items: [{ product_query: 'Blue Pen', quantity: 3 }] });
      const reply = await say('approve');
      expect({ reply, change: (await stock()) - before }).toEqual({ reply: anyText(), change: -3 });
    });
    it('moves goods to the other store', async () => {
      const before = await stock();
      const { told } = await call('create_stock_transfer', { from_shop: 'Main Store', to_shop: 'Second Store', items: [{ product_query: 'Blue Pen', quantity: 4 }] });
      const made = await say('approve');
      const transfer = await asSystem(() => shop.prisma.stockTransferHeader.findFirst({ where: { fromShopId: shop.ctx.shopId }, orderBy: { createdAt: 'desc' }, select: { transferNumber: true } }));
      await call('post_stock_transfer', { transfer_number: transfer?.transferNumber });
      const posted = await say('approve');
      expect({ told: told.slice(0, 200), made, posted, change: (await stock()) - before }).toEqual({ told: anyText(), made: anyText(), posted: anyText(), change: -4 });
    });
    it('changes a price', async () => {
      await call('update_product', { product_query: 'Steel Ruler', selling_price: 33 });
      const reply = await say('approve');
      const now = await asSystem(() => shop.prisma.product.findUniqueOrThrow({ where: { id: shop.id('RUL01') }, select: { sellingPrice: true } }));
      expect({ reply, price: Number(now.sellingPrice) }).toEqual({ reply: anyText(), price: 33 });
    });
    it('adds a customer and a supplier', async () => {
      await call('create_customer', { name: 'New Lakshmi Stores', phone: '9876501234' });
      const customer = await say('approve');
      await call('create_supplier', { name: 'Mohan Traders', phone: '9876501235' });
      const supplier = await say('approve');
      const found = await asSystem(() => Promise.all([shop.prisma.customer.count({ where: { shop: { companyId: shop.ctx.companyId }, customerName: 'New Lakshmi Stores' } }), shop.prisma.supplier.count({ where: { companyId: shop.ctx.companyId, supplierName: 'Mohan Traders' } })]));
      expect({ customer, supplier, found }).toEqual({ customer: anyText(), supplier: anyText(), found: [1, 1] });
    });
    it('no step sends the person to the website', () => {
      expect({ poReply, grReply }).toEqual({ poReply: expect.not.stringMatching(WEBSITE), grReply: expect.not.stringMatching(WEBSITE) });
    });
  });

  describe('asks for a document that is on file', () => {
    for (const c of DOCUMENT_REQUESTS) {
      it(`"${c.said}"`, async () => {
        const wanted = numbers[c.finds] || 'nothing was made to find';
        const before = shop.asked.length;
        const said = c.said.replace(/\{(\w+)\}/g, (_, kind: string) => numbers[kind] ?? kind);
        const count = (await shop.replies()).length;
        await say(said);
        await sleep(300);
        // A list to pick from has its rows beside the text.
        const reply = (await shop.replies()).slice(count).map((m) => `${m.body ?? ''} ${JSON.stringify(m.payload ?? '')}`).join('\n');
        // Left to the AI is no answer here: it has no tool that sends a document.
        expect({ reply: reply.slice(0, 300), byAi: shop.asked.length > before, found: reply.includes(wanted) }).toEqual({ reply: anyText(), byAi: false, found: true });
      });
    }
  });

  describe('short questions', () => {
    for (const c of QUESTIONS) {
      it(`"${c.said}"`, async () => {
        await shop.freshChat();
        const reply = await say(c.said);
        if (shop.asked.at(-1)?.userMessage.includes(c.said)) return;
        expect(reply).toMatch(c.shows);
        expect(reply).not.toMatch(/couldn[’']t find|not found|no product/i);
      });
    }
  });

  describe('finds the customer', () => {
    for (const c of CUSTOMER_NAMES) {
      it(`[${c.why}] sales order for "${c.said}"`, async () => {
        const { told, task } = await call('create_sales_order', { customer_query: c.said, items: [pen] });
        expect(`${told.split(`"${c.said}"`).join(' ')} ${task?.summary ?? ''}`).toContain(c.wants);
      });
      it(`[${c.why}] dues of "${c.said}"`, async () => {
        const { told } = await call('customer_dues', { customer_name: c.said });
        // Only Asha Stores has an invoice; for the other an answer without an error is right.
        if (c.wants === 'Asha Stores') expect(told).toContain(c.wants);
        else expect(told).not.toMatch(/Tool failed/);
      });
    }
  });

  describe('knows the supplier', () => {
    for (const c of SUPPLIER_NAMES) {
      it(`purchase order to "${c.said}"`, async () => {
        const { told, task } = await call('create_purchase_order', { supplier: c.said, items: [pen] });
        expect({ told: told.slice(0, 200), supplier: (task?.payload as { supplier?: string } | undefined)?.supplier }).toEqual({ told: anyText(), supplier: c.wants });
      });
    }
    it('one that could be two is asked about', async () => {
      const { told } = await call('create_purchase_order', { supplier: 'sri balaji', items: [pen] });
      expect(told).toMatch(/Sri Balaji Traders[\s\S]*Sri Balaji Trading|Sri Balaji Trading[\s\S]*Sri Balaji Traders/);
    });
  });

  describe('takes a date as it is written', () => {
    for (const date of DATES_WRITTEN) {
      it(`purchase order dated "${date}"`, async () => {
        const { told, task } = await call('create_purchase_order', { supplier: 'Kumar Agencies', po_date: date, items: [pen] });
        expect({ told: told.slice(0, 200), drafted: Boolean(task) }).toEqual({ told: anyText(), drafted: true });
      });
    }
    for (const expiry of ['2028-12-31', '31/12/2028', '12/2028', 'Dec 2028']) {
      it(`goods receipt with expiry "${expiry}"`, async () => {
        const { told, task } = await call('create_goods_receipt', { supplier_name: 'Kumar Agencies', items: [{ ...pen, expiry_date: expiry }] });
        expect({ told: told.slice(0, 200), drafted: Boolean(task) }).toEqual({ told: anyText(), drafted: true });
      });
    }
  });

  describe('puts up with a slip of the model', () => {
    for (const slip of MODEL_SLIPS) {
      it(slip.id, async () => {
        const { told, task } = await call('create_purchase_order', slip.input);
        expect({ told: told.slice(0, 200), drafted: shop.holds(task, 'PEN01') }).toEqual({ told: anyText(), drafted: true });
      });
    }
    it('an order of 40 lines', async () => {
      const items = Array.from({ length: 40 }, (_, i) => ({ product_query: PRODUCTS[i % 18]!.name, quantity: i + 2 }));
      expect((await call('create_purchase_order', { supplier: 'Kumar Agencies', items })).task).not.toBeNull();
    });
  });

  describe('reports the AI can look up', () => {
    for (const [tool, input] of REPORTS) {
      it(`${tool} ${JSON.stringify(input)}`, async () => {
        const { told, isError } = await call(tool, input);
        expect({ told: told.slice(0, 200), isError }).toEqual({ told: anyText(), isError: false });
      });
    }
  });

  describe('a list with one unknown line', () => {
    const number = () =>
      asSystem(() =>
        shop.app.get(TypedReadingService).saveTyped({
          user: shop.user,
          companyId: shop.ctx.companyId,
          conversationId: shop.conversation.id,
          action: 'purchase_order',
          lines: [{ name: 'Blue Pen', quantity: 10, unit: null, rate: 8, code: null }, { name: 'Nataraj Pencil', quantity: 5, unit: null, rate: 4, code: null }],
          party: 'Kumar Agencies',
          date: null,
        }),
      );
    type ListLine = { quantity: number | null; rate: number | null; removed: boolean; isNew: boolean };
    const lines = async () => ((await shop.waiting())?.payload as { lines: ListLine[] } | undefined)?.lines ?? [];

    for (const c of CORRECTIONS) {
      it(`"${c.said}"`, async () => {
        await shop.freshChat();
        await call('draft_po_from_reading', { reading: await number() });
        const reply = await say(c.said);
        const line = (await lines())[c.line - 1];
        expect({ reply: reply.slice(0, 160), value: line?.[c.field] }).toEqual({ reply: anyText(), value: c.value });
      });
    }
    it('says it can be added as a new product, and does so when told', async () => {
      await shop.freshChat();
      const { told } = await call('draft_po_from_reading', { reading: await number() });
      const reply = await say('add new products');
      expect({ told: told.slice(0, 400), reply: reply.slice(0, 200), isNew: (await lines())[1]?.isNew }).toEqual({ told: expect.stringMatching(/new product/i), reply: anyText(), isNew: true });
    });
    it('is approved after the new product gets its price', async () => {
      await shop.freshChat();
      await call('draft_po_from_reading', { reading: await number(), add_new_products: true });
      const priced = await say('2 selling 6');
      const reply = await say('approve');
      const made = await asSystem(() => shop.prisma.product.findFirst({ where: { companyId: shop.ctx.companyId, description: 'Nataraj Pencil' }, select: { productCode: true } }));
      expect({ priced: priced.slice(0, 200), reply: reply.slice(0, 200), code: made?.productCode }).toEqual({ priced: anyText(), reply: anyText(), code: expect.stringMatching(/\S/) });
    });
  });

  describe('a payment or a visiting card photo is finished in the chat', () => {
    let n = 0;
    const read = async (docType: 'PAYMENT_RECEIPT' | 'VISITING_CARD', extracted: Record<string, unknown>): Promise<string> => {
      n += 1;
      const doc = await asSystem(() =>
        shop.prisma.whatsAppIntakeDocument.create({
          data: { companyId: shop.ctx.companyId, waMessageId: `wamid.doc.${shop.ctx.companyId}.${n}`, channelKey: PLATFORM_CHANNEL, phoneNumber: shop.link.phoneNumber, senderKind: 'STAFF', senderUserId: shop.ctx.user.id, docType, status: 'EXTRACTED', mediaKey: `tenant-${shop.ctx.companyId}/whatsapp-intake/d${n}.jpg`, mediaMime: 'image/jpeg', mediaBytes: 1, extracted: extracted as never },
        }),
      );
      shop.billReplies.length = 0;
      await asSystem(() => shop.app.get(IntakeService).evaluateAndAsk(doc.id, true));
      return shop.billReplies.join('\n');
    };
    const payer = (name: string | null, phone: string | null = null) => ({ name, gstin: null, phone, address: null });
    const paid = (over: Record<string, unknown>) => ({ payer: payer('Asha Stores'), amount: 20, paymentDate: null, method: 'UPI', reference: `UTR${n}${Date.now()}`, invoiceNumber: null, ...over });
    const card = (over: Record<string, unknown>) => ({ name: 'Senthil Hardware', contactPerson: 'Senthil', phone: '9876512345', altPhone: null, email: null, gstin: null, street: null, city: 'Madurai', state: null, postalCode: null, ...over });

    const RECEIPTS: Array<[string, () => Record<string, unknown>]> = [
      ['part of a bill, by the customer name', () => paid({})],
      ['with the invoice number', () => paid({ invoiceNumber: numbers.invoice })],
      ['the customer name spelt another way', () => paid({ payer: payer('Aasha Store') })],
      ['only the payer’s phone', () => paid({ payer: payer(null, '9876543310') })],
      ['no reference number', () => paid({ reference: null })],
      ['a payer who is not a customer', () => paid({ payer: payer('Somebody Else') })],
    ];
    for (const [id, data] of RECEIPTS) {
      it(`payment: ${id}`, async () => {
        expect(await read('PAYMENT_RECEIPT', data())).not.toMatch(/whatsapp-inbox/);
      });
    }
    it('payment: more than what is due is explained, never recorded', async () => {
      expect(await read('PAYMENT_RECEIPT', paid({ amount: 99999 }))).toMatch(/more than/);
    });
    const CARDS: Array<[string, Record<string, unknown>]> = [
      ['a new customer', card({})],
      ['no phone number', card({ name: 'Vel Traders', phone: null })],
      ['a customer already on file', card({ name: 'Asha Stores', phone: '9876543310' })],
      ['a name like one on file', card({ name: 'Asha Storess', phone: '9000000001' })],
    ];
    for (const [id, data] of CARDS) {
      it(`card: ${id}`, async () => {
        expect(await read('VISITING_CARD', data)).not.toMatch(/whatsapp-inbox/);
      });
    }
  });

  describe('something it cannot read gets an answer', () => {
    for (const mediaType of MEDIA) {
      it(mediaType, async () => {
        const before = (await shop.replies()).length;
        await asSystem(() => shop.app.get(ConversationService).handleInboundMedia({ waMessageId: `wamid.media.${shop.ctx.companyId}.${mediaType}`, from: shop.link.phoneNumber, mediaType, timestamp: new Date() }));
        for (let i = 0; i < 100 && (await shop.replies()).length === before; i += 1) await sleep(50);
        expect((await shop.replies()).length).toBeGreaterThan(before);
      });
    }
  });
});
