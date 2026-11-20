import { columnLetters, a1Sheet, spreadsheetIdOf } from './google-sheets-api';
import { missingToCreate, productLayout, productRows, type ProductLayout } from './google-sheets-products';

describe('google sheets helpers', () => {
  it('reads a spreadsheet id from the id or its address, and nothing else', () => {
    const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
    expect(spreadsheetIdOf(id)).toBe(id);
    expect(spreadsheetIdOf(` https://docs.google.com/spreadsheets/d/${id}/edit#gid=0 `)).toBe(id);
    expect(spreadsheetIdOf(`https://docs.google.com/spreadsheets/d/${id}`)).toBe(id);
    expect(spreadsheetIdOf(`https://evil.example/spreadsheets/d/${id}/edit`)).toBeNull();
    expect(spreadsheetIdOf('short')).toBeNull();
    expect(spreadsheetIdOf(`${id}/../x`)).toBeNull();
  });

  it('names columns and quotes tabs as A1 notation needs', () => {
    expect([1, 9, 26, 27, 52, 703].map(columnLetters)).toEqual(['A', 'I', 'Z', 'AA', 'AZ', 'AAA']);
    expect(a1Sheet("Ravi's stock")).toBe("'Ravi''s stock'");
  });
});

describe('products tab', () => {
  const layoutOf = (header: string[]) => productLayout(header) as ProductLayout;

  it('finds each column by its heading, in any order and case, and puts the status after the last one', () => {
    expect(productLayout(['  Selling Price ', 'SKU', 'Name', 'notes', 'HSN/SAC', 'GST %'])).toEqual({
      columns: { sellingPrice: 0, productCode: 1, description: 2, hsnCode: 4, gstRate: 5 },
      status: { index: 6, added: true },
    });
    expect(productLayout(['SKU', 'Import Status', 'Price'])).toEqual({ columns: { productCode: 0, sellingPrice: 2 }, status: { index: 1, added: false } });
  });

  it('refuses a tab with no SKU column, or a column given twice', () => {
    expect(productLayout(['Name', 'Price'])).toEqual({ problem: 'row 1 has no SKU column: name one "SKU"' });
    expect(productLayout(['SKU', 'Price', 'Selling price'])).toEqual({ problem: 'row 1 names the SELLING PRICE column twice ("Price" and "Selling price")' });
  });

  it('reads each row: numbers as a sheet shows them, yes/no, empty cells left out, blank rows skipped', () => {
    const layout = layoutOf(['SKU', 'Name', 'Category', 'UOM', 'HSN', 'GST rate', 'Purchase price', 'Selling price', 'Brand', 'Active']);
    const rows = productRows(
      [
        [],
        [' pen-01 ', 'Blue   pen', 'Stationery', 'PCS', 9608, '18%', '₹1,250.50', 1500, '', 'yes'],
        ['', '', '', '', '', '', '', '', '', ''],
        ['BOX-9', 'Box'],
      ],
      layout,
    );
    expect(rows).toEqual([
      {
        row: 2,
        sku: 'PEN-01',
        values: { description: 'Blue pen', category: 'Stationery', uom: 'PCS', hsnCode: '9608', gstRate: 18, purchasePrice: 1250.5, sellingPrice: 1500, isActive: true },
      },
      { row: 3, blank: true },
      { row: 4, sku: 'BOX-9', values: { description: 'Box' } },
    ]);
  });

  it('reports a bad row and why, and refuses a SKU given twice', () => {
    const layout = layoutOf(['SKU', 'Selling price', 'Active']);
    const rows = productRows([[], ['A-1', 'free', 'maybe'], ['', 10], ['A 1', 5], ['a-1', 3]], layout);
    expect(rows).toEqual([
      { row: 2, sku: 'A-1', values: {}, error: 'selling price is not a number of 0 or more; active is not yes or no' },
      { row: 3, sku: '', values: {}, error: 'no SKU' },
      { row: 4, sku: 'A 1', values: {}, error: 'the SKU may use only letters, digits, "-" and "_", at most 40' },
      { row: 5, sku: 'A-1', values: {}, error: 'SKU A-1 is in row 2 too' },
    ]);
  });

  it('ignores what the import itself wrote when telling a blank row', () => {
    const layout = layoutOf(['SKU', 'Import status']);
    expect(productRows([[], ['', 'Error: no SKU']], layout)).toEqual([{ row: 2, blank: true }]);
  });

  it('names what a new product still needs', () => {
    expect(missingToCreate({ description: 'Pen', sellingPrice: 10 })).toEqual(['category', 'uom', 'purchase price']);
  });
});
