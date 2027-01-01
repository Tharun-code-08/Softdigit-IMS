import { describe, expect, it } from 'vitest';
import { buildSheetHtml, LABEL_SIZES, qrSide, type LabelOptions, type LabelSizeKey, type QueueEntry } from './labelSheet';

const queue = [{ product: { id: 'p1', productCode: 'RICE-5', description: 'Rice <5 kg>', sellingPrice: 320 }, quantity: 2 }] as unknown as QueueEntry[];
const options: LabelOptions = { size: 'small', code: 'barcode', showName: true, showBarcode: true, showPrice: true, showMrp: true, showSku: false };
const sheet = (change: Partial<LabelOptions> = {}) => buildSheetHtml(queue, { p1: 'data:image/png;base64,AAAA' }, { ...options, ...change }, (value) => `Rs ${value}`);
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
    const packed = [{ product: { ...queue[0].product, mrp: 340 }, quantity: 1 }];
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
