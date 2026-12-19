import { EDIT_WORD, parseCorrections } from './draft-corrections';

const po = (text: string) => parseCorrections(text, 'purchase_order');

describe('parseCorrections: what people write to fix a list', () => {
  it('quantity, with a unit when one is given', () => {
    expect(po('3 qty 20')).toEqual([{ op: 'set', line: 3, field: 'quantity', value: 20 }]);
    expect(po('line 3 quantity to 20 kg')).toEqual([{ op: 'set', line: 3, field: 'quantity', value: 20 }, { op: 'set', line: 3, field: 'unit', value: 'kg' }]);
    expect(po('qty of 3 is 12.5')).toEqual([{ op: 'set', line: 3, field: 'quantity', value: 12.5 }]);
    expect(po('3 qty 20 please')).toEqual([{ op: 'set', line: 3, field: 'quantity', value: 20 }]);
    expect(po('3 is 20 bags')).toEqual([{ op: 'set', line: 3, field: 'quantity', value: 20 }, { op: 'set', line: 3, field: 'unit', value: 'bags' }]);
  });

  it('rate and price: price is the buying price on a PO and the selling price on a product list', () => {
    expect(po('4 rate 45')).toEqual([{ op: 'set', line: 4, field: 'rate', value: 45 }]);
    expect(po('4 price ₹1,200')).toEqual([{ op: 'set', line: 4, field: 'rate', value: 1200 }]);
    expect(po('4 selling 60')).toEqual([{ op: 'set', line: 4, field: 'sellingPrice', value: 60 }]);
    expect(parseCorrections('4 price 60', 'add_products')).toEqual([{ op: 'set', line: 4, field: 'sellingPrice', value: 60 }]);
    expect(parseCorrections('4 buying 45', 'add_products')).toEqual([{ op: 'set', line: 4, field: 'rate', value: 45 }]);
  });

  it('remove, keep and unit', () => {
    expect(po('remove 5')).toEqual([{ op: 'remove', line: 5 }]);
    expect(po('delete lines 2 and 4')).toEqual([{ op: 'remove', line: 2 }, { op: 'remove', line: 4 }]);
    expect(po('drop 3, 5')).toEqual([{ op: 'remove', line: 3 }, { op: 'remove', line: 5 }]);
    expect(po('keep 6')).toEqual([{ op: 'restore', line: 6 }]);
    expect(po('5 unit kg')).toEqual([{ op: 'set', line: 5, field: 'unit', value: 'kg' }]);
  });

  it('a line that is another product, and a line that is right', () => {
    expect(po('line 2 is Parle-G 100g')).toEqual([{ op: 'name_is', line: 2, text: 'Parle-G 100g' }]);
    expect(po('2: Britannia Marie')).toEqual([{ op: 'name_is', line: 2, text: 'Britannia Marie' }]);
    expect(po('ok 3')).toEqual([{ op: 'confirm', line: 3 }]);
    expect(po('3 is correct')).toEqual([{ op: 'confirm', line: 3 }]);
    expect(po('all ok')).toEqual([{ op: 'confirm' }]);
  });

  it('whole-list choices and the heading', () => {
    expect(po('same price')).toEqual([{ op: 'selling_price_same_as_purchase' }]);
    expect(po('add new products')).toEqual([{ op: 'add_new_products' }]);
    expect(po('supplier Ravi Traders')).toEqual([{ op: 'header', field: 'supplier', value: 'Ravi Traders' }]);
    expect(po('date 12/12/2026')).toEqual([{ op: 'header', field: 'date', value: '2026-12-12' }]);
    expect(po('date 2026-12-13')).toEqual([{ op: 'header', field: 'date', value: '2026-12-13' }]);
  });

  it('storage location, said the ways people say it (the "Update storage to main" message)', () => {
    const at = (value: string) => [{ op: 'header', field: 'location', value }];
    expect(po('location Main')).toEqual(at('Main'));
    expect(po('Update storage to main')).toEqual(at('main'));
    expect(po('update the storage location to Main Rack')).toEqual(at('Main Rack'));
    expect(po('change location to Cold Room.')).toEqual(at('Cold Room'));
    expect(po('storage: Main')).toEqual(at('Main'));
    expect(po('store it in Main')).toEqual(at('Main'));
    expect(po('keep them in the Back Store')).toEqual(at('Back Store'));
    expect(po('move all of them to Main')).toEqual(at('Main'));
  });

  it('does not take other sentences for a storage location', () => {
    expect(po('storage')).toBeNull();
    expect(po('update storage')).toBeNull();
    expect(po('store')).toBeNull();
    expect(po('where is the storage located and what is in it, tell me everything you know please')).toBeNull();
  });

  it('several corrections, one per line, in order', () => {
    expect(po('3 qty 20\nremove 5; 4 rate 45')).toEqual([
      { op: 'set', line: 3, field: 'quantity', value: 20 },
      { op: 'remove', line: 5 },
      { op: 'set', line: 4, field: 'rate', value: 45 },
    ]);
  });

  it('never half applies: one part it does not understand sends the whole message to the assistant', () => {
    expect(po('3 qty 20\nmake it cheaper')).toBeNull();
    expect(po('can you change the supplier and also add something')).toBeNull();
    expect(po('hello')).toBeNull();
    expect(po('')).toBeNull();
    expect(po('approve')).toBeNull();
  });

  it('does not take a figure for a name, or a name for a figure', () => {
    expect(po('3 is 20')).toEqual([{ op: 'set', line: 3, field: 'quantity', value: 20 }]);
    expect(po('3 is Sugar 50kg')).toEqual([{ op: 'name_is', line: 3, text: 'Sugar 50kg' }]);
  });
});

describe('EDIT_WORD', () => {
  it('is the word Edit, alone or with a task number', () => {
    expect(EDIT_WORD.exec('edit')?.[1]).toBeUndefined();
    expect(EDIT_WORD.exec('Edit #12')?.[1]).toBe('12');
    expect(EDIT_WORD.test('edit the quantity of line 3')).toBe(false);
  });
});

describe('parseCorrections for returned stock and goods issues', () => {
  const back = (text: string) => parseCorrections(text, 'gi_return');
  it('says the condition of a line, or of all of them, and which issue a line came from', () => {
    expect(back('2 damaged')).toEqual([{ op: 'set', line: 2, field: 'condition', value: 'damaged' }]);
    expect(back('line 3 is expired')).toEqual([{ op: 'set', line: 3, field: 'condition', value: 'expired' }]);
    expect(back('all good')).toEqual([{ op: 'condition_all', value: 'good' }]);
    expect(back('4 gi 12')).toEqual([{ op: 'set', line: 4, field: 'giRef', value: 'GI-12' }]);
    expect(back('2 damaged; 3 good')).toHaveLength(2);
  });
  it('only on a return, so a PO line is not mistaken for one', () => {
    expect(parseCorrections('2 damaged', 'purchase_order')).toBeNull();
    expect(parseCorrections('2 damaged', 'goods_issue')).toBeNull();
  });
  it('a goods issue\'s purpose', () => {
    expect(parseCorrections('purpose production', 'goods_issue')).toEqual([{ op: 'header', field: 'reason', value: 'production' }]);
    expect(parseCorrections('for sales order', 'goods_issue')).toEqual([{ op: 'header', field: 'reason', value: 'sales order' }]);
    expect(parseCorrections('reason: others', 'goods_issue')).toEqual([{ op: 'header', field: 'reason', value: 'others' }]);
    expect(parseCorrections('purpose production', 'gi_return')).toBeNull();
  });
});
