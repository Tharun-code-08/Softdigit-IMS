import type { AiConversationRequest } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { REPLIES } from '../src/modules/agent-platform/ai/ai-orchestrator.service';
import { E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { BLOCKS, CANTEEN, CANTEEN_NAMES, CANTEEN_SUPPLIERS, FAILED_REPLIES, FRESH_START, TAUGHT_NAMES, TWO_ORDERS, UNITS, type Block } from './whatsapp-cases/canteen';
import { asSystem, sleep, anyText, WhatsAppShop, type ToolOutcome } from './whatsapp-cases/harness';

/**
 * A canteen that pastes whole documents, in Tamil and English (whatsapp-cases/canteen.ts). In real chats like these the model
 * often answered without calling a tool: it said a product on file was not there, or repeated an earlier failure word for word.
 * So besides the tools, this checks what the system does when the model is lazy: the person must not be told something false,
 * and a message that names everything must become a draft.
 */
const describeDb = E2E_DB_ENABLED ? describe : describe.skip;
const describeAi = E2E_DB_ENABLED && process.env.WHATSAPP_REAL_AI === '1' ? describe : describe.skip;
const shop = new WhatsAppShop({ products: CANTEEN, suppliers: CANTEEN_SUPPLIERS, customers: ['Staff Mess'] });

beforeAll(async () => {
  if (E2E_DB_ENABLED) await shop.open();
}, 300_000);
afterAll(async () => {
  await shop.close();
});

type Line = Record<string, unknown>;
/** The quantity of each product on a draft, whatever shape the draft has. */
const quantities = (payload: unknown, codes: string[]): Record<string, number | null> => {
  const p = (payload ?? {}) as Record<string, unknown>;
  const lines = [p.items, p.lines].flatMap((l) => (Array.isArray(l) ? (l as Line[]) : []));
  return Object.fromEntries(codes.map((code) => {
    const line = lines.find((l) => l.productId === shop.id(code));
    return [code, line ? Number(line.quantity ?? line.orderQty) : null];
  }));
};
/** The call a model that understood the block makes, with the products named as `name` picks them. */
const callFor = (block: Block, name: (code: string) => string): Promise<ToolOutcome> => {
  const items = Object.entries(block.lines).map(([code, quantity]) => ({ product_query: name(code), quantity }));
  if (block.tool === 'create_goods_issue') return shop.call(block.tool, { issue_type: 'Others', other_reason: 'Kitchen usage', items });
  return shop.call(block.tool, block.tool === 'create_goods_receipt' ? { supplier_name: 'M.குமார்', items } : { supplier: 'Anbu Milk', items });
};

describeDb('WhatsApp: a canteen that pastes whole documents (e2e)', () => {
  jest.setTimeout(60_000);
  beforeEach(() => shop.useModel());

  const PLACES: Record<string, (said: string) => [string, Line]> = {
    'purchase order': (s) => ['create_purchase_order', { supplier: 'Anbu Milk', items: [{ product_query: s, quantity: 10 }] }],
    'goods issue': (s) => ['create_goods_issue', { issue_type: 'Production', items: [{ product_query: s, quantity: 1 }] }],
    'goods receipt': (s) => ['create_goods_receipt', { supplier_name: 'M.குமார்', items: [{ product_query: s, quantity: 10 }] }],
    'stock question': (s) => ['check_stock', { query: s }],
    'typed list': (s) => ['draft_stock_change_from_message', { action: 'price_change', lines: [{ name: s, rate: 9 }] }],
  };
  for (const [place, make] of Object.entries(PLACES)) {
    describe(`finds the product: ${place}`, () => {
      for (const c of CANTEEN_NAMES) {
        it(`[${c.why}] "${c.said}" is ${c.wants}`, async () => {
          const { told, task } = await shop.call(...make(c.said));
          if (shop.holds(task, c.wants)) return;
          expect({ told: told.slice(0, 300), shows: shop.shown(told, c.said) }).toEqual({ told: anyText(), shows: expect.arrayContaining([c.wants]) });
        });
      }
    });
  }

  it('the same name under two codes: both are shown', async () => {
    const { told } = await shop.call(...PLACES['purchase order']!('வெங்காயம்'));
    expect(shop.shown(told, 'வெங்காயம்')).toEqual(expect.arrayContaining(['VEG-01', 'SPI-20']));
  });

  describe('a name in another language is asked once, then known', () => {
    for (const { said: name, wants } of TAUGHT_NAMES) {
      it(`"${name}" is ${shop.nameOf(wants)}`, async () => {
        await shop.freshChat();
        const order = () => shop.call('create_purchase_order', { supplier: 'Anbu Milk', items: [{ product_query: name, quantity: 10, rate: 5 }] });
        await order();
        const settled = await shop.say(wants);
        const reply = await shop.say('approve');
        const { told, task } = await order();
        expect({ settled, reply, told, known: shop.takes(task, wants) }).toEqual({ settled: anyText(), reply: anyText(), told: anyText(), known: true });
      });
    }
  });

  describe('takes the unit as it is written', () => {
    for (const { code, written } of UNITS) {
      for (const unit of written) {
        it(`goods issue: ${shop.nameOf(code)} in "${unit}"`, async () => {
          const { told, task } = await shop.call('create_goods_issue', { issue_type: 'Production', items: [{ product_query: code, quantity: 5, unit }] });
          expect({ told: told.slice(0, 200), drafted: quantities(task?.payload, [code]) }).toEqual({ told: anyText(), drafted: { [code]: 5 } });
        });
      }
    }
  });

  describe('a whole document, understood by the model', () => {
    for (const block of BLOCKS) {
      it(`${block.id}: by code`, async () => {
        const { told, task } = await callFor(block, (code) => code);
        expect({ told: told.slice(0, 200), drafted: quantities(task?.payload, Object.keys(block.lines)) }).toEqual({ told: anyText(), drafted: block.lines });
      });
    }
    it('van rent goes on the receipt, or the person is asked about it', async () => {
      const { told, task } = await shop.call('create_goods_receipt', { supplier_name: 'M.குமார்', items: [{ product_query: 'VEG-02', quantity: 22, purchase_rate: 20 }, { product_query: 'Van Rent', quantity: 1, purchase_rate: 800 }] });
      expect({ told: told.slice(0, 200), keepsGoods: shop.holds(task, 'VEG-02'), rent: JSON.stringify(task?.payload ?? '').includes('800') }).toEqual({ told: anyText(), keepsGoods: true, rent: true });
    });
    it('every unknown name of a long list is asked about at once', async () => {
      const items = [...['முள்ளங்கி', 'அவரை', 'பீட்ரூட்', 'புதினா'].map((name) => ({ product_query: name, quantity: 3 })), { product_query: 'தக்காளி', quantity: 11 }];
      const { told, task } = await shop.call('create_goods_issue', { issue_type: 'Production', items });
      const seen = `${told} ${JSON.stringify(task?.payload ?? '')}`;
      expect({ asked: ['முள்ளங்கி', 'அவரை', 'பீட்ரூட்', 'புதினா'].filter((name) => seen.includes(name)).length, keeps: shop.holds(task, 'VEG-02') }).toEqual({ asked: 4, keeps: true });
    });
  });

  /** What the model really answered in chats like these, without calling any tool. */
  const LAZY: Record<string, (request: AiConversationRequest) => string> = {
    'says a draft is ready': () => 'Purchase order draft is ready for your review. Reply *approve* to create it.',
    'says the code is not on file': (r) => `I couldn't find "${/(?:VEG|MLK|SPI|PUL|BIS|OIL)-\d\d/.exec(r.userMessage)?.[0] ?? 'that product'}" in your product list. Could you give me the exact product name or code?`,
    'repeats an old failure': () => REPLIES.noDraftMade,
  };
  describe('a whole document, and a model that calls no tool', () => {
    for (const [lazy, answer] of Object.entries(LAZY)) {
      for (const block of BLOCKS) {
        it(`${lazy}: "${block.id}" still becomes a draft`, async () => {
          await shop.freshChat();
          shop.useModel(answer);
          const reply = await shop.say(block.text);
          const task = await shop.waiting();
          expect({ reply: reply.slice(0, 200), drafted: quantities(task?.payload, Object.keys(block.lines)) }).toEqual({ reply: anyText(), drafted: block.lines });
        });
      }
    }
    for (const code of ['SPI-01', 'BIS-01', 'spi-02']) {
      it(`never says "${code}" is not there when it is`, async () => {
        await shop.freshChat();
        shop.useModel(() => `I couldn't find "${code}" in your product list. Could you give me the exact product name or code?`);
        expect(await shop.say(code)).not.toMatch(/couldn[’']t find/i);
      });
    }
  });

  describe('a failure is not fed back to the model', () => {
    it('its own failed replies are left out of what it reads next', async () => {
      await shop.freshChat();
      shop.useModel(LAZY['says a draft is ready']!);
      await shop.say(BLOCKS[0]!.text);
      await shop.say('Do a draft');
      shop.useModel(LAZY['says the code is not on file']!);
      await shop.say('SPI-01');
      shop.useModel();
      await shop.say('what is the price of கடுகு');
      const read = shop.asked.at(-1)!.history.filter((h) => h.role === 'assistant').map((h) => h.text);
      expect(read.filter((text) => FAILED_REPLIES.some((pattern) => pattern.test(text)))).toEqual([]);
    });
    for (const said of FRESH_START) {
      it(`"${said}" starts again with nothing remembered`, async () => {
        await shop.freshChat();
        await shop.say('what is the price of கடுகு');
        await shop.say(said);
        shop.asked.length = 0;
        await shop.say('what is the price of தக்காளி');
        expect(JSON.stringify(shop.asked.at(-1)?.history ?? [])).not.toContain('கடுகு');
      });
    }
    it('"Start up fresh" drops the draft that waits', async () => {
      await shop.freshChat();
      const waiting = (await callFor(BLOCKS[0]!, (code) => code)).task;
      await shop.say('Start up fresh');
      expect({ had: Boolean(waiting), waits: Boolean(await shop.waiting()) }).toEqual({ had: true, waits: false });
    });
  });

  it('two messages sent at once are both answered', async () => {
    await shop.freshChat();
    shop.useModel(async () => {
      await sleep(1500);
      return 'Okay, noted.';
    });
    const before = (await shop.replies()).length;
    await Promise.all([shop.send('price of கடுகு'), shop.send('price of தக்காளி')]);
    for (let i = 0; i < 200 && (await shop.replies()).length < before + 2; i += 1) await sleep(100);
    const said = (await shop.replies()).slice(before).map((m) => m.body ?? '');
    expect({ count: said.length, refused: said.filter((s) => /still being answered/i.test(s)) }).toEqual({ count: 2, refused: [] });
  });
});

describeAi('WhatsApp canteen with the real AI model (e2e)', () => {
  jest.setTimeout(300_000);
  beforeAll(() => {
    shop.orchestrator().provider = shop.realProvider;
    if (!shop.realProvider.isConfigured()) throw new Error('WHATSAPP_REAL_AI=1 needs a chat provider in the environment (AI_PROVIDER, AI_MODEL and its key).');
  });
  const drafted = async (block: Block) => quantities((await shop.waiting())?.payload, Object.keys(block.lines));

  for (const block of BLOCKS) {
    it(`${block.id}`, async () => {
      await shop.freshChat();
      const reply = await shop.say(block.text, 90_000);
      expect({ reply, drafted: await drafted(block) }).toEqual({ reply: anyText(), drafted: block.lines });
    });
    it(`${block.id}, after two failed replies in the chat`, async () => {
      await shop.freshChat();
      await asSystem(() =>
        shop.prisma.message.createMany({
          data: [0, 1].flatMap((i) => [
            { conversationId: shop.conversation.id, direction: 'IN' as const, body: 'Do a draft', createdAt: new Date(Date.now() - 60_000 + i * 2000) },
            { conversationId: shop.conversation.id, direction: 'OUT' as const, body: REPLIES.noDraftMade, createdAt: new Date(Date.now() - 59_000 + i * 2000) },
          ]),
        }),
      );
      const reply = await shop.say(block.text, 90_000);
      expect({ reply, drafted: await drafted(block) }).toEqual({ reply: anyText(), drafted: block.lines });
    });
  }
  it('two orders in one message', async () => {
    await shop.freshChat();
    const reply = await shop.say(TWO_ORDERS, 90_000);
    expect({ reply, first: shop.holds(await shop.waiting(), 'MLK-02') }).toEqual({ reply: expect.stringMatching(/second|both|two|2/i), first: true });
  });
});
