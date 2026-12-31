import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AiConversationRequest, AiProvider } from '../../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { E2E_DB_ENABLED } from '../helpers/e2e-bootstrap';
import { ProductsService } from '../../src/modules/products/products.service';
import { anyText, asSystem, WhatsAppShop, type ShopSetup } from './harness';
import type { MessageCase } from './messages';

/**
 * Whole messages through the real chat model, as production sends them: `npm run test:aws -- --real-ai` (`--real-ai=few` for two of
 * each file, `--real-ai=po-hindi,hist-` for these (a name ending in "-" is all that start so), three times each: a model does not answer the same way every time). Without WHATSAPP_REAL_AI every case is skipped, so the usual runs never pay for a model.
 *
 * What the model did for each message (its tools, their answers, the tokens) is written beside the test report.
 */
const MODE = process.env.WHATSAPP_REAL_AI ?? '';
/** Dollars one file may spend; the rest of its messages then fail at once. */
const FILE_LIMIT = Number(process.env.WHATSAPP_REAL_AI_LIMIT ?? 1);

type Call = { tool: string; input: unknown; answer: string; isError: boolean };
type Turn = { calls: Call[]; text: string; inputTokens: number; outputTokens: number; rounds: number };

export function checkWithRealAi(name: string, setup: ShopSetup, all: MessageCase[], stock: Record<string, number>): void {
  const chosen = MODE.split(',');
  const cases = MODE === 'all' ? all : MODE === 'few' ? all.slice(0, 2) : all.filter((c) => chosen.some((x) => x === c.id || (x.endsWith('-') && c.id.startsWith(x)))).flatMap((c) => [c, c, c]);
  const shop = new WhatsAppShop(setup);
  let turns: Turn[] = [];
  let spent = 0;

  (E2E_DB_ENABLED && MODE && cases.length ? describe : describe.skip)(`WhatsApp with the real AI model: ${name} (e2e)`, () => {
    jest.setTimeout(240_000);
    beforeAll(async () => {
      await shop.open();
      if (!shop.realProvider.isConfigured()) throw new Error('WHATSAPP_REAL_AI needs a chat provider in the environment (AI_PROVIDER, AI_MODEL and its key).');
      await asSystem(() => shop.app.get(ProductsService).setStockOnHand(shop.user, shop.ctx.shopId, Object.entries(stock).map(([code, quantity]) => ({ productId: shop.id(code), quantity })), 'Counted'));
      shop.orchestrator().provider = watched(shop.realProvider);
    }, 300_000);
    afterAll(() => shop.close());

    /** The real provider, with what it does written down. */
    function watched(real: AiProvider): AiProvider {
      const runConversation = async (request: AiConversationRequest) => {
        if (spent >= FILE_LIMIT) throw new Error(`This file has spent its $${FILE_LIMIT} on the model`);
        const calls: Call[] = [];
        const out = await real.runConversation({
          ...request,
          executeTool: async (call) => {
            const answer = await request.executeTool(call);
            calls.push({ tool: call.name, input: call.input, answer: answer.content.slice(0, 1500), isError: Boolean(answer.isError) });
            return answer;
          },
        });
        const price = (JSON.parse(process.env.AI_MODEL_PRICES || '{}') as Record<string, { input: number; output: number }>)[request.model] ?? { input: 0, output: 0 };
        spent += (out.usage.inputTokens * price.input + out.usage.outputTokens * price.output) / 1e12;
        turns.push({ calls, text: out.text, ...out.usage, rounds: out.toolRounds ?? 0 });
        return out;
      };
      return Object.create(real, { runConversation: { value: runConversation } }) as AiProvider;
    }

    // A file with none of the chosen messages still needs a test, or Jest calls it empty.
    if (!cases.length) it('has none of the chosen messages', () => undefined);
    for (const c of cases) {
      it(`${c.id}: ${c.said.join(' > ').replace(/\s+/g, ' ')}`, async () => {
        await shop.freshChat();
        const started = Date.now() - 3_600_000;
        const earlier = (c.before ?? []).flatMap(([person, assistant], i) => [
          { conversationId: shop.conversation.id, direction: 'IN' as const, body: person, createdAt: new Date(started + i * 60_000) },
          { conversationId: shop.conversation.id, direction: 'OUT' as const, body: assistant, createdAt: new Date(started + i * 60_000 + 5_000) },
        ]);
        if (earlier.length) await asSystem(() => shop.prisma.message.createMany({ data: earlier }));
        turns = [];
        const before = spent;
        const replies: string[] = [];
        let drafted: Record<string, number | null> = {};
        let type = '';
        try {
          for (const said of c.said) replies.push(await shop.say(said, 120_000));
          const task = await shop.waiting();
          const payload = (task?.payload ?? {}) as Record<string, unknown>;
          const lines = [payload.items, payload.lines].flatMap((l) => (Array.isArray(l) ? (l as Array<Record<string, unknown>>) : []));
          type = c.draft ? (task?.type ?? 'no draft') : '';
          drafted = Object.fromEntries(Object.keys(c.draft?.lines ?? {}).map((code) => {
            const line = lines.find((l) => l.productId === shop.id(code) && l.removed !== true);
            return [code, line ? Number(line.quantity ?? line.orderQty) : null];
          }));
        } finally {
          const folder = process.env.WHATSAPP_REAL_AI_REPORT;
          if (folder) appendFileSync(join(folder, `real-ai-${name.replace(/\W+/g, '-')}.jsonl`), `${JSON.stringify({ id: c.id, said: c.said, replies, type, drafted, turns, dollars: Math.round((spent - before) * 1e6) / 1e6 })}\n`);
        }
        const reply = replies.at(-1) ?? '';
        expect({ reply, type, drafted }).toEqual({ reply: anyText(), type: c.draft ? expect.stringMatching(c.draft.type) : '', drafted: c.draft?.lines ?? {} });
        if (c.reply) expect(reply).toMatch(c.reply);
        if (c.never) expect(reply).not.toMatch(c.never);
      });
    }
  });
}
