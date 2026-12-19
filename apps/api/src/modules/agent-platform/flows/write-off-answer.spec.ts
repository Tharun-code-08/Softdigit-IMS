import { checkWriteOffAnswer } from './write-off-answer';

const offered = { warehouses: ['w1', 'w2'] };
const good = { warehouse: 'w1', product: 'Basmati rice 5kg', quantity: '2', reason: 'damaged', remarks: 'dropped in the van' };

describe('checkWriteOffAnswer', () => {
  it('reads a good answer: the reason becomes its words, remarks stay as remarks', () => {
    expect(checkWriteOffAnswer(good, offered)).toEqual({ ok: true, value: { warehouseId: 'w1', product: 'Basmati rice 5kg', quantity: 2, reason: 'Damaged', remarks: 'dropped in the van' } });
  });

  it('"Other" takes its reason from the remarks, and needs them', () => {
    expect(checkWriteOffAnswer({ ...good, reason: 'other', remarks: 'gift to a school' }, offered)).toEqual({ ok: true, value: { warehouseId: 'w1', product: 'Basmati rice 5kg', quantity: 2, reason: 'gift to a school', remarks: '' } });
    expect(checkWriteOffAnswer({ ...good, reason: 'other', remarks: '' }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('say the reason in the remarks')] });
  });

  it('a warehouse or reason the form did not offer is refused, keeping the rest', () => {
    const out = checkWriteOffAnswer({ ...good, warehouse: 'wX', reason: 'made-up' }, offered);
    expect(out.ok === false && out.problems).toEqual(['Choose a warehouse from the list.', 'Choose a reason from the list.']);
    expect(out.ok === false && out.prefill).toMatchObject({ product: 'Basmati rice 5kg', quantity: '2', remarks: 'dropped in the van' });
  });

  it.each(['', '0', '-1', 'two', '1e3'])('the quantity %p is not a number above zero', (quantity) => {
    expect(checkWriteOffAnswer({ ...good, quantity }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('number above zero')] });
  });

  it('needs a product, and bounds its name and the remarks', () => {
    expect(checkWriteOffAnswer({ ...good, product: ' ' }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('product’s name or code')] });
    expect(checkWriteOffAnswer({ ...good, product: 'p'.repeat(121) }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('too long')] });
    expect(checkWriteOffAnswer({ ...good, remarks: 'r'.repeat(201) }, offered)).toMatchObject({ ok: false, problems: [expect.stringContaining('Remarks are too long')] });
  });

  it('takes the quantity as a number as well as text, and without an offer checks only the shape', () => {
    expect(checkWriteOffAnswer({ ...good, quantity: 2.5 }, offered)).toMatchObject({ ok: true, value: { quantity: 2.5 } });
    expect(checkWriteOffAnswer(good, null)).toMatchObject({ ok: true });
  });
});
