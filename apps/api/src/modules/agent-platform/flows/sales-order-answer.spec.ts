import { checkSalesOrderAnswer } from './sales-order-answer';

const offered = { customers: ['c-1', 'c-2'], newCustomerShopId: 's1' };
const good = { customer: 'c-1', customer_name: '', items: 'Basmati rice 5kg, 10, 450\nSugar 50kg x 3', remarks: 'Deliver Monday' };

describe('checkSalesOrderAnswer', () => {
  it('reads a good answer: a customer from the list, the lines, the remarks', () => {
    const out = checkSalesOrderAnswer(good, offered);
    expect(out).toMatchObject({ ok: true, value: { customer: { kind: 'listed', id: 'c-1' }, remarks: 'Deliver Monday', truncated: false, itemsText: good.items } });
    expect(out.ok && out.value.lines.map((l) => [l.name, l.quantity, l.rate])).toEqual([['Basmati rice 5kg', 10, 450], ['Sugar 50kg', 3, null]]);
  });

  it('a customer the form did not offer is refused, with the rest kept for the next form', () => {
    const out = checkSalesOrderAnswer({ ...good, customer: 'someone-elses' }, offered);
    expect(out).toMatchObject({ ok: false, problems: ['Choose a customer from the list.'], prefill: { items: good.items, remarks: 'Deliver Monday' } });
    expect(out.ok === false && out.prefill.customerId).toBeUndefined();
    expect(checkSalesOrderAnswer({ ...good, customer: '' }, offered)).toMatchObject({ ok: false });
  });

  it('a typed customer needs a real name, and a way to add one', () => {
    expect(checkSalesOrderAnswer({ ...good, customer: '__other__', customer_name: 'Selvi Stores' }, offered)).toMatchObject({ ok: true, value: { customer: { kind: 'typed', name: 'Selvi Stores' } } });
    expect(checkSalesOrderAnswer({ ...good, customer: '__other__', customer_name: 'S' }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('at least 2 letters')] });
    expect(checkSalesOrderAnswer({ ...good, customer: '__other__', customer_name: 'x'.repeat(151) }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('too long')] });
    expect(checkSalesOrderAnswer({ ...good, customer: '__other__', customer_name: 'Selvi' }, { customers: ['c-1'], newCustomerShopId: null })).toMatchObject({ ok: false, problems: [expect.stringContaining('cannot be added from here')] });
  });

  it('a name typed next to a customer chosen from the list is ignored: the list wins', () => {
    expect(checkSalesOrderAnswer({ ...good, customer_name: 'Evil Stores' }, offered)).toMatchObject({ ok: true, value: { customer: { kind: 'listed', id: 'c-1' } } });
  });

  it('needs at least one item, and says what one looks like', () => {
    const out = checkSalesOrderAnswer({ ...good, items: '  \n ' }, offered);
    expect(out).toMatchObject({ ok: false, problems: [expect.stringContaining('List at least one item')] });
  });

  it('says every problem at once, and bounds remarks and the items it will read', () => {
    const out = checkSalesOrderAnswer({ customer: 'zzz', items: '', remarks: 'r'.repeat(201) }, offered);
    expect(out.ok === false && out.problems).toHaveLength(3);
    const huge = checkSalesOrderAnswer({ ...good, items: 'Rice, 1\n'.repeat(2_000) }, offered);
    expect(huge.ok).toBe(false);
    expect(huge.ok === false && huge.prefill.items!.length).toBeLessThanOrEqual(5_000);
  });

  it('without an offer (a session with no context) trusts nothing it cannot check later: the handler re-reads the customer', () => {
    expect(checkSalesOrderAnswer(good, null)).toMatchObject({ ok: true, value: { customer: { kind: 'listed', id: 'c-1' } } });
  });
});
