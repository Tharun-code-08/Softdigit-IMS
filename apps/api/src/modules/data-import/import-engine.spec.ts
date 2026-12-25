import { ImportDomain } from '@prisma/client';
import { deflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { mappingFromSuggestions, normalizeHeader, suggestMapping, validateMapping } from './column-mapping';
import { CsvParseError, detectDelimiter, parseCsv } from '../../common/spreadsheets/csv-parser';
import { assertSafeXlsx, detectHeaderRow, detectKind, FileRejectedError, parseSpreadsheet, sanitizeFileName } from '../../common/spreadsheets/file-inspection';
import { issueReport, neutralize, sampleFile } from './import-files';
import { applyOverride } from './import-quota.service';
import { canTransition } from './import-state';
import { IMPORT_LIMITS } from '../../common/plans/plan-config';
import {
  isFormulaLike,
  normalizeBoolean,
  normalizeDate,
  normalizeDecimal,
  normalizeEmail,
  normalizePhone,
  normalizeText,
} from './normalizers';

describe('CSV parser', () => {
  it('reads quoted fields with delimiters, quotes and line breaks', () => {
    const rows = parseCsv('SKU,Name\r\n"A,1","He said ""hi""\nthere"\r\nB2,Plain\n');
    expect(rows).toEqual([
      ['SKU', 'Name'],
      ['A,1', 'He said "hi"\nthere'],
      ['B2', 'Plain'],
    ]);
  });

  it('strips a byte order mark and skips blank lines', () => {
    expect(parseCsv('\uFEFFa,b\n\n1,2\n')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('detects semicolon, tab and pipe delimiters', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(parseCsv('x|y\n1|2')).toEqual([['x', 'y'], ['1', '2']]);
  });

  it('rejects an unterminated quote and a stray quote', () => {
    expect(() => parseCsv('a,"b\n1,2')).toThrow(CsvParseError);
    expect(() => parseCsv('a,b"c\n')).toThrow(CsvParseError);
  });

  it('keeps formulas as text, never evaluating them', () => {
    expect(parseCsv('=SUM(A1:A2),@cmd')).toEqual([['=SUM(A1:A2)', '@cmd']]);
  });

  it('stops at maxRows', () => {
    expect(parseCsv('a\n1\n2\n3', { maxRows: 2 })).toHaveLength(2);
  });
});

describe('file inspection', () => {
  const csv = Buffer.from('SKU,Name\n1,Rice\n');

  it('sanitises file names', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('C:\\evil\\stock list<script>.csv')).toBe('stock list_script_.csv');
    expect(sanitizeFileName('\u0000\u0001.csv')).toBe('csv');
    expect(sanitizeFileName('a'.repeat(300) + '.csv').length).toBeLessThanOrEqual(120);
  });

  it('accepts a CSV whose extension, MIME type and content agree', () => {
    expect(detectKind('items.csv', 'text/csv', csv)).toBe('csv');
  });

  it('refuses unsupported, macro and mismatched files', () => {
    expect(() => detectKind('items.exe', 'application/octet-stream', csv)).toThrow(FileRejectedError);
    expect(() => detectKind('items.xlsm', 'application/vnd.ms-excel.sheet.macroEnabled.12', csv)).toThrow(/Macro/);
    expect(() => detectKind('items.csv', 'image/png', csv)).toThrow(/sent as image\/png/);
  });

  it('refuses files whose signature does not match the extension', () => {
    expect(() => detectKind('items.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv)).toThrow(/not an Excel/);
    expect(() => detectKind('items.xls', 'application/vnd.ms-excel', csv)).toThrow(/not an Excel/);
    expect(() => detectKind('items.csv', 'text/csv', Buffer.from('%PDF-1.7 ...'))).toThrow(/not a CSV/);
    expect(() => detectKind('items.csv', 'text/csv', Buffer.from([0x61, 0x00, 0x62]))).toThrow(/binary/);
    expect(() => detectKind('items.csv', 'text/csv', Buffer.alloc(0))).toThrow(/empty/);
  });

  it('refuses a CSV that is not UTF-8', () => {
    const latin1 = Buffer.from(Array.from({ length: 200 }, (_, i) => (i % 2 ? 0xe9 : 0x61)));
    expect(() => detectKind('items.csv', 'text/csv', latin1)).toThrow(/UTF-8/);
  });

  function workbook(rows: unknown[][], sheet = 'Items'): Buffer {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), sheet);
    return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }

  it('parses an XLSX workbook to text cells', () => {
    const buffer = workbook([['SKU', 'Price'], ['A1', 12.5], ['A2', 7]]);
    expect(detectKind('items.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer)).toBe('xlsx');
    const [sheet] = parseSpreadsheet('xlsx', buffer, 100);
    expect(sheet.name).toBe('Items');
    expect(sheet.rows).toEqual([['SKU', 'Price'], ['A1', '12.5'], ['A2', '7']]);
  });

  it('parses an XLS (BIFF) workbook', () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Code', 'Name'], ['S1', 'Acme']]), 'Suppliers');
    const buffer = XLSX.write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer;
    expect(detectKind('suppliers.xls', 'application/vnd.ms-excel', buffer)).toBe('xls');
    expect(parseSpreadsheet('xls', buffer, 100)[0].rows[1]).toEqual(['S1', 'Acme']);
  });

  it('returns cached values, not formulas', () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Qty', 'Total'], [2, 0]]);
    sheet.B2 = { t: 'n', v: 4, f: 'A2*2' };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'S');
    const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    expect(parseSpreadsheet('xlsx', buffer, 10)[0].rows[1]).toEqual(['2', '4']);
  });

  it('refuses a zip that is not a workbook, and a damaged workbook', () => {
    const notWorkbook = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40)]);
    expect(() => assertSafeXlsx(notWorkbook)).toThrow(FileRejectedError);
  });

  /** A deflated zip whose directory may state a different uncompressed size than the data really has. */
  function craftedZip(entries: { name: string; data: Buffer; declaredSize?: number }[]): Buffer {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const { name, data, declaredSize } of entries) {
      const nameBuf = Buffer.from(name);
      const packed = deflateRawSync(data);
      const size = declaredSize ?? data.length;
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
      local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(nameBuf.length, 26);
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
      central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
      locals.push(local, nameBuf, packed);
      centrals.push(central, nameBuf);
      offset += 30 + nameBuf.length + packed.length;
    }
    const dir = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(dir.length, 12); eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, dir, eocd]);
  }
  const types = { name: '[Content_Types].xml', data: Buffer.from('<Types/>') };

  it('accepts a zip whose directory tells the truth', () => {
    expect(() => assertSafeXlsx(craftedZip([types, { name: 'xl/workbook.xml', data: Buffer.from('<workbook/>') }]))).not.toThrow();
  });

  it('refuses a zip bomb whose directory understates what it inflates to', () => {
    // 64 MB of zeros deflate to about 64 KB; the directory claims 10 bytes.
    const bomb = craftedZip([types, { name: 'xl/media/x.bin', data: Buffer.alloc(64 * 1024 * 1024), declaredSize: 10 }]);
    expect(() => assertSafeXlsx(bomb)).toThrow(/expands to far more data/);
  });

  it('refuses an entry whose real size differs from its directory, even within the budget', () => {
    const lying = craftedZip([types, { name: 'xl/workbook.xml', data: Buffer.from('<workbook>' + 'x'.repeat(500) + '</workbook>'), declaredSize: 20 }]);
    expect(() => assertSafeXlsx(lying)).toThrow(/does not match its own zip directory/);
  });

  it('detects the header row after title rows', () => {
    expect(detectHeaderRow([['Stock list 2026'], [''], ['SKU', 'Name', 'Qty'], ['A1', 'Rice', '4']])).toBe(3);
    expect(detectHeaderRow([['SKU', 'Name'], ['1', 'x']])).toBe(1);
  });
});

describe('column mapping', () => {
  it('normalises headers', () => {
    expect(normalizeHeader('  Item_Name (EN) ')).toBe('item name en');
    expect(normalizeHeader('GST%')).toBe('gst %');
  });

  it('suggests mappings from the example headers', () => {
    const headers = ['Item Name', 'SKU Code', 'Selling Price', 'Purchase Price', 'Category Name', 'Supplier Name', 'Unused'];
    const mapping = mappingFromSuggestions(suggestMapping(ImportDomain.PRODUCTS, headers));
    expect(mapping).toMatchObject({ name: 0, sku: 1, sellingPrice: 2, purchasePrice: 3, category: 4, supplier: 5 });
    expect(Object.values(mapping)).not.toContain(6);
  });

  it('maps "Available Qty" to the opening quantity', () => {
    const mapping = mappingFromSuggestions(suggestMapping(ImportDomain.OPENING_STOCK, ['SKU', 'Available Qty', 'Unit Cost']));
    expect(mapping).toMatchObject({ sku: 0, quantity: 1, unitCost: 2 });
  });

  it('never maps one column to two fields', () => {
    const suggestions = suggestMapping(ImportDomain.PRODUCTS, ['Code', 'Price']);
    const columns = suggestions.map((s) => s.column).filter((c) => c !== null);
    expect(new Set(columns).size).toBe(columns.length);
  });

  it('prefers a saved profile by header text', () => {
    const suggestions = suggestMapping(ImportDomain.SUPPLIERS, ['Vendor #', 'Firm'], { code: 'Vendor #', name: 'Firm' });
    expect(mappingFromSuggestions(suggestions)).toMatchObject({ code: 0, name: 1 });
  });

  it('reports unmapped required fields, repeated columns and incompatible types', () => {
    const headers = ['SKU', 'Name', 'Notes'];
    const sample = [['A', 'Rice', 'fresh'], ['B', 'Dal', 'dry'], ['C', 'Oil', 'tin']];
    const problems = validateMapping(ImportDomain.PRODUCTS, { sku: 0, name: 0, sellingPrice: 2, purchasePrice: null, category: null }, headers, sample);
    const codes = problems.map((p) => p.code);
    expect(codes).toContain('COLUMN_MAPPED_TWICE');
    expect(codes).toContain('REQUIRED_FIELD_UNMAPPED');
    expect(codes).toContain('INCOMPATIBLE_MAPPING');
    expect(validateMapping(ImportDomain.PRODUCTS, { bogus: 0 }, headers, sample).map((p) => p.code)).toContain('UNKNOWN_FIELD');
    expect(validateMapping(ImportDomain.PRODUCTS, { sku: 9 }, headers, sample).map((p) => p.code)).toContain('UNKNOWN_COLUMN');
  });
});

describe('normalisation', () => {
  it('parses numbers as people write them', () => {
    expect(normalizeDecimal('1,234.50')).toEqual({ ok: true, value: 1234.5 });
    expect(normalizeDecimal('₹ 99')).toEqual({ ok: true, value: 99 });
    expect(normalizeDecimal('1.234,56')).toEqual({ ok: true, value: 1234.56 });
    expect(normalizeDecimal('(12.50)', { allowNegative: true })).toEqual({ ok: true, value: -12.5 });
    expect(normalizeDecimal('-3')).toMatchObject({ ok: false, code: 'NEGATIVE_VALUE' });
    expect(normalizeDecimal('abc')).toMatchObject({ ok: false, code: 'INVALID_NUMBER' });
    expect(normalizeDecimal('#DIV/0!')).toMatchObject({ ok: false, code: 'INVALID_NUMBER' });
    expect(normalizeDecimal('1.234', { scale: 2 })).toMatchObject({ ok: false, code: 'TOO_MANY_DECIMALS' });
    expect(normalizeDecimal('1.234', { scale: 3 })).toEqual({ ok: true, value: 1.234 });
  });

  it('parses ISO, day-first and Excel serial dates and rejects impossible ones', () => {
    expect(normalizeDate('2026-03-31')).toEqual({ ok: true, value: '2026-03-31' });
    expect(normalizeDate('31/03/2026')).toEqual({ ok: true, value: '2026-03-31' });
    expect(normalizeDate('46112')).toEqual({ ok: true, value: '2026-03-31' });
    expect(normalizeDate('2026-02-30')).toMatchObject({ ok: false, code: 'INVALID_DATE' });
    expect(normalizeDate('tomorrow')).toMatchObject({ ok: false, code: 'INVALID_DATE' });
  });

  it('validates emails and phones', () => {
    expect(normalizeEmail(' Orders@Example.COM ')).toEqual({ ok: true, value: 'orders@example.com' });
    expect(normalizeEmail('not-an-email')).toMatchObject({ ok: false, code: 'INVALID_EMAIL' });
    expect(normalizeEmail('a..b@example.com')).toMatchObject({ ok: false });
    expect(normalizePhone('+91 98000-00001')).toEqual({ ok: true, value: '+919800000001' });
    expect(normalizePhone('12345')).toMatchObject({ ok: false, code: 'INVALID_PHONE' });
    expect(normalizePhone('call me')).toMatchObject({ ok: false, code: 'INVALID_PHONE' });
  });

  it('reads booleans', () => {
    expect(normalizeBoolean('Yes')).toEqual({ ok: true, value: true });
    expect(normalizeBoolean('inactive')).toEqual({ ok: true, value: false });
    expect(normalizeBoolean('maybe')).toMatchObject({ ok: false });
  });

  it('rejects text that a spreadsheet would run as a formula', () => {
    for (const value of ['=HYPERLINK("x")', '+cmd', '@SUM(1)', '-cmd|calc']) {
      expect(isFormulaLike(value)).toBe(true);
      expect(normalizeText(value)).toMatchObject({ ok: false, code: 'FORMULA_INJECTION' });
    }
    expect(isFormulaLike('-5')).toBe(false);
    expect(normalizeText('Rice - 5kg')).toEqual({ ok: true, value: 'Rice - 5kg' });
  });
});

describe('import files', () => {
  it('neutralises formulas in the error report', () => {
    expect(neutralize('=1+1')).toBe("'=1+1");
    const csv = issueReport([{ rowNumber: 2, column: 'Name', originalValue: '=cmd()', code: 'FORMULA_INJECTION', severity: 'ERROR', message: 'Bad, "quoted"', suggestion: null }], 'csv').toString('utf8');
    expect(csv).toContain("'=cmd()");
    expect(csv).toContain('"Bad, ""quoted"""');
    expect(csv.split('\r\n')[0]).toContain('Row,Column,Original value,Severity,Error code,Explanation,Suggested correction');
  });

  it('builds sample files whose headers map back to every required field', () => {
    for (const domain of Object.values(ImportDomain)) {
      const [headers] = parseCsv(sampleFile(domain, 'csv').toString('utf8'));
      const mapping = mappingFromSuggestions(suggestMapping(domain, headers));
      expect(validateMapping(domain, mapping, headers, []).filter((p) => p.code === 'REQUIRED_FIELD_UNMAPPED')).toEqual([]);
    }
    const xlsx = sampleFile(ImportDomain.PRODUCTS, 'xlsx');
    expect(parseSpreadsheet('xlsx', xlsx, 10)[0].rows[0][0]).toBe('SKU');
  });
});

describe('quota overrides and state machine', () => {
  it('merges a valid per-company override and ignores malformed values', () => {
    const merged = applyOverride(IMPORT_LIMITS.TRIAL, { maxRowsPerImport: 5000, maxFileBytes: -1, domains: ['PRODUCTS'], templates: 'yes' });
    expect(merged.maxRowsPerImport).toBe(5000);
    expect(merged.maxFileBytes).toBe(IMPORT_LIMITS.TRIAL.maxFileBytes);
    expect(merged.domains).toEqual(['PRODUCTS']);
    expect(merged.templates).toBe(true);
    expect(applyOverride(IMPORT_LIMITS.PRO, null)).toBe(IMPORT_LIMITS.PRO);
  });

  it('only allows the lifecycle transitions', () => {
    expect(canTransition('READY_TO_IMPORT', 'IMPORTING')).toBe(true);
    expect(canTransition('UPLOADED', 'IMPORTING')).toBe(false);
    expect(canTransition('IMPORTING', 'CANCELLED')).toBe(false);
    expect(canTransition('ROLLED_BACK', 'ROLLBACK_PENDING')).toBe(false);
    expect(canTransition('COMPLETED', 'ROLLBACK_PENDING')).toBe(true);
    expect(canTransition('CANCELLED', 'VALIDATING')).toBe(false);
  });
});
