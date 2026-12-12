import { aliasKey, dice, matchParty, matchProduct, nameSimilarity, normalizeName, type ProductCandidate } from './name-matching';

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
