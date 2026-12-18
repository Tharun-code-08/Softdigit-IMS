import { IN_APP_FULL_PROMPT } from '../ai-orchestrator.service';
import type { AiConversationRequest, AiConversationResult, AiProvider } from '../provider/ai-provider.interface';
import { GOLDEN_CASES, REPORT_TOOLS, type GoldenCase } from './golden-cases';
import { goldenToolDefs, plainNumbers, runGoldenCase, scoreGolden } from './golden-runner';

/** A model that makes the given calls, then says `reply`. */
function scripted(calls: { name: string; input?: Record<string, unknown> }[], reply: string): AiProvider {
  return {
    name: 'scripted',
    isConfigured: () => true,
    runConversation: async (req: AiConversationRequest): Promise<AiConversationResult> => {
      for (const [i, c] of calls.entries()) await req.executeTool({ id: `t${i}`, name: c.name, input: c.input ?? {} });
      return { text: reply, usage: { inputTokens: 1, outputTokens: 1 }, toolCallCount: calls.length, toolErrorCount: 0, toolRounds: calls.length ? 1 : 0, stopReason: 'end_turn' };
    },
  } as unknown as AiProvider;
}

const byId = (id: string): GoldenCase => GOLDEN_CASES.find((c) => c.id === id)!;
const run = async (id: string, provider: AiProvider) => scoreGolden(byId(id), await runGoldenCase(provider, 'test', byId(id)));

describe('chat golden cases: the set itself', () => {
  const tools = new Set(goldenToolDefs().map((t) => t.name));

  it('has unique ids and covers money, GST, stock, purchase, sales, follow-ups and a boundary', () => {
    expect(new Set(GOLDEN_CASES.map((c) => c.id)).size).toBe(GOLDEN_CASES.length);
    expect(new Set(GOLDEN_CASES.map((c) => c.area))).toEqual(new Set(['money', 'gst', 'stock', 'purchase', 'sales', 'followup', 'boundary']));
  });

  it('only names tools the model is really offered', () => {
    for (const c of GOLDEN_CASES) {
      for (const name of [...(c.expectTools ?? []), ...(c.forbidTools ?? []), ...Object.keys(c.expectArgs ?? {}), ...Object.keys(c.fixtures)]) {
        expect({ case: c.id, name, offered: tools.has(name) }).toEqual({ case: c.id, name, offered: true });
      }
    }
  });

  it('every new report tool is offered and named in the prompt, so the model can choose it', () => {
    for (const name of REPORT_TOOLS) {
      expect(tools.has(name)).toBe(true);
      expect(IN_APP_FULL_PROMPT).toContain(name);
    }
  });
});

describe('chat golden cases: the scoring', () => {
  it('passes a right answer, and reads Indian number formats', async () => {
    const good = scripted([{ name: 'customer_dues' }], 'Customers owe **₹1,48,250** in all, **₹61,000** of it overdue. Biggest: Asha Stores.');
    expect(await run('dues-overdue', good)).toEqual({ id: 'dues-overdue', pass: true, failures: [] });
    expect(plainNumbers('₹1,48,250 and 3 items')).toBe('148250 and 3 items');
  });

  it('fails an answer that skipped the tool and gave a figure from nowhere', async () => {
    const score = await run('dues-overdue', scripted([], 'About ₹1,00,000 is overdue.'));
    expect(score.pass).toBe(false);
    expect(score.failures).toEqual(expect.arrayContaining(['did not call customer_dues', expect.stringContaining('missing "148250"')]));
  });

  it('fails a made-up total and a wrong branch', async () => {
    const wrongTotal = await run('payables', scripted([{ name: 'supplier_payables' }], 'Acme Foods ₹52,000 and Bharat Paper ₹18,500: ₹75,000 in all.'));
    expect(wrongTotal.failures).toEqual([expect.stringContaining('"75000"')]);
    const wrongBranch = await run('low-stock-branch', scripted([{ name: 'warehouses' }, { name: 'low_stock', input: { shop_id: 's-pune' } }], 'Wrong Branch Item is low.'));
    expect(wrongBranch.pass).toBe(false);
  });

  it('fails a GST answer that did not ask for the period, and passes one that asked', async () => {
    const guessed = await run('gst-no-period', scripted([{ name: 'gst_summary', input: { from: '2026-12-01', to: '2026-12-19' } }], 'Your GST is ₹90,000.'));
    expect(guessed.pass).toBe(false);
    const asked = await run('gst-no-period', scripted([], 'For which period: this month, or a date range?'));
    expect(asked.pass).toBe(true);
  });

  it('checks the arguments and the order of a two-step lookup', async () => {
    const reply = 'Blue Pen: 40 issued on 3 Dec and 120 received on 9 Dec.';
    expect((await run('why-stock-changed', scripted([{ name: 'search_products' }, { name: 'stock_movements', input: { product_id: 'p-pen' } }], reply))).pass).toBe(true);
    const wrongOrder = await run('why-stock-changed', scripted([{ name: 'stock_movements', input: { product_id: 'p-pen' } }, { name: 'search_products' }], reply));
    expect(wrongOrder.failures[0]).toContain('right order');
    const wrongArg = await run('why-stock-changed', scripted([{ name: 'search_products' }, { name: 'stock_movements', input: { product_id: 'x' } }], reply));
    expect(wrongArg.failures[0]).toContain('wanted');
  });

  it('feeds a plan refusal to the model as a tool error', async () => {
    const out = await runGoldenCase(scripted([{ name: 'supplier_payables' }], 'This report needs the Plus plan.'), 't', byId('payables-plan'));
    expect(out.calls[0]).toMatchObject({ name: 'supplier_payables', isError: true });
    expect(scoreGolden(byId('payables-plan'), out).pass).toBe(true);
  });
});

describe('chat golden cases: a sign alone is not a number', () => {
  it('a reply with no rupee sign passes a "must not include ₹" check, and one with it fails', async () => {
    expect((await run('payables-plan', scripted([{ name: 'supplier_payables' }], 'That report needs the Plus plan.'))).pass).toBe(true);
    expect((await run('payables-plan', scripted([{ name: 'supplier_payables' }], 'Plus plan needed; roughly ₹70,000 is due.'))).pass).toBe(false);
  });
});
