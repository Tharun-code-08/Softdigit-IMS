import type { ProductCandidate } from '@/common/matching/name-matching';
import { namedCorrection, openLineAnswer } from './draft-answers';
import { namesToLearn } from './learned-names.service';
import type { DraftLine, ReadingDraft } from './reading-draft';

const line = (index: number, name: string, productId: string | null, extra: Partial<DraftLine> = {}) =>
  ({ index, name, written: name, productId, label: productId ? `${name} (P-${index})` : null, suggestions: [], isNew: false, unit: null, quantity: 10, rate: 8, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [], ...extra }) as DraftLine;
const draft = (lines: DraftLine[], extra: Partial<ReadingDraft> = {}) => ({ reading: true, version: 1, action: 'purchase_order', lines, ...extra }) as unknown as ReadingDraft;
const list = draft([line(1, 'Blue Pen', 'p1'), line(2, 'Nataraj Pencil', null)]);
const products: ProductCandidate[] = [
  { id: 'm', productCode: 'SPC-009', description: 'கடுகு', uom: 'kg', gstRate: 0 },
  { id: 't', productCode: 'SPC-003', description: 'மஞ்சள் தூள்', uom: 'kg', gstRate: 0 },
];

describe('namedCorrection', () => {
  it('changes a line by its name', () => {
    expect(namedCorrection(list, 'blue pen 20')).toEqual([{ op: 'set', line: 1, field: 'quantity', value: 20 }]);
    expect(namedCorrection(list, 'blue pen rate 9.50')).toEqual([{ op: 'set', line: 1, field: 'rate', value: 9.5 }]);
    expect(namedCorrection(list, '1 ka 20 kar do')).toEqual([{ op: 'set', line: 1, field: 'quantity', value: 20 }]);
    expect(namedCorrection(list, 'nataraj pencil venda')).toEqual([{ op: 'remove', line: 2 }]);
  });
  it('takes the unit with the quantity', () => {
    const sugar = draft([line(1, 'Sugar', 'p1', { unit: 'kg' })]);
    expect(namedCorrection(sugar, 'sugar 500 g')).toEqual([{ op: 'set', line: 1, field: 'quantity', value: 500 }, { op: 'set', line: 1, field: 'unit', value: 'g' }]);
    expect(namedCorrection(sugar, 'sugar 20 please')).toEqual([{ op: 'set', line: 1, field: 'quantity', value: 20 }]);
  });
  it('never changes another product of the same kind', () => {
    for (const said of ['red pen 20', 'remove red pen', 'red pen vendam']) expect([said, namedCorrection(list, said)]).toEqual([said, null]);
  });
  it('leaves everything else alone', () => {
    for (const said of ['blue pen stock?', 'red ink 20', 'what is the price of blue pen', '20', 'thanks']) expect(namedCorrection(list, said)).toBeNull();
  });
});

describe('openLineAnswer', () => {
  const open = draft([line(1, 'கடுகு', null), line(2, 'மஞ்சள்', null)]);
  it('takes a code, and several with their names, for the lines they name', () => {
    expect(openLineAnswer(open, 'SPC-009', products)).toEqual([{ op: 'use_product', line: 1, productId: 'm', label: 'கடுகு (SPC-009)' }]);
    expect(openLineAnswer(open, 'SPC-003 மஞ்சள் தூள்\nSPC-009 கடுகு', products)).toEqual([
      { op: 'use_product', line: 2, productId: 't', label: 'மஞ்சள் தூள் (SPC-003)' },
      { op: 'use_product', line: 1, productId: 'm', label: 'கடுகு (SPC-009)' },
    ]);
  });
  it('adds as new only for someone who may', () => {
    expect(openLineAnswer(open, 'add as new', products)).toEqual([{ op: 'add_new_products' }]);
    expect(openLineAnswer({ ...open, mayAddProducts: false }, 'add as new', products)).toBeNull();
  });
  it('is not fooled by a question or an unknown word', () => {
    for (const said of ['what is SPC-009?', 'hello', 'make it 20']) expect(openLineAnswer(open, said, products)).toBeNull();
  });
});

describe('namesToLearn', () => {
  const picked = (name: string, suggestions: string[]) => draft([line(1, name, 'p1', { picked: true, suggestions: suggestions.map((label, i) => ({ id: String(i), label })) })]);
  it('keeps a shop’s own word, not one several products share', () => {
    expect(namesToLearn(picked('kala pen', ['Black Pen (PEN02)', 'Blue Pen (PEN01)']))).toHaveLength(1);
    expect(namesToLearn(picked('pen', ['Black Pen (PEN02)', 'Blue Pen (PEN01)']))).toHaveLength(0);
    expect(namesToLearn(draft([line(1, 'kala pen', 'p1')]))).toHaveLength(0);
  });
});
