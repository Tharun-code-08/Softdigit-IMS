import { ToolRegistry } from '../src/modules/agent-platform/ai/tools/tool-registry';
import { DOC_TYPE_OPTIONS, PLATFORM_CHANNEL, SUPPORTED_TYPES, TYPE_READS } from '../src/modules/whatsapp-intake/intake.constants';
import { IntakeService } from '../src/modules/whatsapp-intake/intake.service';
import { E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { BILLS, CUSTOMERS, NEW_GOODS, NOT_THE_SAME, PRODUCTS, REFUSALS, SUPPLIERS, WHILE_WAITING, type BillCase } from './whatsapp-cases/cases';
import { PLACES } from './whatsapp-cases/finding';
import { asSystem, anyText, WhatsAppShop } from './whatsapp-cases/harness';
import { MESSAGES } from './whatsapp-cases/messages';

/**
 * Can a shopkeeper finish the job on WhatsApp? Real messages (whatsapp-cases/) through the real tools, the real draft and
 * approval flow, the real bill checks and a real database.
 *
 * Without a model: each case makes the call a model that understood the message makes, so a failure is ours, not the AI's.
 * With WHATSAPP_REAL_AI=1 and a chat provider in the environment, whole messages also go to the real model (it costs money).
 */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;
const describeAi = E2E_DB_ENABLED && process.env.WHATSAPP_REAL_AI === '1' ? describe : describe.skip;
const shop = new WhatsAppShop({ products: PRODUCTS, suppliers: SUPPLIERS, customers: CUSTOMERS });
const call = shop.call.bind(shop);
const say = shop.say.bind(shop);
const holds = shop.holds.bind(shop);
const shown = shop.shown.bind(shop);
const id = shop.id.bind(shop);

beforeAll(async () => {
  if (E2E_DB_ENABLED) await shop.open();
}, 300_000);

afterAll(async () => {
  await shop.close();
});

describeDb('WhatsApp: can a shopkeeper finish the job (e2e)', () => {
  jest.setTimeout(60_000);
  beforeAll(() => {
    shop.useModel();
  });

  const order = (items: Array<Record<string, unknown>>) => ({ supplier: 'Kumar Agencies', items });
  describe('never takes another size, colour or a removed product', () => {
    for (const place of ['purchase order', 'sales order', 'goods issue', 'write-off']) {
      for (const c of NOT_THE_SAME) {
        it(`${place}: "${c.said}"`, async () => {
          const { told, task } = await call(...PLACES[place]!(c.said));
          expect({ told: told.slice(0, 200), taken: c.never.filter((code) => shop.takes(task, code)) }).toEqual({ told: anyText(), taken: [] });
        });
      }
    }
  });

  describe('a product the shop does not have', () => {
    for (const place of ['purchase order', 'goods receipt', 'sales order']) {
      for (const goods of NEW_GOODS) {
        it(`${place}: offers to add "${goods}"`, async () => {
          const { told } = await call(...PLACES[place]!(goods));
          expect(told).toMatch(/new product|add (?:it|this|them)|add_new_products|create_product|make_new/i);
        });
        it(`${place}: keeps the other lines while "${goods}" is sorted out`, async () => {
          const items = [{ product_query: 'Blue Pen', quantity: 10 }, { product_query: goods, quantity: 5 }, { product_query: 'Steel Ruler', quantity: 3 }];
          const [tool, input] = PLACES[place]!(goods);
          const { told, task } = await call(tool, { ...input, items });
          expect({ told: told.slice(0, 200), kept: holds(task, 'PEN01') && holds(task, 'RUL01'), waits: JSON.stringify(task?.payload ?? '').includes(goods) }).toEqual({ told: anyText(), kept: true, waits: true });
        });
      }
    }

    it('one misspelt line out of ten does not lose the other nine', async () => {
      const items = [...PRODUCTS.slice(0, 9).map((x) => ({ product_query: x.name, quantity: 5 })), { product_query: 'colget toothpaste', quantity: 5 }];
      const { told, task } = await call('create_purchase_order', order(items));
      expect({ told: told.slice(0, 200), kept: PRODUCTS.slice(0, 9).filter((x) => holds(task, x.code)).length }).toEqual({ told: anyText(), kept: 9 });
    });

    it('two unclear products are asked about together', async () => {
      const { told } = await call('create_purchase_order', order([{ product_query: 'pen', quantity: 10 }, { product_query: 'led bulb', quantity: 5 }]));
      expect(shown(told, 'pen')).toEqual(expect.arrayContaining(['PEN01', 'BUL09']));
    });

    it('the new product is added inside the order, with its price, and both are made by one approval', async () => {
      await shop.freshChat();
      await call('create_purchase_order', order([{ product_query: 'Blue Pen', quantity: 10 }, { product_query: 'Camlin Kit', quantity: 5, rate: 70 }]));
      const added = await say('add it as new');
      const priced = await say('90');
      const reply = await say('approve');
      const made = await asSystem(() => shop.prisma.product.findFirst({ where: { companyId: shop.ctx.companyId, description: 'Camlin Kit' }, select: { productCode: true, sellingPrice: true } }));
      expect({ added, priced, reply, code: made?.productCode, price: Number(made?.sellingPrice ?? 0) }).toEqual({ added: anyText(), priced: anyText(), reply: expect.stringMatching(/PO|Purchase order/), code: expect.stringMatching(/\S/), price: 90 });
    });

    it('the open product is settled by typing its code', async () => {
      await shop.freshChat();
      await call('create_purchase_order', order([{ product_query: 'Blue Pen', quantity: 10 }, { product_query: 'neela scale', quantity: 5 }]));
      const reply = await say('RUL01');
      expect({ reply, settled: shop.takes(await shop.waiting(), 'RUL01') }).toEqual({ reply: anyText(), settled: true });
    });

    for (const place of ['purchase order', 'sales order', 'stock question']) {
      it(`${place}: a product kept only in the other store is not called missing`, async () => {
        const { told, task } = await call(...PLACES[place]!('black umbrella'));
        if (holds(task, 'UMB01')) return;
        expect(shown(told, 'black umbrella')).toContain('UMB01');
      });
    }
  });

  describe('adds a product with nothing but what the person said', () => {
    const made = (description: string) => asSystem(() => shop.prisma.product.findFirst({ where: { companyId: shop.ctx.companyId, description }, select: { productCode: true, sellingPrice: true } }));

    it('gives the SKU by itself', async () => {
      await call('create_product', { description: 'Camlin Eraser', selling_price: 5 });
      const reply = await say('approve');
      expect({ reply, code: (await made('Camlin Eraser'))?.productCode }).toEqual({ reply: anyText(), code: expect.stringMatching(/\S/) });
    });
    it('gives the next one its own SKU', async () => {
      await call('create_product', { description: 'Camlin Sharpener', selling_price: 6 });
      const reply = await say('approve');
      const [one, two] = [await made('Camlin Eraser'), await made('Camlin Sharpener')];
      expect({ reply, different: Boolean(one && two && one.productCode !== two.productCode) }).toEqual({ reply: anyText(), different: true });
    });
    it('asks for a missing price and takes the number', async () => {
      await call('create_product', { description: 'Camlin Glue' });
      const asked = await say('25');
      const reply = await say('approve');
      expect({ asked, reply, price: Number((await made('Camlin Glue'))?.sellingPrice ?? 0) }).toEqual({ asked: anyText(), reply: anyText(), price: 25 });
    });
    it('takes a Tamil name', async () => {
      await call('create_product', { description: 'மஞ்சள் தூள் 100g', selling_price: 40 });
      const reply = await say('approve');
      expect({ reply, made: Boolean(await made('மஞ்சள் தூள் 100g')) }).toEqual({ reply: anyText(), made: true });
    });
    it('can be ordered right after it was added', async () => {
      const { told, task } = await call('create_purchase_order', order([{ product_query: 'Camlin Eraser', quantity: 10 }]));
      expect({ told: told.slice(0, 200), drafted: Boolean(task) }).toEqual({ told: anyText(), drafted: true });
    });
    it('says so when the product is already there under the same name', async () => {
      const { told } = await call('create_product', { description: 'Blue Pen', selling_price: 10 });
      expect(told).toMatch(/already|exists/i);
    });
    it('can take the stock in hand with the product', () => {
      const properties = shop.app.get(ToolRegistry).get('create_product')!.inputSchema.properties as Record<string, unknown>;
      expect(Object.keys(properties).join(' ')).toMatch(/stock|quantity/);
    });
    it('three products with one price each need nothing more', async () => {
      const { told, task } = await call('draft_stock_change_from_message', { action: 'add_products', lines: [{ name: 'Doms Crayon', rate: 45 }, { name: 'Doms Marker', rate: 25 }, { name: 'Doms Scale', rate: 12 }] });
      expect({ told, drafted: Boolean(task) }).toEqual({ told: expect.not.stringMatching(/fix these/i), drafted: true });
    });
  });

  it('a name the person corrected once is known the next time', async () => {
    const ask = () => call('draft_stock_change_from_message', { action: 'price_change', lines: [{ name: 'kala pen', rate: 11 }] });
    await ask();
    await call('edit_draft', { edits: [{ op: 'use_product', line: 1, productId: id('PEN02'), label: 'Black Pen (PEN02)' }] });
    const reply = await say('approve');
    const { told, task } = await ask();
    expect({ reply, told: told.slice(0, 300), known: holds(task, 'PEN02') }).toEqual({ reply: anyText(), told: anyText(), known: true });
  });

  describe('tells the AI why a draft could not be made', () => {
    for (const c of REFUSALS) {
      it(c.id, async () => {
        const { told } = await call(c.tool, c.input);
        expect(told).toMatch(c.tells);
      });
    }
  });

  describe('a message while an order waits for approval', () => {
    for (const c of WHILE_WAITING) {
      it(`"${c.said}" ${c.expect}`, async () => {
        const waiting = (await call('create_purchase_order', order([{ product_query: 'Blue Pen', quantity: 40 }]))).task!;
        const before = shop.asked.length;
        const reply = await say(c.said);
        const { status } = await asSystem(() => shop.prisma.agentTask.findUniqueOrThrow({ where: { id: waiting.id }, select: { status: true } }));
        if (c.expect === 'approves') expect({ reply: reply.slice(0, 160), status }).toEqual({ reply: anyText(), status: 'COMPLETED' });
        else if (c.expect === 'cancels') expect({ reply: reply.slice(0, 160), status }).toEqual({ reply: anyText(), status: 'CANCELLED' });
        else expect({ reply: reply.slice(0, 160), heard: shop.asked.length > before || !/needs your approval/.test(reply) }).toEqual({ reply: anyText(), heard: true });
      });
    }
  });

  const extracted = (c: BillCase, n: number) => {
    const value = c.lines.reduce((sum, l) => sum + l.quantity * l.rate, 0);
    return {
      supplier: { name: c.supplier === undefined ? 'Kumar Agencies' : c.supplier, gstin: null, phone: null, address: null },
      invoiceNumber: c.invoiceNumber === undefined ? `INV-${n}` : c.invoiceNumber,
      invoiceDate: null,
      lines: c.lines.map((l) => ({ name: l.name, code: l.code ?? null, hsn: null, quantity: l.quantity, unit: 'pcs', rate: l.rate, discount: null, taxRate: l.taxRate ?? null, taxAmount: null, amount: null, batch: null, expiry: l.expiry ?? null })),
      subtotal: value,
      taxTotal: 0,
      roundOff: null,
      grandTotal: value + (c.off ?? 0),
    };
  };

  describe('a supplier bill photo is finished in the chat', () => {
    for (const [n, c] of BILLS.entries()) {
      it(`[${c.why}] ${c.id}`, async () => {
        const doc = await asSystem(() =>
          shop.prisma.whatsAppIntakeDocument.create({
            data: { companyId: shop.ctx.companyId, waMessageId: `wamid.bill.${shop.ctx.companyId}.${n}`, channelKey: PLATFORM_CHANNEL, phoneNumber: shop.link.phoneNumber, senderKind: 'STAFF', senderUserId: shop.ctx.user.id, docType: 'PURCHASE_BILL', status: 'EXTRACTED', mediaKey: `tenant-${shop.ctx.companyId}/whatsapp-intake/${n}.jpg`, mediaMime: 'image/jpeg', mediaBytes: 1, extracted: extracted(c, n) },
          }),
        );
        shop.billReplies.length = 0;
        await asSystem(() => shop.app.get(IntakeService).evaluateAndAsk(doc.id, true));
        expect(shop.billReplies.join('\n')).not.toMatch(/whatsapp-inbox/);
        expect(shop.billReplies.join('\n')).toMatch(/\[/);
      });
    }
  });

  describe('a supplier bill photo, answered by tapping, ends as a recorded bill', () => {
    // What the person taps under each question; the first choice offered when nothing is said here.
    const CASES: Array<{ id: string; bill: BillCase; taps: RegExp[]; adds: string[] }> = [
      { id: 'a new product and a new supplier', bill: { id: '', why: '', ends: 'chat', supplier: 'Fresh Agencies', lines: [{ name: 'Blue Pen', quantity: 4, rate: 8, taxRate: 0 }, { name: 'Tap Test Glue', quantity: 6, rate: 12, taxRate: 0 }] }, taps: [/new/i], adds: ['Tap Test Glue'] },
      { id: 'a misspelt product', bill: { id: '', why: '', ends: 'chat', lines: [{ name: 'Colget Tooth paste', quantity: 3, rate: 55, taxRate: 0 }] }, taps: [/Colgate/], adds: [] },
      { id: 'no bill number and a total that is off', bill: { id: '', why: '', ends: 'chat', invoiceNumber: null, off: 5, lines: [{ name: 'Blue Pen', quantity: 2, rate: 8, taxRate: 0 }] }, taps: [/./, /./], adds: [] },
    ];
    for (const [n, c] of CASES.entries()) {
      it(c.id, async () => {
        const engine = shop.app.get(IntakeService);
        const doc = await asSystem(() =>
          shop.prisma.whatsAppIntakeDocument.create({
            data: { companyId: shop.ctx.companyId, waMessageId: `wamid.tap.${shop.ctx.companyId}.${n}`, channelKey: PLATFORM_CHANNEL, phoneNumber: shop.link.phoneNumber, senderKind: 'STAFF', senderUserId: shop.ctx.user.id, docType: 'PURCHASE_BILL', status: 'EXTRACTED', mediaKey: `tenant-${shop.ctx.companyId}/whatsapp-intake/t${n}.jpg`, mediaMime: 'image/jpeg', mediaBytes: 1, extracted: extracted(c.bill, 500 + n) },
          }),
        );
        await asSystem(() => shop.prisma.whatsAppIntakeSender.create({ data: { companyId: shop.ctx.companyId, phoneNumber: shop.link.phoneNumber, kind: 'STAFF', userId: shop.ctx.user.id } }).catch(() => undefined));
        shop.billChoices.length = 0;
        await asSystem(() => engine.evaluateAndAsk(doc.id, true));
        const tap = async (wanted: RegExp) => {
          const choices = shop.billChoices.at(-1) ?? [];
          const pick = choices.find((o) => wanted.test(`${o.title} ${o.description ?? ''}`) && !/cancel/i.test(o.title));
          if (!pick) throw new Error(`Nothing to tap like ${wanted}: ${JSON.stringify(choices)}`);
          await asSystem(() => engine.handleInbound({ kind: 'inbound', type: 'choice', choiceId: pick.id, companyId: shop.ctx.companyId, channelKey: PLATFORM_CHANNEL, waMessageId: `wamid.t.${doc.id}.${pick.id}`.slice(0, 120), from: shop.link.phoneNumber }));
        };
        for (const wanted of c.taps) await tap(wanted);
        expect(shop.billReplies.at(-1)).toMatch(/Confirm/);
        await asSystem(() => engine.handleApply({ kind: 'apply', companyId: shop.ctx.companyId, documentId: doc.id, actorUserId: shop.ctx.user.id, via: 'WHATSAPP' }));
        const after = await asSystem(() => shop.prisma.whatsAppIntakeDocument.findUniqueOrThrow({ where: { id: doc.id }, select: { status: true, error: true } }));
        const added = await asSystem(() => shop.prisma.product.count({ where: { companyId: shop.ctx.companyId, description: { in: c.adds } } }));
        expect({ said: shop.billReplies.at(-1), ...after, added }).toEqual({ said: anyText(), status: 'APPLIED', error: null, added: c.adds.length });
      });
    }
  });

  describe('every kind of document in the menu can be read', () => {
    for (const option of DOC_TYPE_OPTIONS) {
      it(option.title, () => {
        expect(SUPPORTED_TYPES.includes(option.type) || Boolean(TYPE_READS[option.type])).toBe(true);
      });
    }
  });
});

describeAi('WhatsApp with the real AI model (e2e)', () => {
  jest.setTimeout(240_000);
  beforeAll(() => {
    shop.orchestrator().provider = shop.realProvider;
    if (!shop.realProvider.isConfigured()) throw new Error('WHATSAPP_REAL_AI=1 needs a chat provider in the environment (AI_PROVIDER, AI_MODEL and its key).');
  });

  for (const c of MESSAGES) {
    it(`${c.id}: ${c.said.join(' > ').replace(/\s+/g, ' ')}`, async () => {
      await shop.freshChat();
      let reply = '';
      for (const said of c.said) reply = await say(said, 90_000);
      const task = await shop.waiting();
      const payload = (task?.payload ?? {}) as Record<string, unknown>;
      const lines = [payload.items, payload.lines].flatMap((l) => (Array.isArray(l) ? (l as Array<Record<string, unknown>>) : []));
      const drafted = Object.fromEntries(Object.keys(c.draft?.lines ?? {}).map((code) => {
        const line = lines.find((l) => l.productId === id(code));
        return [code, line ? Number(line.quantity ?? line.orderQty) : null];
      }));
      expect({ reply, type: c.draft ? (task?.type ?? 'no draft') : '', drafted }).toEqual({ reply: anyText(), type: c.draft ? expect.stringMatching(c.draft.type) : '', drafted: c.draft?.lines ?? {} });
      if (c.reply) expect(reply).toMatch(c.reply);
      if (c.never) expect(reply).not.toMatch(c.never);
    });
  }
});
