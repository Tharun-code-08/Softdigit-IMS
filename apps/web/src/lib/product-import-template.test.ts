import { describe, expect, it, vi } from 'vitest';
import { downloadProductImportTemplate } from './product-import-template';

// The template builds its workbook with xlsx, which loads only when asked for (it is about 400 KB),
// so the Products page doesn't carry it.

const xlsx = vi.hoisted(() => ({
  utils: {
    aoa_to_sheet: vi.fn(() => ({})),
    json_to_sheet: vi.fn(() => ({})),
    book_new: vi.fn(() => ({ sheets: [] as string[] })),
    book_append_sheet: vi.fn((book: { sheets: string[] }, _sheet: unknown, name: string) => book.sheets.push(name)),
  },
  writeFile: vi.fn(),
}));
vi.mock('xlsx', () => xlsx);

describe('downloadProductImportTemplate', () => {
  it('loads xlsx on demand and writes the instructions, products and storage-location sheets', async () => {
    await downloadProductImportTemplate({
      sampleShopNumber: 'S-1',
      storageLocations: [{ shopNumber: 'S-1', shopName: 'Main', code: 'A1', name: 'Aisle 1', isActive: true }],
    });
    const book = xlsx.utils.book_new.mock.results[0].value as { sheets: string[] };
    expect(book.sheets).toEqual(['Instructions', 'Products', 'Storage Locations']);
    expect(xlsx.writeFile).toHaveBeenCalledWith(book, 'products-upload-template.xlsx');
  });

  it('leaves out the Shop column for a single-shop user', async () => {
    await downloadProductImportTemplate({ fixedShopNumber: 'S-1' });
    const header = (xlsx.utils.json_to_sheet.mock.calls.at(-1) as unknown as [unknown, { header: string[] }])[1].header;
    expect(header).not.toContain('Shop');
  });
});
