import { describe, expect, it, vi } from 'vitest';
import { lookupBarcode } from './use-barcodes';

const get = vi.fn();
vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

describe('lookupBarcode', () => {
  it("reads the API's wrapped answer, with the unit a box barcode is on (B3.1d)", async () => {
    get.mockResolvedValue({ data: { success: true, data: { found: true, barcode: 'SKU-1-BOX', duplicate: false, matchedType: 'INTERNAL', unit: { code: 'BOX', factor: 12 }, product: { id: 'p1' } }, meta: {} } });
    const result = await lookupBarcode('SKU-1-BOX', 'GOODS_RECEIPT', 's1');
    expect(result).toMatchObject({ found: true, unit: { code: 'BOX', factor: 12 }, product: { id: 'p1' } });
    expect(get).toHaveBeenCalledWith('/barcodes/lookup', { params: { code: 'SKU-1-BOX', action: 'GOODS_RECEIPT', source: 'WEB', shopId: 's1' } });
  });

  it('still reads an unwrapped answer', async () => {
    get.mockResolvedValue({ data: { found: false, barcode: 'X1', duplicate: false, policy: 'ASK' } });
    expect(await lookupBarcode('X1')).toMatchObject({ found: false, policy: 'ASK' });
  });
});
