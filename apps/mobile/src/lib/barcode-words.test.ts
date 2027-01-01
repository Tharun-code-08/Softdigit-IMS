import { describe, expect, it } from 'vitest';
import { barcodeKind } from './barcode-words';

describe('the kinds of barcodes', () => {
  it('have the words of the website, also one that this app does not know yet', () => {
    expect(['EAN13', 'INTERNAL', 'DATA_MATRIX'].map(barcodeKind)).toEqual(['EAN-13', 'Internal', 'Data matrix']);
  });
});
