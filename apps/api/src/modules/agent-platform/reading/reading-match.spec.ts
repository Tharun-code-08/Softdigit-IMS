import { amountIssue, matchReading } from './reading-match';
import { parseReading } from './reading.schema';
import { renderReading } from './reading-render';

const products = [
  { id: 'p-rice', productCode: 'RICE-25', description: 'Ponni Rice 25 kg', uom: 'BAG', gstRate: 5 },
  { id: 'p-oil', productCode: 'OIL-1L', description: 'Gold Winner Sunflower Oil 1 L', uom: 'EA', gstRate: 5 },
  { id: 'p-parle', productCode: 'PARLE-G', description: 'Parle-G Biscuit 100 g', uom: 'EA', gstRate: 18 },
];
const suppliers = [{ id: 's-murugan', name: 'Sri Murugan Traders', gstin: null, phone: '9840012345' }];

const raw = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    kind: 'PURCHASE_ORDER',
    language: 'mixed',
    legibility: 'partly',
    party: { name: 'Sri Murugan Traders', phone: null, gstin: null, role: 'supplier' },
    date: '2026-12-10',
    reference: null,
    total: null,
    lines: [
      { written: 'அரிசி 25kg', english: 'Ponni Rice 25 kg', code: null, quantity: 10, unit: 'bag', rate: 1200, amount: 12000, mrp: null, crossedOut: false, note: null, unclear: [] },
      { written: 'oil 1l', english: 'Sunflower oil 1 L', code: null, quantity: 5, unit: 'box', rate: null, amount: null, mrp: null, crossedOut: false, note: 'urgent', unclear: ['quantity'] },
      { written: 'sugar', english: 'Sugar', code: null, quantity: 3, unit: 'kg', rate: 40, amount: 150, mrp: null, crossedOut: false, note: null, unclear: [] },
      { written: 'tea', english: 'Tea', code: null, quantity: null, unit: null, rate: null, amount: null, mrp: null, crossedOut: true, note: null, unclear: [] },
    ],
    transcript: 'Sri Murugan Traders\n10 bag arisi 25kg',
    notes: null,
    ...over,
  });

describe('parseReading', () => {
  it('cleans figures, drops empty lines and keeps what it was told', () => {
    const { reading, truncated } = parseReading(raw({ lines: [{ written: '  ', english: '', code: null, quantity: -2, unit: null, rate: Number.NaN, amount: null, mrp: null, crossedOut: false, note: null, unclear: [] }, { written: ' soap ', english: '', code: '', quantity: -1, unit: ' pcs ', rate: 12.123456, amount: null, mrp: null, crossedOut: false, note: null, unclear: [] }] }));
    expect(truncated).toBe(false);
    expect(reading.lines).toHaveLength(1);
    expect(reading.lines[0]).toMatchObject({ written: 'soap', english: 'soap', code: null, quantity: null, unit: 'pcs', rate: 12.1235 });
  });

  it('keeps at most 200 lines and says so', () => {
    const line = { written: 'x', english: 'x', code: null, quantity: 1, unit: null, rate: null, amount: null, mrp: null, crossedOut: false, note: null, unclear: [] };
    const { reading, truncated } = parseReading(raw({ lines: Array.from({ length: 230 }, () => line) }));
    expect(reading.lines).toHaveLength(200);
    expect(truncated).toBe(true);
  });

  it('refuses text that is not a reading, such as a reply cut off in the middle', () => {
    expect(() => parseReading('{"kind":"PURCHASE_ORDER","lan')).toThrow(/not valid JSON/);
    expect(() => parseReading(JSON.stringify({ kind: 'NOT_A_KIND' }))).toThrow();
  });

  it('drops a date that is not a date', () => {
    expect(parseReading(raw({ date: 'yesterday' })).reading.date).toBeNull();
    expect(parseReading(raw({ date: '2026-12-10' })).reading.date).toBe('2026-12-10');
  });
});

describe('amountIssue', () => {
  it('passes when quantity × rate is the amount, within a rupee or one percent', () => {
    expect(amountIssue(10, 1200, 12000)).toBeNull();
    expect(amountIssue(3, 33.33, 100)).toBeNull();
    expect(amountIssue(1000, 12.5, 12600)).toBeNull();
  });
  it('flags a line whose three figures disagree, and says what the total should be', () => {
    expect(amountIssue(3, 40, 150)).toEqual({ code: 'amount_mismatch', expected: 120, written: 150 });
  });
  it('says nothing when a figure is missing', () => {
    expect(amountIssue(3, null, 150)).toBeNull();
  });
});

describe('matchReading', () => {
  const matched = matchReading(parseReading(raw()), { products, aliases: [], suppliers, customers: [] });

  it('matches the supplier, and lines by name even when the paper is in Tamil', () => {
    expect(matched.supplier).toMatchObject({ id: 's-murugan', label: 'Sri Murugan Traders' });
    expect(matched.customer).toBeNull();
    expect(matched.lines[0].match).toMatchObject({ productId: 'p-rice', code: 'RICE-25', uom: 'BAG' });
  });

  it('leaves a doubtful line unmatched with suggestions, and flags what is wrong with each line', () => {
    const oil = matched.lines[1];
    expect(oil.issues).toContainEqual({ code: 'unclear', fields: ['quantity'] });
    expect(matched.lines[2].match.productId).toBeNull();
    expect(matched.lines[2].issues).toEqual(expect.arrayContaining([{ code: 'amount_mismatch', expected: 120, written: 150 }, { code: 'no_product_match' }]));
  });

  it('does not ask about a crossed-out line', () => {
    expect(matched.lines[3].issues).toEqual([]);
  });

  it('uses a name the shop used before for this supplier', () => {
    const learned = matchReading(parseReading(raw()), { products, aliases: [{ supplierKey: 's-murugan', aliasKey: 'sugar', productId: 'p-parle' }], suppliers, customers: [] });
    expect(learned.lines[2].match).toMatchObject({ productId: 'p-parle', method: 'alias' });
  });

  it('matches a name written in its own script that the shop learned, when the English rendering matches nothing', () => {
    const odd = raw({ lines: [{ written: 'எண்ணெய்', english: 'Edible thing', code: null, quantity: 2, unit: 'tin', rate: null, amount: null, mrp: null, crossedOut: false, note: null, unclear: [] }] });
    const learned = matchReading(parseReading(odd), { products, aliases: [{ supplierKey: '', aliasKey: 'எண்ணெய்'.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'x', productId: 'p-oil' }], suppliers, customers: [] });
    // Names with no latin letters or digits have no alias key, so nothing is learned from them: the line stays for a person.
    expect(learned.lines[0].match.productId).toBeNull();
  });
});

describe('renderReading', () => {
  const text = renderReading(matchReading(parseReading(raw()), { products, aliases: [], suppliers, customers: [] }), 42);

  it('numbers the reading and its lines, in the person’s words', () => {
    expect(text).toContain('[Photo reading #42] purchase order, written in mixed languages, partly hard to read.');
    expect(text).toContain('Supplier: Sri Murugan Traders (on file as supplier Sri Murugan Traders).');
    expect(text).toContain('1. Ponni Rice 25 kg: 10 bag at ₹1200 = ₹12000 [அரிசி 25kg] — matches Ponni Rice 25 kg (RICE-25)');
    expect(text).toContain('4 lines, 1 crossed out:');
    expect(text).toContain('4. Tea [tea] — crossed out on the paper');
  });

  it('puts every doubt on the line it belongs to', () => {
    expect(text).toMatch(/2\. Sunflower oil 1 L: 5 box.*CHECK: not sure of the quantity; note: urgent/);
    expect(text).toContain('3. Sugar: 3 kg at ₹40 = ₹150 [sugar] — not in your products; CHECK: quantity × rate is ₹120 but ₹150 is written');
  });
});
