import { draftNotes } from './ai-orchestrator.service';
import { saleNotIssue, secondDraft, secondMoneyDraft } from './second-draft';

const call = (name: string, input: Record<string, unknown>) => ({ id: '1', name, input });
const po = (supplier: string, ...names: string[]) => call('create_purchase_order', { supplier, items: names.map((product_query) => ({ product_query, quantity: 5 })) });

describe('a second draft in one turn', () => {
  it('is refused when it would replace the first one', () => {
    expect(secondDraft(po('Kumar', 'pen'), po('Balaji', 'ruler'))).toMatch(/draft it once they approved/);
    expect(secondDraft(call('create_product', { description: 'Eraser' }), call('create_product', { description: 'Pencil' }))).toMatch(/add_products/);
    expect(secondDraft(po('Kumar', 'pen'), call('create_sales_order', { customer_query: 'Asha', items: [{ product_query: 'ruler', quantity: 1 }] }))).toMatch(/replace it/);
    expect(secondDraft(call('create_product', { description: 'Eraser' }), po('Kumar', 'pen'))).toMatch(/replace it/);
  });
  it('is taken when it corrects the first one', () => {
    expect(secondDraft(null, po('Kumar', 'pen'))).toBeNull();
    expect(secondDraft(po('Kumar', 'pen'), po('Kumar', 'pen', 'ruler'))).toBeNull();
    expect(secondDraft(po('Kumar Agency', 'pen'), po('Kumar Agencies', 'pen'))).toBeNull();
    expect(secondDraft(po('Kumar', 'pen'), call('edit_draft', { edits: [] }))).toBeNull();
    expect(secondDraft(call('create_product', { description: 'Eraser' }), call('draft_stock_change_from_message', { action: 'add_products', lines: [{ name: 'Eraser' }] }))).toBeNull();
  });
});

describe('what the app adds under a draft', () => {
  const context = { message: '', suppliers: [] as string[], customers: [] as string[], sounded: [], leftOver: false };
  it('names other suppliers in the message, whatever the shape of the draft', () => {
    const suppliers = ['Kumar Agencies', 'Sri Balaji Traders'];
    const both = { ...context, message: 'kumar agencies and sri balaji traders', suppliers };
    for (const payload of [{ supplier: 'Kumar Agencies' }, { supplierName: 'Kumar Agencies' }, { supplier: { name: 'Kumar Agencies' } }]) expect(draftNotes(payload, both)).toMatch(/only for \*Kumar Agencies\*.*also names \*Sri Balaji Traders\*/);
    expect([draftNotes({ supplier: 'Kumar Agencies' }, { ...both, suppliers: ['Kumar Agencies'] }), draftNotes({ customerId: 'c' }, both), draftNotes(null, both)]).toEqual(['', '', '']);
  });
  it('asks to check what was matched by sound, only when it is on the draft', () => {
    const sounded = [{ said: 'ब्लू पेन', product: { id: 'p1', productCode: 'PEN01', description: 'Blue Pen' } }];
    const hindi = { ...context, message: 'कुमार एजेंसीज़ से 40 ब्लू पेन मंगवाओ', suppliers: ['Kumar Agencies'], sounded };
    const note = draftNotes({ supplier: 'Kumar Agencies', items: [{ productId: 'p1' }] }, hindi);
    expect(note).toContain('please check: “ब्लू पेन” as *Blue Pen* (PEN01), the name of *Kumar Agencies*');
    expect(draftNotes({ supplier: 'Somebody', items: [{ productId: 'p2' }] }, { ...hindi, suppliers: [] })).toBe('');
  });
  it('says when a part of the message was left out', () => {
    expect(draftNotes({ supplier: 'Kumar' }, { ...context, leftOver: true })).toMatch(/not on this draft/);
  });
});

describe('goods for a customer', () => {
  const issue = (input: Record<string, unknown>) => call('create_goods_issue', { issue_type: 'Sales Order', items: [], ...input });
  it('are a sale, as long as a sale can be drafted', () => {
    const all = new Set(['create_goods_issue', 'create_sales_order']);
    expect(saleNotIssue(issue({ remarks: 'For Asha' }), all)).toMatch(/create_sales_order/);
    expect(saleNotIssue(issue({ remarks: 'against SO-00012' }), all)).toBeNull();
    expect(saleNotIssue(issue({ issue_type: 'Usage' }), all)).toBeNull();
    // Selling is switched off, or not this person's: no dead end.
    expect(saleNotIssue(issue({}), new Set(['create_goods_issue']))).toBeNull();
  });
});

describe('two drafts about money in one message', () => {
  const ask = (input: Record<string, unknown>) => call('ask_for_payment', input);
  const paid = (input: Record<string, unknown>) => call('record_customer_payment', input);

  it('never replace each other, also not for one customer', () => {
    expect(secondDraft(ask({ customer: 'Kumar', invoice_number: 'INV-1' }), ask({ customer: 'Kumar', invoice_number: 'INV-2' }))).toContain('this draft comes first');
    expect(secondDraft(ask({ customer: 'Kumar' }), ask({ customer: 'Asha' }))).toContain('this draft comes first');
    expect(secondDraft(paid({ customer: 'Kumar', amount: 5000 }), paid({ customer: 'Kumar', amount: 2000 }))).toContain('this draft comes first');
    expect(secondDraft(ask({ customer: 'Kumar' }), ask({ customer: 'kumar ', message: 'by Friday please' }))).toBeNull();
  });

  it('are kept apart in the app too, where other drafts of one message may follow each other', () => {
    expect(secondMoneyDraft(ask({ customer: 'Kumar' }), ask({ customer: 'Asha' }))).toContain('this draft comes first');
    expect(secondMoneyDraft(po('Kumar', 'pen'), paid({ customer: 'Asha', amount: 10 }))).toContain('this draft comes first');
    expect(secondMoneyDraft(po('Kumar', 'pen'), po('Balaji', 'ruler'))).toBeNull();
    expect(secondMoneyDraft(null, ask({ customer: 'Kumar' }))).toBeNull();
  });
});

describe('two orders to confirm in one message', () => {
  const confirm = (input: Record<string, unknown>, name = 'confirm_purchase_order') => ({ id: 'c', name, input });

  it('are one draft each: the second would take the place of the first', () => {
    expect(secondDraft(confirm({ po_number: 'PO-00012' }), confirm({ po_number: 'PO-00013' }))).toContain('this draft comes first');
    expect(secondDraft(confirm({ so_number: 'SO-1' }, 'confirm_sales_order'), confirm({ so_number: 'SO-2' }, 'confirm_sales_order'))).toContain('this draft comes first');
    expect(secondDraft(confirm({ po_number: 'PO-00012' }), confirm({ po_number: 'po-00012' }))).toBeNull();
  });
});
