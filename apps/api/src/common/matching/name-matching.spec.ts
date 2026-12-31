import { aliasKey, dice, matchParty, matchProduct, nameSimilarity, nameWords, normalizeName, productsNamed, type ProductCandidate } from './name-matching';

const products: ProductCandidate[] = [
  { id: 'p-brake-250', productCode: 'BO-250', description: 'Brake Oil 250 ml', uom: 'EA', gstRate: 18, barcodes: ['8901234567890'] },
  { id: 'p-brake-100', productCode: 'BO-100', description: 'Brake Oil 100 ml', uom: 'EA', gstRate: 18 },
  { id: 'p-coolant', productCode: 'CL-1L', description: 'Engine Coolant 1 Litre', uom: 'EA', gstRate: 18 },
  { id: 'p-spark', productCode: 'SP-01', description: 'Spark Plug Iridium', uom: 'EA', gstRate: 28 },
];

describe('names in other scripts', () => {
  it('keeps Tamil and Hindi letters, with their vowel signs, instead of dropping them', () => {
    expect(normalizeName('அரிசி 25kg')).toBe('அரிசி 25kg');
    expect(normalizeName('  दाल - 1 किलो ')).toBe('दाल 1 किलो');
    expect(aliasKey('அரிசி 25 kg')).toBe('அரிசி25kg');
  });

  it('gives each name its own alias key, so a Tamil name can be learned', () => {
    expect(aliasKey('அரிசி')).not.toBe('');
    expect(aliasKey('அரிசி')).not.toBe(aliasKey('எண்ணெய்'));
  });

  it('matches a Tamil name the shop learned', () => {
    const learned = matchProduct({ name: 'அரிசி 25kg' }, products, [{ supplierKey: '', aliasKey: aliasKey('அரிசி 25kg'), productId: 'p-spark' }]);
    expect(learned).toMatchObject({ productId: 'p-spark', method: 'alias' });
  });

  it('scores two Tamil names that are alike as alike', () => {
    expect(nameSimilarity('அரிசி 25kg', 'அரிசி 25 kg')).toBe(1);
    expect(nameSimilarity('அரிசி 25kg', 'எண்ணெய் 1l')).toBeLessThan(0.5);
  });
});

describe('matching', () => {
  it('normalises names and builds alias keys', () => {
    expect(normalizeName('  Brake-Oil (250ML) & Co ')).toBe('brake oil 250ml and co');
    expect(aliasKey('Brake-Oil 250 ML')).toBe('brakeoil250ml');
  });

  it('scores identical strings 1 and unrelated ones low', () => {
    expect(dice('brake oil', 'brake oil')).toBe(1);
    expect(dice('brake oil', 'spark plug')).toBeLessThan(0.3);
  });

  it('matches a product code or barcode exactly', () => {
    expect(matchProduct({ name: 'anything', code: 'bo-100' }, products, [])).toMatchObject({ productId: 'p-brake-100', score: 1, method: 'code' });
    expect(matchProduct({ name: 'anything', code: '8901234567890' }, products, [])).toMatchObject({ productId: 'p-brake-250', method: 'barcode' });
  });

  it('uses a bill name learned before, for that supplier first', () => {
    const aliases = [
      { supplierKey: 'sup-1', aliasKey: aliasKey('BRK OIL 250'), productId: 'p-brake-250' },
      { supplierKey: '', aliasKey: aliasKey('BRK OIL 250'), productId: 'p-brake-100' },
    ];
    expect(matchProduct({ name: 'BRK OIL 250' }, products, aliases, 'sup-1')).toMatchObject({ productId: 'p-brake-250', method: 'alias', score: 0.98 });
    expect(matchProduct({ name: 'BRK OIL 250' }, products, aliases, 'sup-2')).toMatchObject({ productId: 'p-brake-100', method: 'alias' });
  });

  it('matches a close name with confidence', () => {
    const m = matchProduct({ name: 'Engine coolant 1 litre' }, products, []);
    expect(m).toMatchObject({ productId: 'p-coolant', method: 'name' });
    expect(m.score).toBeGreaterThanOrEqual(0.9);
  });

  it('does not confuse pack sizes', () => {
    expect(nameSimilarity('Brake oil 250 ml', 'Brake Oil 100 ml')).toBeLessThan(0.7);
    const m = matchProduct({ name: 'Brake oil 250ml' }, products, []);
    expect(m.productId === null || m.productId === 'p-brake-250').toBe(true);
    expect(m.productId).not.toBe('p-brake-100');
  });

  it('leaves a vague name for a person, with suggestions', () => {
    const m = matchProduct({ name: 'Brake oil' }, products, []);
    expect(m.productId).toBeNull();
    expect(m.method).toBe('none');
    expect(m.suggestions.map((s) => s.productId)).toEqual(expect.arrayContaining(['p-brake-250', 'p-brake-100']));
  });

  it('finds nothing for an unknown item', () => {
    expect(matchProduct({ name: 'Wiper blade 18 inch' }, products, [])).toMatchObject({ productId: null, suggestions: [] });
  });

  it('matches a party by GSTIN, then a unique phone, then its name', () => {
    const parties = [
      { id: 's1', name: 'Sri Balaji Traders', gstin: '33AABCS1429B1Z5', phone: '+91 98400 11111' },
      { id: 's2', name: 'Balaji Auto Spares', gstin: null, phone: '9840022222' },
    ];
    expect(matchParty({ name: 'whatever', gstin: '33aabcs1429b1z5', phone: null }, parties)).toMatchObject({ id: 's1', method: 'gstin', score: 1 });
    expect(matchParty({ name: null, gstin: null, phone: '098400 22222' }, parties)).toMatchObject({ id: 's2', method: 'phone' });
    expect(matchParty({ name: 'Sri Balaji Traders.', gstin: null, phone: null }, parties)).toMatchObject({ id: 's1', method: 'name' });
    expect(matchParty({ name: 'Balaji', gstin: null, phone: null }, parties).id).toBeNull();
  });
});

describe('products as people write them', () => {
  const shop: ProductCandidate[] = [
    ['PEN01', 'Blue Pen'], ['PEN02', 'Black Pen'], ['PLG80', 'Parle-G Biscuit 80g'], ['BUL09', 'LED Bulb 9W'], ['BUL12', 'LED Bulb 12W'], ['SPC-009', 'கடுகு'], ['MLK-02', 'பால் FCM'], ['SLT01', 'Tata Salt 1kg'],
  ].map(([productCode, description]) => ({ id: productCode!, productCode: productCode!, description: description!, uom: 'pcs', gstRate: 0 }));
  const found = (name: string) => matchProduct({ name }, shop, []);

  it('takes a code however it is spaced, and inside other words', () => {
    for (const said of ['spc 009', 'SPC009', 'SPC-009 கடுகு', 'SKU: SPC-009', 'கடுகு (SPC-009)']) expect([said, found(said).productId]).toEqual([said, 'SPC-009']);
  });
  it('takes plurals, another order and spacing', () => {
    expect([found('blue pens').productId, found('pen blue').productId, found('led bulb 9 watt').productId, found('tata salt 1 kg').productId]).toEqual(['PEN01', 'PEN01', 'BUL09', 'SLT01']);
  });
  it('suggests for a slip, and says when only one product fits', () => {
    expect(found('blu pen').suggestions[0]?.productId).toBe('PEN01');
    expect(found('FCM Milk').suggestions[0]?.productId).toBe('MLK-02');
    expect(found('parle g')).toMatchObject({ productId: null, onlyFit: 'PLG80' });
  });
  it('never takes another size or colour, and offers all that fit', () => {
    for (const said of ['led bulb 15w', 'red pen', 'parle-g biscuit 250g']) expect([said, found(said).productId, found(said).onlyFit]).toEqual([said, null, undefined]);
    expect(found('led bulb').suggestions.map((s) => s.productId).sort()).toEqual(['BUL09', 'BUL12']);
  });
  it('writes a name one way', () => expect(nameWords('Brake-Oils & 250ML')).toEqual(['brake', 'oil', '250', 'ml']));
  it('finds what a whole message surely names', () => {
    expect(productsNamed('price of கடுகு please\nand SLT01, 10 blue pens', shop).map((p) => p.id).sort()).toEqual(['PEN01', 'SLT01', 'SPC-009']);
    expect(productsNamed('good morning, any news?', shop)).toEqual([]);
  });
  it('stays quick on a large catalogue', () => {
    const many = Array.from({ length: 20_000 }, (_, i) => ({ id: `p${i}`, productCode: `C-${i}`, description: `Item ${(i * 7919) % 5000} type ${String.fromCharCode(97 + (i % 26)).repeat(4)}${i % 911}`, uom: 'pcs', gstRate: 0 }));
    const started = Date.now();
    for (let i = 0; i < 40; i++) matchProduct({ name: `itm ${i} tipe bbbb${i}` }, many, []);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe('parties as people write them', () => {
  const parties = ['Kumar Agencies', 'Asha Stores', 'Sri Balaji Traders', 'Sri Balaji Trading Co'].map((name, i) => ({ id: name, name, gstin: null, phone: `98765433${10 + i}` }));
  const found = (name: string) => matchParty({ name, gstin: null, phone: null }, parties);
  it('takes nobody for a word half the trade has', () => expect([found('store').id, found('store').onlyFit]).toEqual([null, undefined]));
  it('does not take another trade for the same party', () => {
    const match = found('Kumar Traders');
    expect([match.id, match.onlyFit]).toEqual([null, undefined]);
    expect(match.suggestions[0]?.id).toBe('Kumar Agencies');
  });
  it('knows a party with an address, a title, a slip or by phone', () => {
    for (const [said, wanted] of [['Kumar Agencies - ABC, Main Road, Madurai', 'Kumar Agencies'], ['M/s Asha Stores', 'Asha Stores'], ['Kumar Agency', 'Kumar Agencies'], ['aasha store', 'Asha Stores'], ['kumar', 'Kumar Agencies'], ['9876543311', 'Asha Stores']]) {
      const match = found(said!);
      expect([said, match.id ?? match.onlyFit]).toEqual([said, wanted]);
    }
  });
  it('does not take a stranger for someone who shares a trade word', () => {
    expect(found('Brand New Agencies')).toMatchObject({ id: null, suggestions: [] });
    expect(found('sri balaji').fits).toBe(2);
  });
});
