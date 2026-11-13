import { ImportDomain } from '@prisma/client';
import { mappingFromSuggestions, suggestMapping } from './column-mapping';
import { GST_RATES, BASE_UNITS } from './import-context.service';
import { summarize, validateRows, type StagedRow, type ValidationContext } from './import-validation';

const SHOP = { id: 'shop-1', shopNumber: 'HQ-001', shopName: 'Head Office', isActive: true };
const SHOP2 = { id: 'shop-2', shopNumber: 'BR-002', shopName: 'Branch', isActive: true };

function ctx(domain: ImportDomain, headers: string[], over: Partial<ValidationContext> = {}): ValidationContext {
  return {
    mapping: mappingFromSuggestions(suggestMapping(domain, headers)),
    headers,
    today: '2026-11-13',
    accountingCurrency: 'INR',
    taxRegime: 'GST',
    allowedTaxRates: GST_RATES,
    allowedUnits: new Set(BASE_UNITS),
    knownCategories: new Set(['staples']),
    defaultShopId: SHOP.id,
    defaultDate: null,
    shops: [SHOP, SHOP2],
    storageLocations: new Map([[SHOP.id, new Map([['MAIN', 'loc-1']])]]),
    products: new Map(),
    barcodes: new Set(),
    supplierCodes: new Map(),
    supplierNames: new Map(),
    customers: new Map(),
    stockedProductShops: new Set(),
    openingBalanceKeys: new Set(),
    firstTransactionDate: null,
    skuLimit: { max: null, current: 0 },
    ...over,
  };
}

const rows = (...cells: string[][]): StagedRow[] => cells.map((c, i) => ({ rowNumber: i + 2, cells: c }));
const codes = (result: ReturnType<typeof validateRows>, row?: number) => result.issues.filter((i) => row === undefined || i.rowNumber === row).map((i) => i.code);

describe('product validation', () => {
  const headers = ['SKU', 'Item Name', 'Category', 'Unit', 'Barcode', 'Purchase Price', 'Selling Price', 'GST Rate', 'HSN', 'Supplier'];

  it('accepts a clean row and normalises it', () => {
    const result = validateRows(ImportDomain.PRODUCTS, rows(['R-1', 'Rice 5kg', 'Staples', 'bag', '890123', '420', '499', '5', '1006', '']), ctx(ImportDomain.PRODUCTS, headers));
    expect(result.rows[0]).toMatchObject({ status: 'VALID', naturalKey: 'R-1', normalized: { sku: 'R-1', unit: 'BAG', purchasePrice: 420, sellingPrice: 499, taxRate: 5, shopId: SHOP.id } });
    expect(codes(result).filter((c) => c !== 'NEW_CATEGORY')).toEqual([]);
  });

  it('one invalid row among valid rows is isolated to that row', () => {
    const result = validateRows(
      ImportDomain.PRODUCTS,
      rows(
        ['R-1', 'Rice', 'Staples', 'PCS', '', '10', '12', '5', '1006', ''],
        ['R-2', '', 'Staples', 'PCS', '', '-4', '12', '7', '1006', ''],
        ['R-3', 'Oil', 'Staples', 'PCS', '', '10', '12', '18', '1507', ''],
      ),
      ctx(ImportDomain.PRODUCTS, headers),
    );
    expect(result.rows.map((r) => r.status)).toEqual(['VALID', 'INVALID', 'VALID']);
    expect(codes(result, 3)).toEqual(expect.arrayContaining(['MISSING_REQUIRED_FIELD', 'NEGATIVE_PRICE', 'INVALID_TAX_RATE']));
    expect(result.rows[1].normalized).toBeNull();
    const issue = result.issues.find((i) => i.code === 'NEGATIVE_PRICE')!;
    expect(issue).toMatchObject({ rowNumber: 3, column: 'Purchase Price', originalValue: '-4', severity: 'ERROR' });
    expect(issue.suggestion).toBeTruthy();
  });

  it('flags duplicate SKUs in the file and against existing products', () => {
    const result = validateRows(
      ImportDomain.PRODUCTS,
      rows(['R-1', 'Rice', 'Staples', 'PCS', '', '10', '12', '5', '1006', ''], ['r-1', 'Rice again', 'Staples', 'PCS', '', '10', '12', '5', '1006', ''], ['OLD', 'Old item', 'Staples', 'PCS', '', '1', '2', '0', '', '']),
      ctx(ImportDomain.PRODUCTS, headers, { products: new Map([['OLD', { id: 'p-old', isActive: true }]]) }),
    );
    expect(result.rows.map((r) => r.status)).toEqual(['VALID', 'DUPLICATE', 'DUPLICATE']);
    expect(codes(result, 3)).toContain('DUPLICATE_IN_FILE');
    expect(codes(result, 4)).toContain('SKU_EXISTS');
    expect(summarize(result)).toMatchObject({ totalRows: 3, validRows: 1, duplicateRows: 2 });
  });

  it('checks units, barcodes, supplier references and the tax configuration', () => {
    const result = validateRows(
      ImportDomain.PRODUCTS,
      rows(['A', 'x', 'Staples', 'BUCKET', '111', '1', '2', '5', '1006', 'NOPE'], ['B', 'y', 'Staples', 'PCS', '111', '1', '2', '5', '12', '']),
      ctx(ImportDomain.PRODUCTS, headers, { barcodes: new Set(['999']) }),
    );
    expect(codes(result, 2)).toEqual(expect.arrayContaining(['INVALID_UNIT', 'MISSING_SUPPLIER_REFERENCE']));
    expect(codes(result, 3)).toEqual(expect.arrayContaining(['INVALID_HSN', 'DUPLICATE_BARCODE']));
  });

  it('reports a missing category with its own code and a full SKU quota as critical', () => {
    const result = validateRows(ImportDomain.PRODUCTS, rows(['A', 'x', '', 'PCS', '', '1', '2', '0', '', ''], ['B', 'y', 'Staples', 'PCS', '', '1', '2', '0', '', '']), ctx(ImportDomain.PRODUCTS, headers, { skuLimit: { max: 100, current: 100 } }));
    expect(codes(result, 2)).toContain('MISSING_CATEGORY');
    expect(result.issues.find((i) => i.code === 'SKU_LIMIT_EXCEEDED')).toMatchObject({ severity: 'CRITICAL', rowNumber: null });
  });

  it('flags an unknown store as an invalid warehouse reference', () => {
    const h = [...headers, 'Store'];
    const result = validateRows(ImportDomain.PRODUCTS, rows(['A', 'x', 'Staples', 'PCS', '', '1', '2', '0', '', '', 'NOWHERE']), ctx(ImportDomain.PRODUCTS, h));
    expect(codes(result)).toContain('INVALID_WAREHOUSE');
  });
});

describe('supplier and customer validation', () => {
  it('rejects invalid emails, phones, GSTINs and existing codes', () => {
    const headers = ['Supplier Code', 'Supplier Name', 'Email', 'Phone', 'GSTIN'];
    const result = validateRows(
      ImportDomain.SUPPLIERS,
      rows(['S1', 'Acme', 'bad-email', '12', '29ABCDE1234F1Z9'], ['S2', 'Beta', 'b@example.com', '+919800000001', ''], ['EXIST', 'Gamma', '', '', '']),
      ctx(ImportDomain.SUPPLIERS, headers, { supplierCodes: new Map([['EXIST', { id: 's-x', name: 'Gamma', archived: false }]]) }),
    );
    expect(codes(result, 2)).toEqual(expect.arrayContaining(['INVALID_EMAIL', 'INVALID_PHONE', 'INVALID_TAX_ID']));
    expect(result.rows[1].status).toBe('VALID');
    expect(codes(result, 4)).toContain('SUPPLIER_EXISTS');
  });

  it('treats a customer code as unique per store', () => {
    const headers = ['Customer Code', 'Customer Name', 'Store', 'Credit Limit'];
    const result = validateRows(
      ImportDomain.CUSTOMERS,
      rows(['C1', 'One', 'HQ-001', '1000'], ['C1', 'One at branch', 'BR-002', '500'], ['C1', 'Repeat', 'HQ-001', '0']),
      ctx(ImportDomain.CUSTOMERS, headers),
    );
    expect(result.rows.map((r) => r.status)).toEqual(['VALID', 'VALID', 'DUPLICATE']);
    expect(result.rows[0].normalized).toMatchObject({ creditLimit: 1000, shopId: SHOP.id });
  });
});

describe('opening stock validation', () => {
  const headers = ['SKU', 'Store', 'Location', 'Available Qty', 'Unit Cost', 'Value', 'Date'];
  const products = new Map([['RICE', { id: 'p-1', isActive: true }], ['OIL', { id: 'p-2', isActive: true }]]);

  it('requires an existing product, a real warehouse and a positive quantity', () => {
    const result = validateRows(
      ImportDomain.OPENING_STOCK,
      rows(['RICE', 'HQ-001', 'MAIN', '10', '40', '400', '2026-03-31'], ['GHOST', 'HQ-001', '', '5', '1', '', ''], ['OIL', 'MOON', '', '5', '1', '', ''], ['OIL', 'HQ-001', 'BIN-9', '0', '1', '', ''], ['OIL', 'BR-002', '', 'many', '1', '', '']),
      ctx(ImportDomain.OPENING_STOCK, headers, { products }),
    );
    expect(result.rows[0]).toMatchObject({ status: 'VALID', normalized: { productId: 'p-1', shopId: SHOP.id, storageLocationId: 'loc-1', quantity: 10, unitCost: 40, value: 400, effectiveDate: '2026-03-31' } });
    expect(codes(result, 3)).toContain('MISSING_PRODUCT_REFERENCE');
    expect(codes(result, 4)).toContain('INVALID_WAREHOUSE');
    expect(codes(result, 5)).toEqual(expect.arrayContaining(['INVALID_WAREHOUSE', 'INVALID_QUANTITY']));
    expect(codes(result, 6)).toContain('INVALID_NUMBER');
  });

  it('checks valuation, future dates and stock that already moved', () => {
    const result = validateRows(
      ImportDomain.OPENING_STOCK,
      rows(['RICE', 'HQ-001', '', '10', '40', '399', '2026-03-31'], ['OIL', 'HQ-001', '', '1', '1', '', '2099-01-01'], ['OIL', 'BR-002', '', '1', '1', '', '']),
      ctx(ImportDomain.OPENING_STOCK, headers, { products, stockedProductShops: new Set(['p-2:shop-2']) }),
    );
    expect(codes(result, 2)).toContain('VALUATION_MISMATCH');
    expect(codes(result, 3)).toContain('FUTURE_DATE');
    expect(codes(result, 4)).toContain('OPENING_STOCK_EXISTS');
  });
});

describe('opening balance validation', () => {
  const headers = ['Account Type', 'Account', 'Store', 'Debit', 'Credit', 'Currency', 'Date'];
  const base = {
    customers: new Map([['shop-1:C1', { id: 'c-1', name: 'Cafe' }]]),
    supplierCodes: new Map([['S1', { id: 's-1', name: 'Acme', archived: false }]]),
  };

  it('resolves parties and builds balanced rows', () => {
    const result = validateRows(
      ImportDomain.OPENING_BALANCES,
      rows(['Customer', 'C1', '', '1000', '', 'INR', '2026-03-31'], ['supplier', 'S1', '', '', '800', '', ''], ['Cash', 'Cash in hand', '', '50', '', '', ''], ['Bank', 'HDFC', '', '', '20', '', '']),
      ctx(ImportDomain.OPENING_BALANCES, headers, base),
    );
    expect(result.rows.map((r) => r.status)).toEqual(['VALID', 'VALID', 'VALID', 'VALID']);
    expect(result.rows[0].normalized).toMatchObject({ accountType: 'CUSTOMER_RECEIVABLE', partyId: 'c-1', debit: 1000, credit: 0 });
    expect(codes(result, 5)).toContain('UNUSUAL_BALANCE_SIDE');
    expect(result.issues.find((i) => i.code === 'OPENING_BALANCE_EQUITY')).toMatchObject({ severity: 'INFO' });
  });

  it('rejects inconsistent debit/credit, currency mismatches and missing parties', () => {
    const result = validateRows(
      ImportDomain.OPENING_BALANCES,
      rows(['Customer', 'C1', '', '10', '10', '', ''], ['Customer', 'C1', '', '', '', '', ''], ['Supplier', 'NOPE', '', '', '5', '', ''], ['Customer', 'C1', '', '5', '', 'USD', ''], ['Cash', 'Till', '', '', '9', '', ''], ['Vendor', 'X', '', '1', '', '', '']),
      ctx(ImportDomain.OPENING_BALANCES, headers, base),
    );
    expect(codes(result, 2)).toContain('INVALID_DEBIT_CREDIT');
    expect(codes(result, 3)).toContain('INVALID_OPENING_BALANCE');
    expect(codes(result, 4)).toContain('MISSING_SUPPLIER_REFERENCE');
    expect(codes(result, 5)).toContain('CURRENCY_MISMATCH');
    expect(codes(result, 6)).toContain('INVALID_OPENING_BALANCE');
    expect(codes(result, 7)).toContain('INVALID_VALUE');
    expect(result.rows.every((r) => r.status !== 'VALID')).toBe(true);
  });

  it('enforces the accounting period and refuses a second balance for the same account', () => {
    const result = validateRows(
      ImportDomain.OPENING_BALANCES,
      rows(['Customer', 'C1', '', '10', '', '', '2026-06-01'], ['Supplier', 'S1', '', '', '5', '', '2026-01-01']),
      ctx(ImportDomain.OPENING_BALANCES, headers, { ...base, firstTransactionDate: '2026-04-01', openingBalanceKeys: new Set(['SUPPLIER_PAYABLE:s-1:shop-1']) }),
    );
    expect(codes(result, 2)).toContain('ACCOUNTING_PERIOD_CONFLICT');
    expect(codes(result, 3)).toContain('OPENING_BALANCE_EXISTS');
  });

  it('marks every row invalid when every row is invalid', () => {
    const result = validateRows(ImportDomain.OPENING_BALANCES, rows(['', '', '', '', '', '', ''].map(() => 'x')), ctx(ImportDomain.OPENING_BALANCES, headers, base));
    expect(summarize(result).validRows).toBe(0);
  });
});
