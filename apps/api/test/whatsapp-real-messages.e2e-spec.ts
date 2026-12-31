import type { INestApplication } from '@nestjs/common';
import { MessageDirection, type AgentTask, type Conversation, type UserChannelLink } from '@prisma/client';
import type { RequestUser } from '../src/common/types/request-user';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AiOrchestratorService } from '../src/modules/agent-platform/ai/ai-orchestrator.service';
import type { AiConversationRequest, AiProvider, AiToolCall, AiToolResult } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { ToolRegistry, type AgentToolContext } from '../src/modules/agent-platform/ai/tools/tool-registry';
import { ConversationService } from '../src/modules/agent-platform/conversation/conversation.service';
import { LinkService } from '../src/modules/agent-platform/link/link.service';
import { IntakeChannelsService } from '../src/modules/whatsapp-intake/intake-channels.service';
import { DOC_TYPE_OPTIONS, PLATFORM_CHANNEL, SUPPORTED_TYPES, TYPE_READS } from '../src/modules/whatsapp-intake/intake.constants';
import { IntakeService } from '../src/modules/whatsapp-intake/intake.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';
import { AMBIGUOUS, BILLS, CUSTOMERS, NAMES, NEW_GOODS, NOT_THE_SAME, PRODUCTS, REFUSALS, SUPPLIERS, WHILE_WAITING, type BillCase } from './whatsapp-cases/cases';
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
const asSystem = <T>(fn: () => PromiseLike<T>) => TenantContext.runWithSystemAccess(async () => await fn());
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Dispatch = (ctx: AgentToolContext, call: AiToolCall, offered: ReadonlySet<string>) => Promise<AiToolResult>;

let app: INestApplication;
let prisma: PrismaService;
let ctx: WorkflowContext;
let user: RequestUser;
let link: UserChannelLink;
let conversation: Conversation;
let realProvider: AiProvider;
let modelCalls = 0;
let sent = 0;
const ids = new Map<string, string>();
const billReplies: string[] = [];

const id = (code: string): string => {
  const found = ids.get(code);
  if (!found) throw new Error(`No product ${code} in the test shop`);
  return found;
};
const nameOf = (code: string) => PRODUCTS.find((x) => x.code === code)!.name;
const orchestrator = () => app.get(AiOrchestratorService) as unknown as { provider: AiProvider; dispatchTool: Dispatch };

/** The product codes a text shows, by code or by the name on file; the words the person sent are not counted. */
const shown = (text: string, said: string): string[] => {
  const rest = text.split(`"${said}"`).join(' ').split(JSON.stringify(said).slice(1, -1)).join(' ');
  return PRODUCTS.filter((x) => rest.includes(x.code) || rest.includes(x.name) || rest.includes(id(x.code))).map((x) => x.code);
};

/** Calls a tool as the assistant does: same person, same permissions, same store names, same error words. */
async function call(tool: string, input: Record<string, unknown>): Promise<{ told: string; isError: boolean; task: AgentTask | null }> {
  const registry = app.get(ToolRegistry);
  const last = await asSystem(() => prisma.agentTask.findFirst({ where: { companyId: ctx.companyId }, orderBy: { taskNumber: 'desc' }, select: { taskNumber: true } }));
  const out = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, () =>
    orchestrator().dispatchTool(
      { user, companyId: ctx.companyId, conversationId: conversation.id, linkId: link.id, turnId: undefined },
      { id: 'call-1', name: tool, input },
      new Set(registry.listFor(user, {}).map((t) => t.name)),
    ),
  );
  const task = await asSystem(() =>
    prisma.agentTask.findFirst({ where: { companyId: ctx.companyId, status: 'WAITING_APPROVAL', taskNumber: { gt: last?.taskNumber ?? 0 } }, orderBy: { taskNumber: 'desc' } }),
  );
  return { told: out.content, isError: Boolean(out.isError), task };
}

const holds = (task: AgentTask | null, code: string) => Boolean(task && JSON.stringify(task.payload).includes(id(code)));
const replies = () => asSystem(() => prisma.message.findMany({ where: { conversationId: conversation.id, direction: MessageDirection.OUT }, orderBy: { createdAt: 'asc' }, select: { body: true } }));

/** Sends a WhatsApp message and returns the reply. */
async function say(text: string, waitMs = 20_000): Promise<string> {
  const before = (await replies()).length;
  sent += 1;
  await asSystem(() => app.get(ConversationService).handleInboundText({ waMessageId: `wamid.${link.phoneNumber}.${sent}`, from: link.phoneNumber, text, timestamp: new Date() }));
  for (let waited = 0; waited < waitMs; waited += 50) {
    const all = await replies();
    if (all.length > before) return all.at(-1)!.body ?? '';
    await sleep(50);
  }
  throw new Error(`No reply to "${text}"`);
}

const stub: AiProvider = {
  name: 'anthropic',
  isConfigured: () => true,
  supportsAttachments: false,
  runConversation: async (request: AiConversationRequest) => {
    modelCalls += 1;
    return { text: 'Okay, noted.', usage: { inputTokens: 1, outputTokens: 1 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn', model: request.model };
  },
};

async function setUp(): Promise<void> {
  app = await createE2eApp();
  prisma = app.get(PrismaService);
  ctx = await seedWorkflowMasterData(app);
  const second = await asSystem(async () => {
    await prisma.shop.update({ where: { id: ctx.shopId }, data: { shopName: 'Main Store' } });
    return prisma.shop.create({
      data: { shopNumber: `S2-${ctx.companyId.slice(0, 8)}`, shopName: 'Second Store', address: '3 Side Road', contactPerson: 'Lead', mobile: '+919876500000', email: `second-${ctx.companyId.slice(0, 8)}@e2e.local`, companyId: ctx.companyId, isActive: true },
    });
  });
  const api = authed(app, ctx.token);
  const post = async (path: string, body: Record<string, unknown>) => {
    const res = await api.post(`/api/v1/${path}`).send(body);
    if (res.status >= 300) throw new Error(`Could not set up ${path} ${JSON.stringify(body).slice(0, 200)}: ${res.status} ${JSON.stringify(res.body).slice(0, 600)}`);
    return unwrap<{ id: string }>(res.body);
  };
  const secondLocation = await post('storage-locations', { shopId: second.id, code: 'SHELF', name: 'Shelf' });
  for (const product of PRODUCTS) {
    const inSecond = product.store === 'second';
    const made = await post('products', {
      productCode: product.code,
      description: product.name,
      uom: product.uom,
      category: product.category,
      purchasePrice: product.buy,
      sellingPrice: product.sell,
      gstRate: 0,
      plants: [{ shopId: inSecond ? second.id : ctx.shopId, storageLocationId: inSecond ? secondLocation.id : ctx.storageLocationId, openingStock: 0, minStockLevel: 5 }],
    });
    ids.set(product.code, made.id);
    await asSystem(async () => {
      if (product.barcode) await prisma.productBarcode.create({ data: { productId: made.id, companyId: ctx.companyId, barcode: product.barcode, barcodeType: 'EAN13', isPrimary: true } });
      if (product.inactive) await prisma.product.update({ where: { id: made.id }, data: { isActive: false } });
    });
  }
  for (const [i, supplierName] of SUPPLIERS.entries()) await post('suppliers', { supplierCode: `WS${i}-${ctx.companyId.slice(0, 6)}`, supplierName, phone: `+9198765432${10 + i}` });
  for (const [i, customerName] of CUSTOMERS.entries()) await post('customers', { customerCode: `WC${i}-${ctx.companyId.slice(0, 6)}`, customerName, phone: `+9198765433${10 + i}`, shopId: ctx.shopId });

  const phone = `9199${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;
  await asSystem(async () => {
    link = await prisma.userChannelLink.create({ data: { userId: ctx.user.id, companyId: ctx.companyId, channel: 'WHATSAPP', phoneNumber: phone, status: 'ACTIVE', verifiedAt: new Date() } });
    conversation = await prisma.conversation.create({ data: { companyId: ctx.companyId, userChannelLinkId: link.id, lastMessageAt: new Date() } });
    const built = await app.get(LinkService).buildRequestUser(link);
    if (!built) throw new Error('The test owner has no WhatsApp user');
    user = built;
  });
  realProvider = orchestrator().provider;
  jest.spyOn(app.get(IntakeChannelsService), 'send').mockImplementation(async (_company, _channel, _to, message) => {
    billReplies.push(`${message.text}${'buttons' in message ? ` [${message.buttons.map((b) => b.title).join('] [')}]` : ''}`);
    return true;
  });
}

beforeAll(async () => {
  if (E2E_DB_ENABLED) await setUp();
}, 300_000);

afterAll(async () => {
  jest.restoreAllMocks();
  await app?.close();
});

describeDb('WhatsApp: can a shopkeeper finish the job (e2e)', () => {
  jest.setTimeout(60_000);
  beforeAll(() => {
    orchestrator().provider = stub;
  });

  const order = (items: Array<Record<string, unknown>>) => ({ supplier: 'Kumar Agencies', items });
  /** Every place a product is named in a chat, with the call it becomes. */
  const PLACES: Record<string, (said: string) => [string, Record<string, unknown>]> = {
    'purchase order': (s) => ['create_purchase_order', order([{ product_query: s, quantity: 10 }])],
    'sales order': (s) => ['create_sales_order', { customer_query: 'Asha Stores', items: [{ product_query: s, quantity: 10 }] }],
    'goods receipt': (s) => ['create_goods_receipt', { supplier_name: 'Kumar Agencies', items: [{ product_query: s, quantity: 10 }] }],
    'goods issue': (s) => ['create_goods_issue', { issue_type: 'Production', items: [{ product_query: s, quantity: 1 }] }],
    'write-off': (s) => ['write_off_stock', { product_query: s, quantity: 1, reason: 'damaged' }],
    'stock transfer': (s) => ['create_stock_transfer', { from_shop: 'Main Store', to_shop: 'Second Store', items: [{ product_query: s, quantity: 1 }] }],
    'price change': (s) => ['update_product', { product_query: s, selling_price: 99 }],
    'remove product': (s) => ['remove_product', { product_query: s }],
    'stock question': (s) => ['check_stock', { query: s }],
    'product search': (s) => ['search_products', { search: s }],
    'typed list': (s) => ['draft_stock_change_from_message', { action: 'price_change', lines: [{ name: s, rate: 99 }] }],
  };

  for (const [place, make] of Object.entries(PLACES)) {
    describe(`finds the product: ${place}`, () => {
      for (const c of NAMES) {
        it(`[${c.why}] "${c.said}" is ${nameOf(c.wants)}`, async () => {
          const { told, task } = await call(...make(c.said));
          if (holds(task, c.wants)) return;
          expect({ told: told.slice(0, 300), shows: shown(told, c.said) }).toEqual({ told: expect.any(String), shows: expect.arrayContaining([c.wants]) });
        });
      }
    });

    describe(`shows every product that fits: ${place}`, () => {
      for (const c of AMBIGUOUS) {
        it(`"${c.said}" could be ${c.fits.length} products`, async () => {
          const { told, task } = await call(...make(c.said));
          const onDraft = c.fits.filter((code) => holds(task, code));
          // One picked for the person is wrong; the list draft offers all of them on the draft itself.
          if (onDraft.length === 1) throw new Error(`${onDraft[0]} was picked for the person: ${told.slice(0, 200)}`);
          expect({ told: told.slice(0, 200), shows: [...new Set([...shown(told, c.said), ...onDraft])] }).toEqual({ told: expect.any(String), shows: expect.arrayContaining(c.fits) });
        });
      }
    });
  }

  describe('never takes another size, colour or a removed product', () => {
    for (const place of ['purchase order', 'sales order', 'goods issue', 'write-off']) {
      for (const c of NOT_THE_SAME) {
        it(`${place}: "${c.said}"`, async () => {
          const { told, task } = await call(...PLACES[place]!(c.said));
          expect({ told: told.slice(0, 200), taken: c.never.filter((code) => holds(task, code)) }).toEqual({ told: expect.any(String), taken: [] });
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
          expect({ told: told.slice(0, 200), kept: holds(task, 'PEN01') && holds(task, 'RUL01'), waits: JSON.stringify(task?.payload ?? '').includes(goods) }).toEqual({ told: expect.any(String), kept: true, waits: true });
        });
      }
    }

    it('one misspelt line out of ten does not lose the other nine', async () => {
      const items = [...PRODUCTS.slice(0, 9).map((x) => ({ product_query: x.name, quantity: 5 })), { product_query: 'colget toothpaste', quantity: 5 }];
      const { told, task } = await call('create_purchase_order', order(items));
      expect({ told: told.slice(0, 200), kept: PRODUCTS.slice(0, 9).filter((x) => holds(task, x.code)).length }).toEqual({ told: expect.any(String), kept: 9 });
    });

    it('two unclear products are asked about together', async () => {
      const { told } = await call('create_purchase_order', order([{ product_query: 'pen', quantity: 10 }, { product_query: 'led bulb', quantity: 5 }]));
      expect(shown(told, 'pen')).toEqual(expect.arrayContaining(['PEN01', 'BUL09']));
    });

    it('adding the new product does not throw away the order that waits', async () => {
      const waiting = (await call('create_purchase_order', order([{ product_query: 'Blue Pen', quantity: 10 }]))).task!;
      await call('create_product', { description: 'Camlin Kit', selling_price: 90 });
      const after = await asSystem(() => prisma.agentTask.findUniqueOrThrow({ where: { id: waiting.id }, select: { status: true } }));
      expect(after.status).toBe('WAITING_APPROVAL');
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
    const made = (description: string) => asSystem(() => prisma.product.findFirst({ where: { companyId: ctx.companyId, description }, select: { productCode: true, sellingPrice: true } }));

    it('gives the SKU by itself', async () => {
      await call('create_product', { description: 'Camlin Eraser', selling_price: 5 });
      const reply = await say('approve');
      expect({ reply, code: (await made('Camlin Eraser'))?.productCode }).toEqual({ reply: expect.any(String), code: expect.stringMatching(/\S/) });
    });
    it('gives the next one its own SKU', async () => {
      await call('create_product', { description: 'Camlin Sharpener', selling_price: 6 });
      const reply = await say('approve');
      const [one, two] = [await made('Camlin Eraser'), await made('Camlin Sharpener')];
      expect({ reply, different: Boolean(one && two && one.productCode !== two.productCode) }).toEqual({ reply: expect.any(String), different: true });
    });
    it('asks for a missing price and takes the number', async () => {
      await call('create_product', { description: 'Camlin Glue' });
      const asked = await say('25');
      const reply = await say('approve');
      expect({ asked, reply, price: Number((await made('Camlin Glue'))?.sellingPrice ?? 0) }).toEqual({ asked: expect.any(String), reply: expect.any(String), price: 25 });
    });
    it('takes a Tamil name', async () => {
      await call('create_product', { description: 'மஞ்சள் தூள் 100g', selling_price: 40 });
      const reply = await say('approve');
      expect({ reply, made: Boolean(await made('மஞ்சள் தூள் 100g')) }).toEqual({ reply: expect.any(String), made: true });
    });
    it('can be ordered right after it was added', async () => {
      const { told, task } = await call('create_purchase_order', order([{ product_query: 'Camlin Eraser', quantity: 10 }]));
      expect({ told: told.slice(0, 200), drafted: Boolean(task) }).toEqual({ told: expect.any(String), drafted: true });
    });
    it('says so when the product is already there under the same name', async () => {
      const { told } = await call('create_product', { description: 'Blue Pen', selling_price: 10 });
      expect(told).toMatch(/already|exists/i);
    });
    it('can take the stock in hand with the product', () => {
      const properties = app.get(ToolRegistry).get('create_product')!.inputSchema.properties as Record<string, unknown>;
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
    expect({ reply, told: told.slice(0, 300), known: holds(task, 'PEN02') }).toEqual({ reply: expect.any(String), told: expect.any(String), known: true });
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
        const before = modelCalls;
        const reply = await say(c.said);
        const { status } = await asSystem(() => prisma.agentTask.findUniqueOrThrow({ where: { id: waiting.id }, select: { status: true } }));
        if (c.expect === 'approves') expect({ reply: reply.slice(0, 160), status }).toEqual({ reply: expect.any(String), status: 'COMPLETED' });
        else if (c.expect === 'cancels') expect({ reply: reply.slice(0, 160), status }).toEqual({ reply: expect.any(String), status: 'CANCELLED' });
        else expect({ reply: reply.slice(0, 160), heard: modelCalls > before || !/needs your approval/.test(reply) }).toEqual({ reply: expect.any(String), heard: true });
      });
    }
  });

  describe('a supplier bill photo is finished in the chat', () => {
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
    for (const [n, c] of BILLS.entries()) {
      it(`[${c.why}] ${c.id}`, async () => {
        const doc = await asSystem(() =>
          prisma.whatsAppIntakeDocument.create({
            data: { companyId: ctx.companyId, waMessageId: `wamid.bill.${ctx.companyId}.${n}`, channelKey: PLATFORM_CHANNEL, phoneNumber: link.phoneNumber, senderKind: 'STAFF', senderUserId: ctx.user.id, docType: 'PURCHASE_BILL', status: 'EXTRACTED', mediaKey: `tenant-${ctx.companyId}/whatsapp-intake/${n}.jpg`, mediaMime: 'image/jpeg', mediaBytes: 1, extracted: extracted(c, n) },
          }),
        );
        billReplies.length = 0;
        await asSystem(() => app.get(IntakeService).evaluateAndAsk(doc.id, true));
        expect(billReplies.join('\n')).not.toMatch(/whatsapp-inbox/);
        expect(billReplies.join('\n')).toMatch(/\[/);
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
    orchestrator().provider = realProvider;
    if (!realProvider.isConfigured()) throw new Error('WHATSAPP_REAL_AI=1 needs a chat provider in the environment (AI_PROVIDER, AI_MODEL and its key).');
  });

  for (const c of MESSAGES) {
    it(`${c.id}: ${c.said.join(' > ').replace(/\s+/g, ' ')}`, async () => {
      // A new chat for each case, so one cannot help or spoil the next.
      await asSystem(async () => {
        await prisma.agentTask.updateMany({ where: { companyId: ctx.companyId, status: 'WAITING_APPROVAL' }, data: { status: 'CANCELLED' } });
        await prisma.conversation.updateMany({ where: { companyId: ctx.companyId }, data: { status: 'CLOSED' } });
        conversation = await prisma.conversation.create({ data: { companyId: ctx.companyId, userChannelLinkId: link.id, lastMessageAt: new Date() } });
      });
      let reply = '';
      for (const said of c.said) reply = await say(said, 90_000);
      const task = await asSystem(() => prisma.agentTask.findFirst({ where: { conversationId: conversation.id, status: 'WAITING_APPROVAL' }, orderBy: { taskNumber: 'desc' } }));
      const payload = (task?.payload ?? {}) as Record<string, unknown>;
      const lines = [payload.items, payload.lines].flatMap((l) => (Array.isArray(l) ? (l as Array<Record<string, unknown>>) : []));
      const drafted = Object.fromEntries(Object.keys(c.draft?.lines ?? {}).map((code) => {
        const line = lines.find((l) => l.productId === id(code));
        return [code, line ? Number(line.quantity ?? line.orderQty) : null];
      }));
      expect({ reply, type: c.draft ? (task?.type ?? 'no draft') : '', drafted }).toEqual({ reply: expect.any(String), type: c.draft ? expect.stringMatching(c.draft.type) : '', drafted: c.draft?.lines ?? {} });
      if (c.reply) expect(reply).toMatch(c.reply);
      if (c.never) expect(reply).not.toMatch(c.never);
    });
  }
});
