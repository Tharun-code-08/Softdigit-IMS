import { parsePastedDocument } from './pasted-document';

const order = (body: string) => `PURCHASE ORDER\nSupplier: Anbu Milk\n${body}`;

describe('parsePastedDocument', () => {
  it('reads fields one to a line, with the code and either name', () => {
    const doc = parsePastedDocument(order('SKU: MLK-01\nProduct: பால் SM\nQuantity: 30 l\nUnit Price: ₹60\nTotal Amount: ₹1800\n\nSKU: MLK-03\nProduct: Curd\nQuantity: 45 l\nUnit Price: ₹64.50\n\nCREATE PURCHASE ORDER'));
    expect(doc).toMatchObject({ action: 'purchase_order', party: 'Anbu Milk', more: 0 });
    expect(doc!.lines).toEqual([
      { name: 'பால் SM', code: 'MLK-01', quantity: 30, unit: 'l', rate: 60 },
      { name: 'Curd', code: 'MLK-03', quantity: 45, unit: 'l', rate: 64.5 },
    ]);
  });

  it('reads Tamil labels with two fields on a line, and the date', () => {
    const doc = parsePastedDocument('*PURCHASE ORDER*\nதேதி: 28/12/2026\nSupplier: M.குமார் - ABC, மதுரை\n- SKU: VEG-01\n பொருள்: வெங்காயம்\n Rate: ₹30 | அளவு: 25 கிலோ\n மொத்தம்: ₹750');
    expect(doc).toMatchObject({ date: '2026-12-28', lines: [{ code: 'VEG-01', name: 'வெங்காயம்', quantity: 25, unit: 'கிலோ', rate: 30 }] });
  });

  it('reads one product to a line, with or without a code', () => {
    const doc = parsePastedDocument(order('- MLK-02 - பால் FCM - 55 Ltr x ₹70 = ₹3,850\n- கடுகு - 2 Kg - ₹120'));
    expect(doc!.lines).toEqual([
      { name: 'பால் FCM', code: 'MLK-02', quantity: 55, unit: 'Ltr', rate: 70 },
      { name: 'கடுகு', code: null, quantity: 2, unit: 'Kg', rate: 120 },
    ]);
  });

  it('takes a plain price for the unit or for the line, whichever adds up to the total', () => {
    const lines = '- கடுகு - 2 Kg - ₹260\n- மஞ்சள் - 4 Kg - ₹400\n';
    expect(parsePastedDocument(order(`${lines}மொத்தம்: ₹660`))!.lines.map((l) => l.rate)).toEqual([130, 100]);
    expect(parsePastedDocument(order(`${lines}மொத்தம்: ₹2120`))!.lines.map((l) => l.rate)).toEqual([260, 400]);
  });

  it('counts "10 Box x 120 Pkt = 1200 Pkt" as 1200, and leaves tax lines out', () => {
    const doc = parsePastedDocument('Purchase Order\n*TAX INVOICE - 29/12/2026*\nSupplier: DEMO MARKETING,\n- பொருள்: பிஸ்கட்\n- Qty: 10 Box x 120 Pkt = 1200 Pkt\n- MRP: ₹5.00 / Pkt\n- Rate: ₹4.00 / Pkt\n- CGST 2.5%: ₹117.50\nBill Amount: ₹4,935.00');
    expect(doc).toMatchObject({ party: 'DEMO MARKETING', total: 4935, lines: [{ name: 'பிஸ்கட்', quantity: 1200, rate: 4 }] });
  });

  it('keeps a cost that is no product apart, and says why goods leave', () => {
    expect(parsePastedDocument('PURCHASE INWARD\nSupplier: M.குமார்\nSKU: VEG-02\nQuantity: 22 kg\nRate: ₹20\nVan Rent: ₹800')).toMatchObject({ action: 'goods_receipt', charges: [{ label: 'Van Rent', amount: 800 }], lines: [{ code: 'VEG-02', quantity: 22 }] });
    expect(parsePastedDocument('*GOODS ISSUED*\nFor, Kitchen Usages\n- தக்காளி - 11 கிலோ\n- கீரை - 20 கட்டு')).toMatchObject({ action: 'goods_issue', purpose: 'Usage', lines: [{ quantity: 11 }, { quantity: 20, unit: 'கட்டு' }] });
  });

  it('drafts the first of two orders and says there is one more', () => {
    const one = (n: number, code: string) => `PURCHASE ORDER - ${n}\nSupplier: Anbu Milk\nSKU: ${code}\nQuantity: 3 ltr\nCREATE PURCHASE ORDER\n`;
    expect(parsePastedDocument(one(1, 'MLK-01') + one(2, 'MLK-02'))).toMatchObject({ more: 1, lines: [{ code: 'MLK-01' }] });
  });

  it('reads units, prices and packs as they are meant', () => {
    const one = (line: string) => parsePastedDocument(['PURCHASE ORDER', 'Supplier: Kumar', line].join('\n'))?.lines[0];
    expect(one('Biscuit - 10 Box x 180 Pkt = 1800 Pkt')).toMatchObject({ quantity: 1800, unit: 'Pkt', rate: null });
    expect(one('Biscuit - 10 Box x 180 Pkt')).toMatchObject({ quantity: 1800, unit: 'Pkt', rate: null });
    expect(one('Milk - 60 Ltr x ₹71 = ₹4,260')).toMatchObject({ quantity: 60, unit: 'Ltr', rate: 71 });
    expect(one('Sugar - 500 g - ₹45/kg')).toMatchObject({ quantity: 0.5, unit: 'kg', rate: 45 });
    expect(one('Sugar - 500 g x ₹45 = ₹22.50')).toMatchObject({ quantity: 0.5, unit: 'kg', rate: 45 });
    expect(one('Rice 10 kg ₹45')).toMatchObject({ name: 'Rice', quantity: 10, unit: 'kg', rate: 45 });
  });
  it('knows the size of a packet from the number of packets', () => {
    const one = (line: string) => parsePastedDocument(['PURCHASE ORDER', 'Supplier: Kumar', line].join('\n'))?.lines[0] ?? null;
    for (const line of ['Parle-G - 80 g x 10 pkt', 'Parle-G 80 g x 10 pkt', 'Parle-G - 80 g x 10 pkt = 800 g']) expect([line, one(line)]).toEqual([line, expect.objectContaining({ name: 'Parle-G 80 g', quantity: 10, unit: 'pkt', rate: null })]);
    expect(one('Milk 500 ml x 10 pcs')).toMatchObject({ name: 'Milk 500 ml', quantity: 10, unit: 'pcs', rate: null });
    expect(one('Rice - 10 bag x 25 kg = 250 kg')).toMatchObject({ name: 'Rice', quantity: 250, unit: 'kg' });
    // Ten bags, or 250 kilos? Not ours to settle.
    for (const line of ['Rice - 10 bag x 25 kg', 'Rice 10 bag x 25 kg', 'Parle-G - 10 pkt x 80 g']) expect([line, one(line)]).toEqual([line, null]);
  });
  it('never drops a line of goods in silence: the whole message goes to the assistant', () => {
    for (const line of ['Rice - 10 kg - urgent', 'Biscuit - 10 Box - ₹4/Pkt', 'Biscuit - 10 Box x 180 Pkt = 1700 Pkt']) expect([line, parsePastedDocument(['PURCHASE ORDER', 'Supplier: Kumar', 'Sugar - 5 kg', line].join('\n'))]).toEqual([line, null]);
  });
  it('keeps the unit, batch and expiry given on lines of their own', () => {
    expect(parsePastedDocument(['PURCHASE INWARD', 'Supplier: Kumar', 'Product: Syrup', 'Quantity: 5', 'Unit: Box', 'Batch: B7', 'Expiry: 12/2027'].join('\n'))?.lines).toEqual([expect.objectContaining({ quantity: 5, unit: 'Box', batch: 'B7', expiry: '2027-12-31' })]);
  });
  it('leaves to the assistant whatever is not surely a whole document', () => {
    for (const text of [
      'order 40 blue pen from Kumar Agencies',
      'PO Kumar Agencies\n10 blue pen\n5 steel ruler',
      'PURCHASE ORDER\nSupplier: Anbu Milk\nPlease make it today',
      order('SKU: MLK-01\nProduct: Milk\nQuantity: some'),
      order('SKU: MLK-01\nQuantity: 3 l\nSKU: MLK-02\nProduct: Milk'),
      'how do I make a\npurchase order\nfrom here?',
    ]) expect(parsePastedDocument(text)).toBeNull();
  });

  it('is quick on a long message that is no document', () => {
    const started = Date.now();
    parsePastedDocument(`${'a - '.repeat(2900)}\nb\nc`);
    parsePastedDocument(`PURCHASE ORDER\n${'1'.repeat(11_000)}\nx`);
    // The longest lines that are read at all, as many as fit.
    parsePastedDocument(`PURCHASE ORDER\n${`${'a - 1 '.repeat(65)}\n`.repeat(30)}`);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
