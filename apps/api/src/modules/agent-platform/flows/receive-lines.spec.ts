import { checkReceiveAnswer, formatReceiveText, parseReceiptDate, parseReceiveText, RECEIVE_TEXT_BUDGET, type ReceivableLine, type ReceiveContext } from './receive-lines';

const line = (n: number, over: Partial<ReceivableLine> = {}): ReceivableLine => ({ n, productId: `p${n}`, name: `Product ${n}`, remaining: 10, rate: 100, uom: 'NOS', serialised: false, expiry: 'NONE', ...over });
const context = (lines = [line(1), line(2)], over: Partial<ReceiveContext> = {}): ReceiveContext => ({ poId: 'po1', poNumber: 'PO-00042', shopId: 's1', locations: ['l1', 'l2'], lines, shown: lines.length, ...over });

describe('formatReceiveText', () => {
  it('one numbered line per order line, with what is left as the quantity to receive', () => {
    expect(formatReceiveText([line(1, { name: 'Basmati rice 5kg', remaining: 10 }), line(2, { name: 'Sugar 50kg', remaining: 2.5 })])).toEqual({ text: '1) Basmati rice 5kg, 10\n2) Sugar 50kg, 2.5', shown: 2 });
  });

  it('a comma or a line break in a name would break the format: it is replaced, and long names are cut', () => {
    const { text } = formatReceiveText([line(1, { name: 'Rice, basmati\n5kg ' + 'x'.repeat(60) })]);
    expect(text.split('\n')).toHaveLength(1);
    expect(text.split(',')).toHaveLength(2);
    expect(text.length).toBeLessThan(50);
  });

  it('shows as many lines as fit the box, always at least one, and says how many', () => {
    const many = Array.from({ length: 60 }, (_, i) => line(i + 1, { name: 'A product name of some length' }));
    const { text, shown } = formatReceiveText(many);
    expect(text.length).toBeLessThanOrEqual(RECEIVE_TEXT_BUDGET);
    expect(shown).toBeGreaterThan(5);
    expect(shown).toBeLessThan(60);
    expect(text.split('\n')).toHaveLength(shown);
    expect(formatReceiveText([line(1, { name: 'y'.repeat(500) })]).shown).toBe(1);
  });

  it('nothing to show is an empty box', () => {
    expect(formatReceiveText([])).toEqual({ text: '', shown: 0 });
  });
});

describe('parseReceiptDate', () => {
  it.each([
    ['2027-03-31', '2027-03-31'],
    ['31/03/2027', '2027-03-31'],
    ['31-3-2027', '2027-03-31'],
    ['31.03.27', '2027-03-31'],
    [' 5/1/2028 ', '2028-01-05'],
  ])('%s is %s', (input, out) => expect(parseReceiptDate(input)).toBe(out));

  it.each([['31/02/2027'], ['2027-13-01'], ['00/01/2027'], ['march'], [''], ['2027/03/31'], ['31/03']])('%s is not a date', (input) => expect(parseReceiptDate(input)).toBeNull());
});

describe('parseReceiveText', () => {
  it('number, name, quantity, optional batch and expiry', () => {
    const out = parseReceiveText('1) Rice, 10\n2. Sugar, 4, B-17, 31/03/2027\n3: Tea, 0');
    expect(out.problems).toEqual([]);
    expect(out.rows).toEqual([{ n: 1, quantity: 10, batch: null, expiry: null }, { n: 2, quantity: 4, batch: 'B-17', expiry: '2027-03-31' }, { n: 3, quantity: 0, batch: null, expiry: null }]);
  });

  it('a line with the name and no quantity receives none', () => {
    expect(parseReceiveText('1) Rice').rows).toEqual([{ n: 1, quantity: 0, batch: null, expiry: null }]);
  });

  it('says what is wrong, with the line it is on', () => {
    const out = parseReceiveText('Rice, 10\n2) Sugar, lots\n3) Tea, 4, B1, tomorrow\n4) Salt, 1, a, 2027-01-01, extra\n5) Oil, 1\n5) Oil, 2');
    expect(out.problems).toEqual([
      '“Rice, 10”: start each line with its number, like 1) or 2)',
      'Line 2: the quantity “lots” is not a number',
      'Line 3: the expiry date “tomorrow” is not a date: write it like 31/03/2027',
      'Line 4: too many commas. Write: 4) name, quantity, batch, expiry date',
      'Line 5 is there twice',
    ]);
    expect(out.rows.map((r) => r.n)).toEqual([5]);
  });

  it('is not fooled by what is not text', () => {
    for (const v of [undefined, null, 5, {}]) expect(parseReceiveText(v)).toEqual({ rows: [], problems: [] });
  });
});

describe('checkReceiveAnswer', () => {
  const ok = (raw: Record<string, unknown>, ctx = context()) => checkReceiveAnswer({ storage_location: 'l1', ...raw }, ctx);

  it('accepts quantities against order lines, by their number, not their name', () => {
    const out = ok({ items: '1) Something else entirely, 4\n2) Another name, 10, B9, 31/03/2027', supplier_ref: ' INV-77 ', remarks: 'by van' });
    expect(out).toEqual({ ok: true, value: { items: [{ n: 1, productId: 'p1', rate: 100, quantity: 4 }, { n: 2, productId: 'p2', rate: 100, quantity: 10, batchNumber: 'B9', expiryDate: '2027-03-31' }], storageLocationId: 'l1', supplierRef: 'INV-77', remarks: 'by van', full: false } });
  });

  it('a full receipt is every line of the order, in full', () => {
    expect(ok({ items: '1) a, 10\n2) b, 10' })).toMatchObject({ ok: true, value: { full: true } });
    expect(ok({ items: '1) a, 10' })).toMatchObject({ ok: true, value: { full: false } });
    expect(ok({ items: '1) a, 10\n2) b, 9' })).toMatchObject({ ok: true, value: { full: false } });
    // An order with one line, received in full, is a full receipt; with two lines, receiving only one is not (above).
    expect(ok({ items: '1) a, 10' }, context([line(1)], { shown: 1 }))).toMatchObject({ value: { full: true } });
  });

  it('a line with 0, or none, is simply not received', () => {
    const out = ok({ items: '1) a, 0\n2) b, 3' });
    expect(out).toMatchObject({ ok: true, value: { items: [{ n: 2, quantity: 3 }] } });
  });

  it('more than is left is a problem, said with the line and what is left', () => {
    const out = ok({ items: '1) Product 1, 11' });
    expect(out).toMatchObject({ ok: false, problems: ['Line 1 (Product 1): only 10 left on the order'] });
  });

  it('a line that is not on the order is a problem', () => {
    expect(ok({ items: '1) a, 1\n9) z, 1' })).toMatchObject({ ok: false, problems: ['Line 9 is not on this order'] });
  });

  it('nothing received is a problem, and how to fix it is said', () => {
    expect(ok({ items: '1) a, 0\n2) b, 0' })).toMatchObject({ ok: false, problems: [expect.stringContaining('Nothing to receive')] });
    expect(ok({ items: '' })).toMatchObject({ ok: false, problems: [expect.stringContaining('keep at least one line')] });
  });

  it('a product with serial numbers cannot be received from a text line; one that must carry an expiry needs one', () => {
    const ctx = context([line(1, { serialised: true }), line(2, { expiry: 'MANDATORY' })]);
    expect(ok({ items: '1) a, 1' }, ctx)).toMatchObject({ ok: false, problems: [expect.stringContaining('needs serial numbers')] });
    expect(ok({ items: '2) b, 1' }, ctx)).toMatchObject({ ok: false, problems: [expect.stringContaining('needs an expiry date')] });
    expect(ok({ items: '2) b, 1, B1, 31/03/2027' }, ctx)).toMatchObject({ ok: true });
    // A product that needs none is not refused for lacking one.
    expect(ok({ items: '1) a, 1' }, context([line(1, { expiry: 'OPTIONAL' })]))).toMatchObject({ ok: true });
  });

  it('a storage location that was not offered is refused; none given is left to the handler (one location needs no question)', () => {
    expect(ok({ items: '1) a, 1', storage_location: 'l-other' })).toMatchObject({ ok: false, problems: ['Choose a storage location from the list.'] });
    const none = checkReceiveAnswer({ items: '1) a, 1' }, context());
    expect(none).toMatchObject({ ok: true });
    expect(none.ok && none.value).not.toHaveProperty('storageLocationId');
    expect(checkReceiveAnswer({ items: '1) a, 1', storage_location: 'none' }, context())).toMatchObject({ ok: true });
  });

  it('says every problem at once and keeps what was fine, with the items as typed', () => {
    const out = ok({ items: '1) a, 50\n2) b, 1', supplier_ref: 'x'.repeat(61), remarks: 'by van', storage_location: 'l2' });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.problems).toEqual(['Line 1 (Product 1): only 10 left on the order', 'The supplier’s bill or challan number is too long (60 characters at most).']);
    expect(out.prefill).toEqual({ items: '1) a, 50\n2) b, 1', storageLocationId: 'l2', remarks: 'by van' });
  });
});
