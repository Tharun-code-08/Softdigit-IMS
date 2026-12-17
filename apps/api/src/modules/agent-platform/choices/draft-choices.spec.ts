import { CREATE_PRODUCT_TYPE, offerChoices, parseTap, typedNumber } from './draft-choices';

const options = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id-${i + 1}`, label: `Rack ${i + 1}` }));
const product = (n: number, sellingPrice: number | null = 10) => ({ type: CREATE_PRODUCT_TYPE, taskNumber: 12, payload: { sellingPrice, asks: n ? [{ field: 'location', question: 'Which storage location?', options: options(n), chosen: null }] : [] } });
const reply = { body: 'Draft', buttons: [{ id: 'approve #12', title: 'Approve' }] as [{ id: string; title: string }] };
const offer = (task: Parameters<typeof offerChoices>[1], page = 0) => offerChoices(reply, task, { formAvailable: true, page });

describe('choices under a draft', () => {
  it('offers up to three as buttons, never Approve', () => {
    expect(offer(product(2)).buttons?.map((b) => b.id)).toEqual(['pick #12 location id-1', 'pick #12 location id-2', 'cancel #12']);
    expect(offer(product(3)).buttons?.map((b) => b.title)).toEqual(['Rack 1', 'Rack 2', 'Rack 3']);
  });

  it('offers more as a list of at most ten rows, the rest behind More', () => {
    expect(offer(product(5)).list?.rows).toHaveLength(6);
    const first = offer(product(20)).list!.rows;
    expect(first).toHaveLength(10);
    expect(first[8]!.id).toBe('more #12 1');
    expect(offer(product(20), 2).list!.rows.map((r) => r.id)).toEqual(['pick #12 location id-17', 'pick #12 location id-18', 'pick #12 location id-19', 'pick #12 location id-20', 'more #12 0', 'cancel #12']);
  });

  it('asks for a missing price to be typed', () => {
    const out = offer(product(0, null));
    expect(out.body).toContain('selling price');
    expect(out.buttons?.map((b) => b.id)).toEqual(['cancel #12']);
  });

  it('leaves a complete draft as it was', () => expect(offer(product(0))).toBe(reply));

  it('leaves a photo draft missing several things to the Fill in form, when there is one', () => {
    const line = (index: number) => ({ index, name: `Soap ${index}`, isNew: true, productId: null, removed: false, sellingPrice: null, quantity: 1, rate: null, doubts: [] });
    const task = { type: 'reading.add_products', taskNumber: 9, payload: { reading: true, action: 'add_products', lines: [line(1), line(2)] } };
    expect(offerChoices(reply, task, { formAvailable: true })).toBe(reply);
    expect(offerChoices(reply, task, { formAvailable: false }).body).toContain('selling price of line 1');
  });

  it('reads taps and typed numbers, and nothing else', () => {
    expect(parseTap('pick #12 warehouse 3f1c')).toEqual({ kind: 'pick', task: 12, field: 'warehouse', value: '3f1c' });
    expect(parseTap('more #12 2')).toEqual({ kind: 'more', task: 12, page: 2 });
    expect(parseTap('pick the red one')).toBeNull();
    expect(typedNumber('₹ 1,250.50', 'price')).toBe(1250.5);
    expect(typedNumber('price 45', 'price')).toBe(45);
    expect(typedNumber('qty is 10', 'quantity')).toBe(10);
    expect(typedNumber('qty 10', 'price')).toBeNull();
    expect(typedNumber('3 qty 20', 'quantity')).toBeNull();
    expect(typedNumber(' '.repeat(5000), 'price')).toBeNull();
  });
});
