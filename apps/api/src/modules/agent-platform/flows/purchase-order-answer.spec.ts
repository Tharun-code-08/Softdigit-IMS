import { checkPurchaseOrderAnswer } from './purchase-order-answer';

const offered = { suppliers: ['sup-1', 'sup-2'], warehouses: ['w1', 'w2'] };
const good = { supplier: 'sup-1', supplier_name: '', warehouse: 'w1', items: 'Basmati rice 5kg, 10 bags, 380\nSugar 50kg x 3', remarks: 'Urgent' };

describe('checkPurchaseOrderAnswer', () => {
  it('accepts a listed supplier, a warehouse and items, and reads the items', () => {
    const out = checkPurchaseOrderAnswer(good, offered);
    expect(out).toMatchObject({ ok: true, value: { supplier: { kind: 'listed', id: 'sup-1' }, warehouseId: 'w1', remarks: 'Urgent', truncated: false } });
    expect(out.ok && out.value.lines.map((l) => [l.name, l.quantity, l.rate])).toEqual([['Basmati rice 5kg', 10, 380], ['Sugar 50kg', 3, null]]);
    expect(out.ok && out.value.itemsText).toBe(good.items);
  });

  it('a supplier typed because it is not in the list', () => {
    const out = checkPurchaseOrderAnswer({ ...good, supplier: '__other__', supplier_name: '  Ravi Traders ' }, offered);
    expect(out).toMatchObject({ ok: true, value: { supplier: { kind: 'typed', name: 'Ravi Traders' } } });
  });

  it('a typed name is ignored when a listed supplier was chosen', () => {
    const out = checkPurchaseOrderAnswer({ ...good, supplier_name: 'Someone else' }, offered);
    expect(out).toMatchObject({ ok: true, value: { supplier: { kind: 'listed', id: 'sup-1' } } });
  });

  it('refuses a supplier or warehouse that was not offered', () => {
    const out = checkPurchaseOrderAnswer({ ...good, supplier: 'sup-of-another-company', warehouse: 'w-other' }, offered);
    expect(out.ok).toBe(false);
    expect(!out.ok && out.problems).toEqual(['Choose a supplier from the list.', 'Choose a warehouse from the list.']);
  });

  it('"Other" without a name is a problem, and so is a name that is too long', () => {
    expect(checkPurchaseOrderAnswer({ ...good, supplier: '__other__', supplier_name: '' }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('Type the supplier')] });
    expect(checkPurchaseOrderAnswer({ ...good, supplier: '__other__', supplier_name: 'x'.repeat(151) }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('too long')] });
  });

  it('needs at least one item, and says how to write one', () => {
    for (const items of ['', '   \n  ', undefined, 42]) {
      const out = checkPurchaseOrderAnswer({ ...good, items }, offered);
      expect(out).toMatchObject({ ok: false, problems: [expect.stringContaining('List at least one item')] });
    }
  });

  it('a line with no clear quantity is not a problem here: the draft asks for it in the chat', () => {
    const out = checkPurchaseOrderAnswer({ ...good, items: 'Basmati rice 5kg' }, offered);
    expect(out).toMatchObject({ ok: true });
    expect(out.ok && out.value.lines[0]).toMatchObject({ name: 'Basmati rice 5kg', quantity: null });
  });

  it('says every problem at once and keeps what was fine, with the items as typed', () => {
    const out = checkPurchaseOrderAnswer({ supplier: 'nope', warehouse: 'w2', items: 'Rice, 10', remarks: 'x'.repeat(201) }, offered);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.problems).toEqual(['Choose a supplier from the list.', 'Remarks are too long (200 letters at most).']);
    expect(out.prefill).toEqual({ warehouseId: 'w2', items: 'Rice, 10' });
  });

  it('keeps a typed supplier name for the next try', () => {
    const out = checkPurchaseOrderAnswer({ supplier: '__other__', supplier_name: 'Ravi Traders', warehouse: 'nope', items: 'Rice, 10' }, offered);
    expect(out).toMatchObject({ ok: false, prefill: { supplierName: 'Ravi Traders', items: 'Rice, 10' } });
  });

  it('refuses an items value far larger than the form can send, without reading it', () => {
    const out = checkPurchaseOrderAnswer({ ...good, items: 'Rice, 1\n'.repeat(2_000) }, offered);
    expect(out.ok).toBe(false);
  });

  it('without a record of what was offered it still checks the shape', () => {
    expect(checkPurchaseOrderAnswer(good, null)).toMatchObject({ ok: true });
    expect(checkPurchaseOrderAnswer({ ...good, supplier: '', warehouse: '' }, null).ok).toBe(false);
  });

  it('reports a list cut at the limit', () => {
    const items = Array.from({ length: 205 }, (_, i) => `I${i}, 1`).join('\n').slice(0, 4_900);
    const out = checkPurchaseOrderAnswer({ ...good, items }, offered);
    expect(out.ok && out.value.lines.length).toBeLessThanOrEqual(200);
  });
});
