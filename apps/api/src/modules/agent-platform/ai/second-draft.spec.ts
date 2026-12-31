import { otherSuppliersNote } from './ai-orchestrator.service';
import { secondDraft } from './second-draft';

const call = (name: string, input: Record<string, unknown>) => ({ id: '1', name, input });
const po = (supplier: string, ...names: string[]) => call('create_purchase_order', { supplier, items: names.map((product_query) => ({ product_query, quantity: 5 })) });

describe('a second draft in one turn', () => {
  it('is refused when it would replace the first one', () => {
    expect(secondDraft(po('Kumar', 'pen'), po('Balaji', 'ruler'))).toMatch(/draft it once they approved/);
    expect(secondDraft(call('create_product', { description: 'Eraser' }), call('create_product', { description: 'Pencil' }))).toMatch(/add_products/);
    expect(secondDraft(po('Kumar', 'pen'), call('create_sales_order', { customer_query: 'Asha', items: [{ product_query: 'ruler', quantity: 1 }] }))).toMatch(/replace it/);
  });
  it('is taken when it corrects the first one', () => {
    expect(secondDraft(null, po('Kumar', 'pen'))).toBeNull();
    expect(secondDraft(po('Kumar', 'pen'), po('Kumar', 'pen', 'ruler'))).toBeNull();
    expect(secondDraft(po('Kumar Agency', 'pen'), po('Kumar Agencies', 'pen'))).toBeNull();
    expect(secondDraft(po('Kumar', 'pen'), call('edit_draft', { edits: [] }))).toBeNull();
    expect(secondDraft(call('create_product', { description: 'Eraser' }), call('draft_stock_change_from_message', { action: 'add_products', lines: [{ name: 'Eraser' }] }))).toBeNull();
  });
});

describe('other suppliers in the message', () => {
  it('are named under the draft, whatever its shape', () => {
    const both = ['Kumar Agencies', 'Sri Balaji Traders'];
    for (const payload of [{ supplier: 'Kumar Agencies' }, { supplierName: 'Kumar Agencies' }, { supplier: { name: 'Kumar Agencies' } }]) expect(otherSuppliersNote(payload, both)).toMatch(/only for \*Kumar Agencies\*.*also names \*Sri Balaji Traders\*/);
    expect([otherSuppliersNote({ supplier: 'Kumar Agencies' }, ['Kumar Agencies']), otherSuppliersNote({ customerId: 'c' }, both), otherSuppliersNote(null, both)]).toEqual(['', '', '']);
  });
});
