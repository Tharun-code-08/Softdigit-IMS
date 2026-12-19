import { checkStockTransferAnswer } from './stock-transfer-answer';

const offered = { warehouses: ['w1', 'w2', 'w3'] };
const good = { from_warehouse: 'w1', to_warehouse: 'w2', items: 'Basmati rice 5kg, 20\nSugar 50kg x 3', notes: 'for the shop' };

describe('checkStockTransferAnswer', () => {
  it('reads a good answer: two warehouses, lines with quantities, notes', () => {
    const out = checkStockTransferAnswer(good, offered);
    expect(out).toMatchObject({ ok: true, value: { fromId: 'w1', toId: 'w2', notes: 'for the shop', truncated: false, itemsText: good.items } });
    expect(out.ok && out.value.lines.map((l) => [l.name, l.quantity])).toEqual([['Basmati rice 5kg', 20], ['Sugar 50kg', 3]]);
  });

  it('a warehouse the form did not offer is refused, whichever side', () => {
    expect(checkStockTransferAnswer({ ...good, from_warehouse: 'wX' }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('come from')] });
    expect(checkStockTransferAnswer({ ...good, to_warehouse: '' }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('go to')] });
  });

  it('the two warehouses must differ', () => {
    expect(checkStockTransferAnswer({ ...good, to_warehouse: 'w1' }, offered)).toMatchObject({ ok: false, problems: ['The two warehouses must be different.'] });
  });

  it('every line needs a quantity above zero, said by line and name, never guessed', () => {
    const out = checkStockTransferAnswer({ ...good, items: 'Rice 5kg, 20\nSugar\nSalt, 0' }, offered);
    expect(out.ok === false && out.problems).toEqual([expect.stringContaining('Line 2 (Sugar): give a quantity above zero'), expect.stringContaining('Line 3 (Salt): give a quantity above zero')]);
    expect(out.ok === false && out.prefill.items).toBe('Rice 5kg, 20\nSugar\nSalt, 0');
  });

  it('needs an item, bounds notes and the items it will read, and keeps what was fine', () => {
    expect(checkStockTransferAnswer({ ...good, items: ' ' }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('List at least one item')] });
    expect(checkStockTransferAnswer({ ...good, notes: 'n'.repeat(201) }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('Notes are too long')] });
    const huge = checkStockTransferAnswer({ ...good, items: 'Rice, 1\n'.repeat(2_000) }, offered);
    expect(huge.ok === false && huge.prefill.items!.length).toBeLessThanOrEqual(5_000);
    const bad = checkStockTransferAnswer({ ...good, to_warehouse: 'wX' }, offered);
    expect(bad.ok === false && bad.prefill).toMatchObject({ fromId: 'w1', items: good.items, notes: 'for the shop' });
    expect(bad.ok === false && bad.prefill.toId).toBeUndefined();
  });

  it('without an offer it checks only the shape', () => {
    expect(checkStockTransferAnswer(good, null)).toMatchObject({ ok: true });
  });
});
