import { describe, expect, it } from 'vitest';
import { cleanBarcode } from './barcode-clean';

describe('a scanned code', () => {
  it('has no space around it', () => {
    expect(cleanBarcode('8901234567890 ')).toBe('8901234567890');
    expect(cleanBarcode('  ITEM001\t')).toBe('ITEM001');
  });

  it('has nothing in it that cannot be seen', () => {
    expect(cleanBarcode('8901234\u200b567890\r\n')).toBe('8901234567890');
    expect(cleanBarcode('\ufeffITEM001 ')).toBe('ITEM001');
  });

  it('has the letters and digits of a keyboard', () => {
    expect(cleanBarcode('\uff29\uff34\uff25\uff2d\uff10\uff10\uff11')).toBe('ITEM001');
  });

  it('is none when it is empty or too long', () => {
    expect(['   ', '', 'x'.repeat(256)].map(cleanBarcode)).toEqual([null, null, null]);
    expect(cleanBarcode('x'.repeat(255))).toHaveLength(255);
  });

  it('keeps what stands in the middle of it', () => {
    expect(cleanBarcode('SD-PROD 001')).toBe('SD-PROD 001');
  });
});
