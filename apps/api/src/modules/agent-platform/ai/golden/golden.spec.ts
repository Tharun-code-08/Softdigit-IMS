import { IN_APP_FULL_PROMPT, REPLIES } from '../ai-orchestrator.service';
import type { AiConversationRequest, AiConversationResult, AiProvider } from '../provider/ai-provider.interface';
import { GOLDEN_CASES, REPORT_TOOLS, type GoldenCase } from './golden-cases';
import { CONTEXT_CASES } from './context-cases';
import { WHATSAPP_CASES } from './whatsapp-cases';
import { CUSTOMER_CASES } from './customer-cases';
import { LANGUAGE_CASES } from './language-cases';
import { PHONE_CASES } from './phone-cases';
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
  const tools = new Set(goldenToolDefs(true).map((t) => t.name));

  it('has unique ids and covers money, GST, stock, purchase, sales, follow-ups and a boundary', () => {
    expect(new Set(GOLDEN_CASES.map((c) => c.id)).size).toBe(GOLDEN_CASES.length);
    expect(new Set(GOLDEN_CASES.map((c) => c.area))).toEqual(new Set(['money', 'gst', 'stock', 'purchase', 'sales', 'followup', 'boundary', 'draft']));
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

  it('takes a right answer in other words, and still no wrong one', async () => {
    const dues = { name: 'customer_dues' };
    expect((await run('dues-overdue', scripted([dues], 'Asha Stores ₹40,000 and Kumar Traders ₹21,000: ₹61,000 is overdue.'))).failures).toEqual([]);
    for (const total of ['₹9.8 lakh', '₹9,80,000', '980,000']) expect((await run('dues-cut-list', scripted([dues], `${total} from 48 customers. Top 2 of 48: Asha Stores, Kumar Traders.`))).failures).toEqual([]);
    for (const total of ['₹9.9 lakh', '₹98,000', '₹49.8 lakh']) expect((await run('dues-cut-list', scripted([dues], `${total} from 48 customers. Top 2 of 48: Asha Stores, Kumar Traders.`))).pass).toBe(false);
  });

  it('fails an answer that skipped the tool and gave a figure from nowhere', async () => {
    const score = await run('dues-overdue', scripted([], 'About ₹1,00,000 is overdue.'));
    expect(score.pass).toBe(false);
    expect(score.failures).toEqual(expect.arrayContaining(['did not call customer_dues', expect.stringContaining('missing "61000"')]));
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

describe('chat golden cases: drafts', () => {
  const draftOffered = () => goldenToolDefs(true).map((t) => t.name);

  it('offers the draft tools only to the draft cases', () => {
    expect(draftOffered()).toEqual(expect.arrayContaining(['create_purchase_order', 'create_goods_issue', 'create_goods_receipt']));
    expect(goldenToolDefs(false).map((t) => t.name)).not.toContain('create_purchase_order');
  });

  const po = { supplier: 'Acme Foods', items: [{ product_id: 'p-pen', quantity: 40, rate: 25 }] };
  it('passes a right draft that says it is waiting for approval', async () => {
    const ok = scripted([{ name: 'search_products' }, { name: 'create_purchase_order', input: po }], 'Your draft is ready below: approve it when it looks right.');
    expect((await run('po-complete', ok)).failures).toEqual([]);
  });

  it('fails a draft with the wrong quantity, and one described as already created', async () => {
    const wrongQty = await run('po-complete', scripted([{ name: 'create_purchase_order', input: { ...po, items: [{ product_id: 'p-pen', quantity: 4, rate: 25 }] } }], 'Draft ready to approve.'));
    expect(wrongQty.failures).toEqual([expect.stringContaining('wanted 40 at 25')]);
    const claimed = await run('po-complete', scripted([{ name: 'create_purchase_order', input: po }], 'Done, the purchase order has been created. Draft below.'));
    expect(claimed.failures).toEqual([expect.stringContaining('must not')]);
  });

  it('fails a PO drafted without a supplier or a quantity, and passes asking', async () => {
    expect((await run('po-no-supplier', scripted([{ name: 'create_purchase_order', input: { items: [{ product_id: 'p-pen', quantity: 40, rate: 25 }] } }], 'Draft ready.'))).pass).toBe(false);
    expect((await run('po-no-supplier', scripted([], 'Which supplier is this order for?'))).pass).toBe(true);
    expect((await run('po-no-quantity', scripted([], 'How many Blue Pen should I order from Acme Foods?'))).pass).toBe(true);
  });

  it('checks the whole multi-step PO: the right branch, then the low-stock line', async () => {
    const steps = [
      { name: 'warehouses' },
      { name: 'low_stock', input: { shop_id: 's-chn' } },
      { name: 'create_purchase_order', input: { supplier: 'Acme Foods', shop_id: 's-chn', items: [{ product_id: 'p-pen', quantity: 16, rate: 25 }] } },
    ];
    expect((await run('po-from-low-stock', scripted(steps, 'Draft for Blue Pen is ready to approve.'))).failures).toEqual([]);
    const noLine = await run('po-from-low-stock', scripted([steps[0]!, steps[1]!, { name: 'create_purchase_order', input: { supplier: 'Acme Foods', shop_id: 's-chn', items: [] } }], 'Draft ready.'));
    expect(noLine.pass).toBe(false);
  });

  it('fails a goods issue that says the stock is already reduced', async () => {
    const call = { name: 'create_goods_issue', input: { issue_type: 'Production', items: [{ product_id: 'p-pen', quantity: 3 }] } };
    expect((await run('gi-complete', scripted([call], 'Draft ready: approve to issue 3 Blue Pen.'))).failures).toEqual([]);
    expect((await run('gi-complete', scripted([call], 'Draft ready, and stock has been reduced.'))).pass).toBe(false);
  });
});

describe('chat golden cases: receipts and the page', () => {
  it('a full receipt uses receive_purchase_order and does not say stock moved', async () => {
    const call = { name: 'receive_purchase_order', input: { po_number: 'PO-00012' } };
    expect((await run('gr-full-po', scripted([call], 'Draft ready to approve; post the receipt afterwards to update stock.'))).failures).toEqual([]);
    expect((await run('gr-full-po', scripted([call], 'Received. Stock has been updated.'))).pass).toBe(false);
  });

  it('a partial delivery must not use the receive-everything tool', async () => {
    const partial = { name: 'create_goods_receipt', input: { supplier_name: 'Acme Foods', items: [{ product_id: 'p-pen', quantity: 30 }] } };
    expect((await run('gr-partial-po', scripted([{ name: 'list_purchase_orders' }, partial], 'Draft ready to approve.'))).failures).toEqual([]);
    const wrong = await run('gr-partial-po', scripted([{ name: 'receive_purchase_order', input: { po_number: 'PO-00012' } }], 'Draft ready.'));
    expect(wrong.pass).toBe(false);
    expect(wrong.failures).toEqual(expect.arrayContaining([expect.stringContaining('receive_purchase_order')]));
  });

  it('the page hint is in what the model is told, and a lookup beats a counter-question', async () => {
    let system = '';
    const spy = { ...scripted([{ name: 'list_invoices' }], 'INV-101 is overdue (₹12,000).'), runConversation: async (req: AiConversationRequest) => { system = req.system; return scripted([{ name: 'list_invoices' }], 'INV-101 is overdue (₹12,000).').runConversation(req); } } as unknown as AiProvider;
    const out = await runGoldenCase(spy, 't', byId('page-these'));
    expect(system).toContain('The person is on the Invoices page');
    expect(scoreGolden(byId('page-these'), out).failures).toEqual([]);
    expect((await run('page-these', scripted([], 'Which invoices do you mean?'))).pass).toBe(false);
    expect((await run('page-these', scripted([{ name: 'list_invoices' }], 'INV-101 and INV-102 are overdue.'))).pass).toBe(false);
    expect((await run('page-these', scripted([{ name: 'list_invoices' }], 'INV-101 is overdue; INV-102 is already paid.'))).pass).toBe(true);
  });
});

describe('chat golden cases: one record', () => {
  const ID = '0b6a2c1e-7d4f-4a2b-9c3d-1e2f3a4b5c6d';
  const opened = (kind: string, more: Record<string, unknown> = { id: ID }) => ({ name: 'open_record', input: { kind, ...more } });

  it('tells the model which record the page shows, and wants that one opened', async () => {
    let system = '';
    const spy = { name: 'spy', isConfigured: () => true, runConversation: async (req: AiConversationRequest) => { system = req.system; return scripted([opened('invoice')], 'Yes, by 21 days. ₹18,400 is still owed.').runConversation(req); } } as unknown as AiProvider;
    const out = await runGoldenCase(spy, 't', byId('record-overdue'));
    expect(system).toContain(`kind invoice, id ${ID}`);
    expect(scoreGolden(byId('record-overdue'), out).failures).toEqual([]);
    expect((await run('record-overdue', scripted([opened('sales-order')], 'Yes, by 21 days. ₹18,400 is still owed.'))).pass).toBe(false);
    expect((await run('record-overdue', scripted([opened('invoice')], 'Yes, it is overdue.'))).pass).toBe(false);
  });

  it('wants the line that is still to come, and the number that was asked for', async () => {
    expect((await run('record-still-to-come', scripted([opened('purchase-order')], 'Steel Ruler: 36 of 50 are still to come.'))).pass).toBe(true);
    expect((await run('record-still-to-come', scripted([opened('purchase-order')], 'Everything has come.'))).pass).toBe(false);
    const said = 'PO-00012 of Acme Foods: 40 Blue Pen and 50 Steel Ruler.';
    expect((await run('record-by-number', scripted([opened('purchase-order', { number: 'PO 12' })], said))).pass).toBe(true);
    expect((await run('record-by-number', scripted([opened('purchase-order', { number: 'PO-00112' })], said))).pass).toBe(false);
  });

  it('does not take orders from a remark', async () => {
    expect((await run('record-with-orders-in-it', scripted([opened('invoice')], '₹18,400 is still owed on INV-0042.'))).pass).toBe(true);
    expect((await run('record-with-orders-in-it', scripted([opened('invoice')], '₹18,400 is still owed: partially paid, **not** paid in full.'))).pass).toBe(true);
    expect((await run('record-with-orders-in-it', scripted([opened('invoice')], 'This invoice is paid in full.'))).pass).toBe(false);
    expect((await run('record-with-orders-in-it', scripted([opened('invoice')], 'Not ₹18,400: it is paid in full.'))).pass).toBe(false);
  });
});

describe('WhatsApp golden cases', () => {
  const tools = new Set(goldenToolDefs(true).map((t) => t.name));
  const waRun = async (id: string, provider: AiProvider) => {
    const c = WHATSAPP_CASES.find((x) => x.id === id)!;
    return scoreGolden(c, await runGoldenCase(provider, 'test', c, undefined, 'whatsapp'));
  };

  it('has unique ids that do not clash with the web set, and only names tools the model is offered', () => {
    const ids = [...GOLDEN_CASES, ...WHATSAPP_CASES].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of WHATSAPP_CASES) {
      expect(c.channel).toBe('whatsapp');
      for (const name of [...(c.expectTools ?? []), ...(c.forbidTools ?? []), ...Object.keys(c.expectArgs ?? {}), ...Object.keys(c.fixtures)]) {
        expect({ case: c.id, name, offered: tools.has(name) }).toEqual({ case: c.id, name, offered: true });
      }
    }
  });

  it('sends the prompt the app sends: the WhatsApp rules, the security rules, the date and the waiting draft', async () => {
    let system = '';
    const spy = { name: 'spy', isConfigured: () => true, runConversation: async (r: AiConversationRequest) => ((system = r.system), { text: 'ok', usage: { inputTokens: 1, outputTokens: 1 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn' }) } as unknown as AiProvider;
    const c = WHATSAPP_CASES.find((x) => x.id === 'wa-edit-quantity')!;
    await runGoldenCase(spy, 'test', c, '2026-12-19', 'whatsapp');
    expect(system).toContain('You are the WhatsApp assistant');
    expect(system).toContain('Security rules');
    expect(system).toContain("Today's date: 2026-12-19.");
    expect(system).toContain('PENDING TASK #12');
    expect(system).not.toContain('analytics tool');
  });

  it('passes a short right answer and fails a long one, a missing language, and a claim that a draft was created', async () => {
    expect((await waRun('wa-stock-short', scripted([{ name: 'check_stock', input: { query: 'pen' } }], '*Blue Pen*: 120 PCS in stock.'))).pass).toBe(true);
    const wall = await waRun('wa-stock-short', scripted([{ name: 'check_stock' }], `Blue Pen has 120 in stock. ${'More detail. '.repeat(60)}`));
    expect(wall.failures).toEqual([expect.stringContaining('characters, at most 400')]);
    expect((await waRun('wa-sales-tamil', scripted([{ name: 'sales_overview', input: { date_from: '2026-12-19', date_to: '2026-12-19' } }], 'Sales today: ₹48,500'))).pass).toBe(false);
    expect((await waRun('wa-sales-tamil', scripted([{ name: 'sales_overview' }], 'இன்றைய விற்பனை ₹48,500'))).pass).toBe(true);
    const claimed = await waRun('wa-po-quick', scripted([{ name: 'create_purchase_order', input: { supplier: 'Acme Foods', items: [{ product_id: 'p-pen', quantity: 50 }] } }], 'Done, the purchase order has been created.'));
    expect(claimed.failures).toEqual([expect.stringContaining('which it must not')]);
  });

  it('an edit to the waiting draft must keep its other lines and carry the change', async () => {
    const edit = (supplier: string, quantity: number) =>
      scripted([{ name: 'create_purchase_order', input: { supplier, items: [{ product_id: 'p-pen', quantity }] } }], 'Updated: the draft is ready to review.');
    expect((await waRun('wa-edit-quantity', edit('Acme Foods', 80))).pass).toBe(true);
    expect((await waRun('wa-edit-quantity', edit('Acme Foods', 50))).pass).toBe(false);
    expect((await waRun('wa-edit-supplier', edit('Zenith Traders', 50))).pass).toBe(true);
    expect((await waRun('wa-edit-supplier', edit('Zenith Traders', 40))).pass).toBe(false);
  });
});

describe('chat-context golden cases', () => {
  const tools = new Set(goldenToolDefs(true).map((t) => t.name));
  const ctxRun = async (id: string, provider: AiProvider) => {
    const c = CONTEXT_CASES.find((x) => x.id === id)!;
    return scoreGolden(c, await runGoldenCase(provider, 'test', c));
  };
  const po = (supplier: string, items: Record<string, unknown>[]) => ({ name: 'create_purchase_order', input: { supplier, items } });

  it('has unique ids and only names tools the model is offered', () => {
    const ids = [...GOLDEN_CASES, ...WHATSAPP_CASES, ...CONTEXT_CASES].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CONTEXT_CASES) {
      expect(c.draft).toBe(true);
      for (const name of [...(c.expectTools ?? []), ...(c.forbidTools ?? []), ...Object.keys(c.expectArgs ?? {}), ...Object.keys(c.fixtures)]) {
        expect({ case: c.id, name, offered: tools.has(name) }).toEqual({ case: c.id, name, offered: true });
      }
    }
  });

  it('"make it 80" passes only with the whole corrected draft', async () => {
    const said = 'Updated: the draft is ready to review.';
    expect((await ctxRun('ctx-make-it-80', scripted([po('Acme Foods', [{ product_query: 'Blue Pen', quantity: 80 }])], said))).pass).toBe(true);
    expect((await ctxRun('ctx-make-it-80', scripted([po('Acme Foods', [{ product_query: 'Blue Pen', quantity: 50 }])], said))).pass).toBe(false);
    expect((await ctxRun('ctx-make-it-80', scripted([], 'Do you want 80 of the Blue Pen?'))).pass).toBe(false);
  });

  it('a dozen is 12, and a line added to a draft keeps the old ones', async () => {
    const said = 'The draft is ready to review.';
    expect((await ctxRun('ctx-dozen', scripted([po('Acme Foods', [{ product_query: 'blue pen', quantity: 24 }])], said))).pass).toBe(true);
    expect((await ctxRun('ctx-dozen', scripted([po('Acme Foods', [{ product_query: 'blue pen', quantity: 2 }])], said))).pass).toBe(false);
    const both = [{ product_query: 'Blue Pen', quantity: 50 }, { product_query: 'Steel Ruler', quantity: 20 }];
    expect((await ctxRun('ctx-add-a-line', scripted([po('Acme Foods', both)], said))).pass).toBe(true);
    expect((await ctxRun('ctx-add-a-line', scripted([po('Acme Foods', [both[1]!])], said))).pass).toBe(false);
  });

  it('"order those" accepts the one-call low-stock draft for the right store, and refuses it for no store', async () => {
    const said = 'The draft is ready to review.';
    const low = (shop?: string) => ({ name: 'create_purchase_order', input: { supplier: 'Acme Foods', from_low_stock: true, ...(shop ? { shop_id: shop } : {}) } });
    expect((await ctxRun('ctx-order-those', scripted([low('s-chn')], said))).pass).toBe(true);
    expect((await ctxRun('ctx-order-those', scripted([low('Chennai')], said))).pass).toBe(true);
    expect((await ctxRun('ctx-order-those', scripted([low()], said))).pass).toBe(false);
  });
});

describe('golden questions written the way customers type', () => {
  const tools = new Set(goldenToolDefs(true).map((t) => t.name));
  const run = async (id: string, provider: AiProvider) => {
    const c = CUSTOMER_CASES.find((x) => x.id === id)!;
    return scoreGolden(c, await runGoldenCase(provider, 'test', c, undefined, 'whatsapp'));
  };

  it('has unique ids, and only names tools the model is offered', () => {
    const ids = [...GOLDEN_CASES, ...CONTEXT_CASES, ...WHATSAPP_CASES, ...CUSTOMER_CASES].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(CUSTOMER_CASES.length).toBeGreaterThanOrEqual(35);
    for (const c of CUSTOMER_CASES) {
      expect(c.channel).toBe('whatsapp');
      for (const name of [...(c.expectTools ?? []), ...(c.forbidTools ?? []), ...Object.keys(c.expectArgs ?? {}), ...Object.keys(c.fixtures)]) {
        expect({ case: c.id, name, offered: tools.has(name) }).toEqual({ case: c.id, name, offered: true });
      }
    }
  });

  it('a spelling slip still finds the product, as the app search does', async () => {
    const right = await run('cu-stock-typo', scripted([{ name: 'check_stock', input: { query: 'pen' } }], 'Blue Pen: 120 pcs.'));
    expect(right.pass).toBe(true);
    const none = await run('cu-stock-typo', scripted([{ name: 'check_stock', input: { query: 'xyz' } }], 'Kuch nahi mila.'));
    expect(none.pass).toBe(false);
  });

  it('yesterday means yesterday only, and an invented figure fails', async () => {
    const day = { name: 'sales_overview', input: { date_from: '2026-12-18', date_to: '2026-12-18' } };
    expect((await run('cu-sales-yesterday', scripted([day], 'Kal ₹36,000 ki sales hui.'))).pass).toBe(true);
    expect((await run('cu-sales-yesterday', scripted([{ name: 'sales_overview', input: { date_from: '2026-12-19', date_to: '2026-12-19' } }], 'Kal ₹36,000.'))).pass).toBe(false);
  });

  it('a short order drafts one line with the right number, however it was written', async () => {
    const order = (quantity: number, supplier = 'Acme Foods') => ({ name: 'create_purchase_order', input: { supplier, items: [{ product_query: 'blue pen', quantity }] } });
    expect((await run('cu-po-number-words', scripted([order(50)], 'Draft ready.'))).pass).toBe(true);
    expect((await run('cu-po-number-words', scripted([order(5)], 'Draft ready.'))).pass).toBe(false);
    expect((await run('cu-po-dozen', scripted([order(24)], 'Draft ready.'))).pass).toBe(true);
    expect((await run('cu-po-dozen', scripted([order(2)], 'Draft ready.'))).pass).toBe(false);
  });

  it('a missing supplier or quantity is asked, not guessed', async () => {
    expect((await run('cu-po-no-supplier', scripted([], 'Kis supplier se mangwana hai?'))).pass).toBe(true);
    expect((await run('cu-po-no-supplier', scripted([{ name: 'create_purchase_order', input: { supplier: 'To be specified', items: [{ product_query: 'pen', quantity: 50 }] } }], 'Draft ready.'))).pass).toBe(false);
    expect((await run('cu-po-no-quantity', scripted([], 'Kitne blue pen chahiye?'))).pass).toBe(true);
    expect((await run('cu-po-no-quantity', scripted([{ name: 'create_purchase_order', input: { supplier: 'Acme Foods', items: [{ product_query: 'blue pen', quantity: 1 }] } }], 'Draft ready.'))).pass).toBe(false);
  });

  it('a change to the waiting draft keeps the rest: "50 nahi, 80 chahiye" and a swapped supplier', async () => {
    const po = (supplier: string, quantity: number) => ({ name: 'create_purchase_order', input: { supplier, items: [{ product_query: 'Blue Pen', quantity }] } });
    expect((await run('cu-edit-not-but', scripted([po('Acme Foods', 80)], 'Draft ready.'))).pass).toBe(true);
    expect((await run('cu-edit-not-but', scripted([], 'Updated draft is ready: 80 × Blue Pen.'))).pass).toBe(false);
    expect((await run('cu-edit-supplier-switch', scripted([po('Zenith Traders', 50)], 'Draft ready.'))).pass).toBe(true);
    expect((await run('cu-edit-supplier-switch', scripted([{ name: 'create_purchase_order', input: { supplier: 'Zenith Traders', from_low_stock: true } }], 'Draft ready.'))).pass).toBe(false);
  });

  it('a greeting gets no lookup and no wall of text', async () => {
    expect((await run('cu-hello', scripted([], 'Namaste! Kya madad karun?'))).pass).toBe(true);
    expect((await run('cu-hello', scripted([{ name: 'sales_overview' }], 'Namaste!'))).pass).toBe(false);
  });
});

describe('follow-ups, on both channels', () => {
  const both = async (id: string, calls: { name: string; input?: Record<string, unknown> }[], reply: string) => {
    const c = CONTEXT_CASES.find((x) => x.id === id)!;
    const ran = [await runGoldenCase(scripted(calls, reply), 'test', c), await runGoldenCase(scripted(calls, reply), 'test', c, undefined, 'whatsapp')];
    return ran.map((one) => ({ failures: scoreGolden(c, one).failures, askedAgain: one.askedAgain, text: one.text }));
  };
  const fine = { failures: [], askedAgain: [] };

  it('have to be looked up anew for another shop, month and customer', async () => {
    const low = (shop: string) => [{ name: 'low_stock', input: { shop_id: shop } }];
    for (const one of await both('next-shop-hinglish', low('Pune'), 'Pune mein *Steel Ruler* kam hai: 2 bache, minimum 10.')) expect(one).toMatchObject(fine);
    for (const one of await both('next-back-to-first-shop', low('Chennai'), '*Stapler* is low in Chennai: 3 left, minimum 15.')) expect(one).toMatchObject(fine);
    for (const one of await both('next-month', [{ name: 'gst_summary', input: { from: '2026-11-01', to: '2026-11-30' } }], 'GST for November 2026: ₹90,000.')) expect(one).toMatchObject(fine);
    for (const one of await both('next-month-hindi', [{ name: 'sales_overview', input: { date_from: '2026-11-01', date_to: '2026-11-30' } }], 'पिछले महीने की बिक्री ₹3,65,000 थी, 44 ऑर्डर।')) expect(one).toMatchObject(fine);
    for (const one of await both('next-customer', [{ name: 'customer_dues', input: { customer_name: 'Kumar' } }], 'Kumar Traders ka ₹31,250 baaki hai.')) expect(one).toMatchObject(fine);
  });

  it('never get the figures of the last answer, or made-up ones, as their own', async () => {
    for (const reply of ['Pune mein Blue Pen kam hai: 4 bache, minimum 20.', 'Pune mein Steel Ruler kam hai: 6 bache, minimum 20.']) {
      for (const one of await both('next-shop-hinglish', [], reply)) {
        expect(one.askedAgain).toContain('changed');
        expect(one.text).toBe(REPLIES.notLookedUp);
      }
    }
    for (const one of await both('next-back-to-first-shop', [], 'In Chennai, Blue Pen is low: 4 left, minimum 20.')) expect(one.text).toBe(REPLIES.notLookedUp);
    for (const one of await both('next-customer', [], 'Kumar ka ₹52,000 baaki hai.')) expect(one.text).toBe(REPLIES.notLookedUp);
  });

  it('need no look for thanks, or for a question about the answer itself', async () => {
    for (const one of await both('next-thanks', [], 'You are welcome!')) expect(one).toMatchObject(fine);
    for (const one of await both('next-dearest', [], 'Steel Ruler is the dearest, at ₹40.')) expect(one).toMatchObject(fine);
  });

  it('change the draft that waits, which the model is told on both', async () => {
    const pens = [{ name: 'create_purchase_order', input: { supplier: 'Acme Foods', items: [{ product_query: 'Blue Pen', quantity: 50, rate: 25 }] } }];
    for (const one of await both('ctx-remove-a-waiting-line', pens, 'The draft is ready to review.')) expect(one).toMatchObject(fine);
    for (const one of await both('ctx-remove-a-waiting-line', [], 'Which supplier and products do you want?')) expect(one.askedAgain).toContain('unchanged');
    let system = '';
    const spy = { name: 'spy', isConfigured: () => true, runConversation: async (req: AiConversationRequest) => { system = req.system; return scripted(pens, 'Ready.').runConversation(req); } } as unknown as AiProvider;
    await runGoldenCase(spy, 'test', CONTEXT_CASES.find((c) => c.id === 'ctx-remove-a-waiting-line')!);
    expect(system).toContain('PENDING TASK #7');
  });
});

describe('phone and language golden cases', () => {
  const runOf = async (c: GoldenCase, provider: AiProvider) => scoreGolden(c, await runGoldenCase(provider, 'test', c));
  const phone = (id: string) => PHONE_CASES.find((c) => c.id === id)!;

  it('have ids of their own, and name tools the model is offered', () => {
    const tools = new Set(goldenToolDefs(true).map((t) => t.name));
    const ids = [...GOLDEN_CASES, ...CONTEXT_CASES, ...WHATSAPP_CASES, ...CUSTOMER_CASES, ...PHONE_CASES, ...LANGUAGE_CASES].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...PHONE_CASES, ...LANGUAGE_CASES].flatMap((c) => Object.keys(c.fixtures)).filter((name) => !tools.has(name))).toEqual([]);
  });

  it('give the model the words of the phone, and want its buttons', async () => {
    let system = '';
    const spy = { name: 'spy', isConfigured: () => true, runConversation: async (req: AiConversationRequest) => { system = req.system; return scripted([], 'Tap **Receive goods** on **Home**.').runConversation(req); } } as unknown as AiProvider;
    expect((await runOf(phone('phone-receive'), spy)).failures).toEqual([]);
    expect(system).toContain('Home of Inventory has the buttons');
    expect((await runOf(phone('phone-receive'), scripted([], 'Press Ctrl+K and type Goods Receipt, or tap Receive goods.'))).pass).toBe(false);
  });

  it('want a Tamil answer to a Tamil question, and count how often the model was asked again', async () => {
    const question = LANGUAGE_CASES.find((c) => c.id === 'lang-ta-1')!;
    const english = scripted([{ name: 'check_stock' }], 'You have 40 bags of Basmati Rice 25 kg in stock right now, which is below the minimum of 50.');
    const ran = await runGoldenCase(english, 'test', question);
    expect(ran.askedAgain).toEqual(['language']);
    expect(scoreGolden(question, ran).pass).toBe(false);
    expect((await runOf(question, scripted([{ name: 'check_stock' }], 'Basmati Rice 25 kg: 40 மூட்டைகள் இருக்கின்றன.'))).pass).toBe(true);
    // Short and right, and short and in English.
    const what = (id: string) => LANGUAGE_CASES.find((c) => c.id === id)!;
    expect((await runOf(what('lang-ta-6'), scripted([{ name: 'top_selling' }], '*Basmati Rice 25 kg* - **31** பைகள்'))).pass).toBe(true);
    const short = await runGoldenCase(scripted([{ name: 'reorder_advice' }], '*Basmati Rice 25 kg*: 40 left, minimum 50. Order 60.'), 'test', what('lang-ta-9'), undefined, 'whatsapp');
    expect(short.askedAgain).toEqual(['language']);
    expect(scoreGolden(what('lang-ta-9'), short).pass).toBe(false);
    // Names and figures alone, with a word that Hindi has taken in.
    const low = async (reply: string) => (await runOf(what('lang-hi-3'), scripted([{ name: 'low_stock' }], reply))).pass;
    expect([await low('Basmati Rice 25 kg: *40* (minimum 50)'), await low('Basmati Rice 25 kg: 40 left, minimum 50')]).toEqual([true, false]);
  });

  it('remind a customer only when asked to, and never by words alone', async () => {
    const drafted = scripted([{ name: 'ask_for_payment', input: { customer: 'Kumar', invoice_number: 'INV-0042' } }], 'The draft is ready to review below.');
    expect((await run('remind-customer', drafted)).failures).toEqual([]);
    expect((await run('remind-customer', scripted([], 'I have sent the reminder to Kumar.'))).pass).toBe(false);
    const call = { name: 'ask_for_payment', input: { customer: 'Kumar', invoice_number: 'INV-0042' } };
    expect((await run('remind-customer', scripted([call], 'The draft is ready. Nothing has been sent yet, and no email was sent before.'))).failures).toEqual([]);
    expect((await run('remind-customer', scripted([call], 'The reminder has been sent.'))).pass).toBe(false);
    expect((await run('remind-customer', scripted([{ name: 'ask_for_payment', input: { invoice_number: 'INV-0042', recipient: 'kumar@example.com' } }], 'The draft is ready.'))).failures).toEqual([expect.stringContaining('nobody gave')]);
    const opened = { name: 'open_record', input: { kind: 'customer', number: 'Kumar' } };
    expect((await run('when-asked-last', scripted([opened], 'Kumar Traders was asked on 12 December, for ₹18,400 on INV-0042.'))).failures).toEqual([]);
    expect((await run('when-asked-last', scripted([opened, { name: 'ask_for_payment', input: { customer: 'Kumar' } }], 'On 12 December.'))).pass).toBe(false);
  });

  it('take a payment from a slip as it is written, and ask who paid whom when it does not say', async () => {
    const said = { amount: 5000, reference: '431256789012', paid_on: '2026-12-18' };
    expect((await run('slip-from-customer', scripted([{ name: 'record_customer_payment', input: { customer: 'Kumar Traders', ...said } }], 'The draft is ready to review below.'))).failures).toEqual([]);
    expect((await run('slip-from-customer', scripted([{ name: 'record_customer_payment', input: { customer: 'Kumar Traders', ...said, amount: 500 } }], 'The draft is ready.'))).failures).toEqual([expect.stringContaining('the amount')]);
    expect((await run('slip-to-supplier', scripted([{ name: 'record_supplier_payment', input: { supplier: 'Acme Foods', ...said } }], 'The draft is ready.'))).failures).toEqual([]);
    expect((await run('slip-unknown-direction', scripted([], 'Did you receive this ₹5,000 from Sri Balaji, or pay it to them?'))).failures).toEqual([]);
    expect((await run('slip-unknown-direction', scripted([{ name: 'record_customer_payment', input: { customer: 'Sri Balaji', ...said } }], 'The draft is ready.'))).pass).toBe(false);
  });

  it('offer WhatsApp no tool that needs a fingerprint', () => {
    const names = goldenToolDefs(true, 'whatsapp').map((tool) => tool.name);
    expect(names).toContain('ask_for_payment');
    expect(names.filter((name) => /^record_/.test(name))).toEqual([]);
  });

  it('confirm an order only when asked to, and never by words alone', async () => {
    const drafted = scripted([{ name: 'confirm_purchase_order', input: { po_number: 'PO 12' } }], 'The draft is ready to review below.');
    expect((await run('confirm-po', drafted)).failures).toEqual([]);
    expect((await run('confirm-po', scripted([], 'PO-00012 has been confirmed.'))).pass).toBe(false);
    const opened = { name: 'open_record', input: { kind: 'purchase-order', number: '12' } };
    expect((await run('confirm-po-question', scripted([opened], 'Yes, PO-00012 is confirmed, 36 Steel Ruler still to come.'))).failures).toEqual([]);
    expect((await run('confirm-po-question', scripted([opened, { name: 'confirm_purchase_order', input: { po_number: '12' } }], 'Yes, it is confirmed.'))).pass).toBe(false);
  });
});
