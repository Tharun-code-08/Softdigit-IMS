import { ImportDomain } from '@prisma/client';
import { domainHint, guessImportDomain } from './import-domain-guess';

const ALL = Object.values(ImportDomain);
const sheet = (rows: string[][], name = 'Sheet1') => ({ name, rows });

describe('guessImportDomain', () => {
  it('recognises a product list', () => {
    const guess = guessImportDomain(
      [sheet([['SKU', 'Item name', 'Category', 'Cost price', 'Selling price', 'GST %'], ['A1', 'Pen', 'Stationery', '5', '10', '18']])],
      ALL,
    );
    expect(guess).toMatchObject({ kind: 'match', fit: { domain: ImportDomain.PRODUCTS, complete: true, headerRow: 1 } });
  });

  it('recognises opening stock and supplier lists by their own column names', () => {
    expect(guessImportDomain([sheet([['SKU', 'Qty', 'Unit cost'], ['A1', '4', '5']])], ALL)).toMatchObject({ kind: 'match', fit: { domain: ImportDomain.OPENING_STOCK } });
    expect(guessImportDomain([sheet([['Supplier code', 'Supplier name', 'Phone'], ['S1', 'Acme', '9800000001']])], ALL)).toMatchObject({
      kind: 'match',
      fit: { domain: ImportDomain.SUPPLIERS },
    });
  });

  it('calls a list that fits suppliers and customers alike ambiguous, and the user’s word settles it', () => {
    const rows = [sheet([['Code', 'Name', 'Phone', 'Email'], ['P1', 'Ravi', '9800000001', 'r@x.in']])];
    const guess = guessImportDomain(rows, ALL);
    expect(guess.kind).toBe('ambiguous');
    expect(guess.kind === 'ambiguous' && guess.domains).toEqual(expect.arrayContaining([ImportDomain.SUPPLIERS, ImportDomain.CUSTOMERS]));
    expect(guessImportDomain(rows, ALL, ImportDomain.CUSTOMERS)).toMatchObject({ kind: 'match', fit: { domain: ImportDomain.CUSTOMERS } });
  });

  it('names the missing columns of the closest fit when nothing fits', () => {
    const guess = guessImportDomain([sheet([['SKU', 'Name', 'Price'], ['A1', 'Pen', '10']])], ALL, ImportDomain.PRODUCTS);
    expect(guess).toEqual({ kind: 'none', closest: expect.objectContaining({ domain: ImportDomain.PRODUCTS, missing: ['Category', 'Cost price'] }) });
  });

  it('only considers allowed import types, and skips a title row above the headers', () => {
    const rows = [sheet([['Price list 2026', '', ''], ['SKU', 'Qty', 'Unit cost'], ['A1', '4', '5']])];
    expect(guessImportDomain(rows, [ImportDomain.PRODUCTS])).toMatchObject({ kind: 'none' });
    expect(guessImportDomain(rows, ALL)).toMatchObject({ kind: 'match', fit: { domain: ImportDomain.OPENING_STOCK, headerRow: 2 } });
  });

  it('picks the sheet that fits in a workbook', () => {
    const guess = guessImportDomain([sheet([['Notes'], ['hello']], 'Readme'), sheet([['Supplier code', 'Supplier name'], ['S1', 'Acme']], 'Vendors')], ALL);
    expect(guess).toMatchObject({ kind: 'match', fit: { domain: ImportDomain.SUPPLIERS, sheetName: 'Vendors' } });
  });
});

describe('domainHint', () => {
  it.each([
    ['these are my suppliers', ImportDomain.SUPPLIERS],
    ['add these customers', ImportDomain.CUSTOMERS],
    ['opening stock of products', ImportDomain.OPENING_STOCK],
    ['my price list', ImportDomain.PRODUCTS],
    ['receivables as of April', ImportDomain.OPENING_BALANCES],
    ['here you go', null],
    ['', null],
  ])('%s', (text, expected) => expect(domainHint(text)).toBe(expected));
});
