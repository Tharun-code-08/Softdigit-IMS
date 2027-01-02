import { describe, expect, it } from 'vitest';
import { normalizeProduct } from '@/lib/product-record';
import {
  buildSheetHtml, entryKey, LABEL_SIZES, labelCount, labelOf, labelsFor, labelsOfGoods, pictureKey, qrSide, symbolOf, totalLabels, withChoice, withLabels, type LabelOptions, type LabelPack, type LabelSizeKey, type QueueEntry,
} from './labelSheet';

const rice = normalizeProduct({ id: 'p1', productCode: 'RICE-5', description: 'Rice <5 kg>', sellingPrice: 320 });
const queue: QueueEntry[] = [{ product: rice, count: '2', pack: null, barcode: null }];
const PICTURES = { 'code128:RICE-5': 'data:image/png;base64,AAAA', 'qrcode:RICE-5': 'data:image/png;base64,AAAA' };
const options: LabelOptions = { size: 'small', code: 'barcode', showName: true, showBarcode: true, showPrice: true, showMrp: true, showSku: false };
const sheet = (change: Partial<LabelOptions> = {}) => buildSheetHtml(queue, PICTURES, { ...options, ...change }, (value) => `Rs ${value}`);
const count = (html: string, part: string) => html.split(part).length - 1;

describe('a label sheet', () => {
  it('prints the barcode alone: its picture already reads the code out', () => {
    const html = sheet();
    expect(count(html, '<div class="label">')).toBe(2);
    expect(count(html, '<img ')).toBe(2);
    expect(html).not.toContain('>RICE-5<');
    expect(html).toContain('Rice &lt;5 kg&gt;');
  });

  it('prints a QR code square, beside the words, with the product code written out', () => {
    const html = sheet({ code: 'qr' });
    expect(count(html, '<div class="label qr">')).toBe(2);
    expect(html).toContain('.label.qr { flex-direction: row;');
    expect(count(html, '<img src="data:image/png;base64,AAAA" style="width:22mm;height:22mm;"/><div class="words">')).toBe(2);
    expect(count(html, '>RICE-5<')).toBe(2);
  });

  it('leaves the code out when it is switched off, whichever kind is chosen', () => {
    for (const code of ['barcode', 'qr'] as const) {
      const html = sheet({ code, showBarcode: false, showSku: true });
      expect(html).not.toContain('<img ');
      expect(html).not.toContain('<div class="label qr">');
      expect(count(html, '>RICE-5<')).toBe(2);
    }
  });

  it('prints the MRP of products that have one, unless it is switched off', () => {
    const packed = [{ ...queue[0], product: { ...rice, mrp: 340 }, count: '1' }];
    const html = (change: Partial<LabelOptions>) => buildSheetHtml(packed, {}, { ...options, ...change }, (value) => `Rs ${value}`);
    expect(count(html({}), 'MRP Rs 340 (incl. of all taxes)')).toBe(1);
    expect(html({ showMrp: false })).not.toContain('MRP');
    expect(sheet()).not.toContain('MRP');
  });

  it('fits a full page of labels inside the A4 Android prints on, 296.9 mm high', () => {
    for (const size of Object.keys(LABEL_SIZES) as LabelSizeKey[]) {
      const margin = Number(/@page \{ size: A4; margin: ([\d.]+)mm /.exec(sheet({ size }))?.[1]);
      expect(margin).toBeGreaterThan(0);
      expect(2 * margin + LABEL_SIZES[size].h * LABEL_SIZES[size].rows).toBeLessThan(296.9);
    }
  });

  it('keeps the QR code inside every size of label, with room left for the words', () => {
    for (const size of Object.keys(LABEL_SIZES) as LabelSizeKey[]) {
      // Inside a label: 1mm of padding and a 0.2mm cutting guide on each side.
      expect(qrSide(size)).toBeLessThanOrEqual(LABEL_SIZES[size].h - 2.4);
      expect(qrSide(size)).toBeLessThanOrEqual(LABEL_SIZES[size].w / 2);
    }
  });
});

const pen = normalizeProduct({ id: 'pen', productCode: 'PEN-1', description: 'Blue pen', uom: 'PCS', sellingPrice: 8.35, mrp: 10 });
const BOX: LabelPack = { uomId: 'box', code: 'BOX', factor: 12 };

describe('what stands on a label', () => {
  it('is the code of the product, in the bars that it always had', () => {
    expect(labelOf({ product: pen, pack: null, barcode: null })).toEqual({ name: 'Blue pen', code: 'PEN-1', symbol: 'code128', sku: 'PEN-1', price: 8.35, mrp: 10 });
    expect(labelOf({ product: { ...pen, productCode: '8901030865275' }, pack: null, barcode: null }).symbol).toBe('code128');
  });

  it('is the barcode of the pack, with the price of all that is in it', () => {
    expect(labelOf({ product: pen, pack: BOX, barcode: 'PEN-1-BOX' })).toEqual({ name: 'Blue pen · BOX of 12', code: 'PEN-1-BOX', symbol: 'code128', sku: 'PEN-1-BOX', price: 100.2, mrp: 120 });
    // Never the code of a piece: a box would count as one.
    expect(labelOf({ product: { ...pen, mrp: null }, pack: BOX, barcode: null })).toMatchObject({ code: null, mrp: null });
  });

  it('is drawn as on its pack where it is a number of the shops with a right check digit', () => {
    expect(['8901030865275', '96385074', '036000291452'].map(symbolOf)).toEqual(['ean13', 'ean8', 'upca']);
    expect(['8901030865276', '96385075', '036000291453', '12345', '18901030865272', 'PEN-1', ''].map(symbolOf)).toEqual(Array.from({ length: 7 }, () => 'code128'));
    // The same bars as 036000291452, and read as that: in the other bars its first 0 comes back.
    expect(symbolOf('0036000291452')).toBe('code128');
  });

  it('has the picture of its own code on the sheet, also beside another label of the same product', () => {
    const both: QueueEntry[] = [{ product: pen, count: '1', pack: null, barcode: null }, { product: pen, count: '2', pack: BOX, barcode: 'PEN-1-BOX' }];
    const pictures = Object.fromEntries(both.map((entry) => [pictureKey('barcode', labelOf(entry)), `data:${labelOf(entry).code}`]));
    const html = buildSheetHtml(both, pictures, options, (value) => `Rs ${value}`);
    expect([count(html, 'src="data:PEN-1"'), count(html, 'src="data:PEN-1-BOX"'), count(html, 'Blue pen · BOX of 12'), count(html, 'Rs 100.2')]).toEqual([1, 2, 2, 2]);
  });
});

describe('the queue', () => {
  it('counts only a whole number that can be printed', () => {
    expect(['24', ' 7 ', '0', '', '1.5', '-3', '1000', 'x'].map(labelCount)).toEqual([24, 7, 0, 0, 0, 0, 0, 0]);
  });

  it('knows an entry by its product and its pack', () => {
    const once = withLabels([], pen, 1);
    const boxes = withChoice(once, entryKey(once[0]), { pack: BOX, barcode: null });
    expect(boxes).toEqual([{ product: pen, count: '1', pack: BOX, barcode: null }]);
    const both = withLabels(withLabels(boxes, pen, 1), pen, 2);
    expect(both.map(({ count: many, pack }) => [many, pack?.code ?? null])).toEqual([['1', 'BOX'], ['3', null]]);
    expect(totalLabels(both)).toBe(4);
  });

  it('makes one entry of two that become the same, and no more than can be typed', () => {
    const both: QueueEntry[] = [{ product: rice, count: '1', pack: null, barcode: null }, { product: pen, count: '990', pack: BOX, barcode: 'PEN-1-BOX' }, { product: pen, count: '30', pack: null, barcode: null }];
    expect(withChoice(both, entryKey(both[2]), { pack: BOX, barcode: 'PEN-1-BOX' })).toEqual([both[0], { product: pen, count: '999', pack: BOX, barcode: 'PEN-1-BOX' }]);
    // Another code for the same pieces is the same entry.
    expect(withChoice(both, entryKey(both[2]), { pack: null, barcode: '8901030865275' }).map(({ barcode }) => barcode)).toEqual([null, 'PEN-1-BOX', '8901030865275']);
  });

  it('has a label for each piece that came, and one for what is weighed', () => {
    expect([labelsFor(24, 'PCS'), labelsFor(2.5, 'MTR'), labelsFor(25, 'KG'), labelsFor(0.4, 'kg'), labelsFor(5000, 'PCS')]).toEqual([24, 3, 1, 1, 999]);
    const products = new Map([['pen', pen], ['p1', rice]]);
    const goods = [{ productId: 'pen', quantity: '12.0000', uom: 'PCS' }, { productId: 'p1', quantity: 2, uom: 'PCS' }, { productId: 'pen', quantity: 1, uom: 'PCS' }, { productId: 'gone', quantity: 1, uom: 'PCS' }];
    const { queue: made, missing } = labelsOfGoods(goods, products);
    expect([made.map(({ product, count: many }) => [product.id, many]), missing]).toEqual([[['pen', '13'], ['p1', '2']], 1]);
  });
});
