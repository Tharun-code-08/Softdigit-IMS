import type { SheetCell } from './google-sheets-api';

/**
 * Reading a products tab (#195). Row 1 names the columns, in any order and case; each row after it is a
 * product, found by its SKU. Only SKU is needed in every row: a new product also needs the columns a
 * product cannot be made without, and an existing one takes only the cells that are filled in.
 */

/** The product fields a sheet may set, by what the import calls them. */
export type ProductField = 'description' | 'category' | 'uom' | 'hsnCode' | 'gstRate' | 'purchasePrice' | 'sellingPrice' | 'brand' | 'isActive';
export type ProductValues = Partial<{
  description: string;
  category: string;
  uom: string;
  hsnCode: string;
  gstRate: number;
  purchasePrice: number;
  sellingPrice: number;
  brand: string;
  isActive: boolean;
}>;

/** The headings each column may go by, lower case. The first is the one the docs and the web show. */
export const PRODUCT_COLUMNS: Readonly<Record<'productCode' | ProductField, readonly string[]>> = {
  productCode: ['sku', 'product code', 'code', 'item code'],
  description: ['name', 'product name', 'product', 'description', 'item name'],
  category: ['category'],
  uom: ['uom', 'unit', 'unit of measure'],
  hsnCode: ['hsn', 'hsn code', 'hsn/sac', 'hsn/sac code'],
  gstRate: ['gst rate', 'gst', 'gst %', 'gst rate %', 'tax rate'],
  purchasePrice: ['purchase price', 'cost', 'cost price'],
  sellingPrice: ['selling price', 'price', 'sale price', 'sales price'],
  brand: ['brand'],
  isActive: ['active'],
};
/** The column the import writes each row's outcome to, added after the last heading when missing. */
export const IMPORT_STATUS_COLUMN = 'Import status';
/** What a product cannot be made without, besides its SKU. */
export const NEEDED_TO_CREATE: readonly ProductField[] = ['description', 'category', 'uom', 'purchasePrice', 'sellingPrice'];

const SKU = /^[A-Z0-9_-]{1,40}$/;

export type ProductLayout = {
  /** 0-based column of each field the sheet has. */
  readonly columns: Readonly<Partial<Record<'productCode' | ProductField, number>>>;
  /** 0-based column of the import status; `added` when the heading is not there yet. */
  readonly status: { readonly index: number; readonly added: boolean };
};

const heading = (cell: SheetCell | undefined) => (cell === null || cell === undefined ? '' : String(cell)).trim().toLowerCase().replace(/\s+/g, ' ');

/** Where each column is, from row 1; or why the tab cannot be read (no SKU column, a column given twice). */
export function productLayout(header: readonly SheetCell[]): ProductLayout | { problem: string } {
  const columns: Partial<Record<'productCode' | ProductField, number>> = {};
  let status = -1;
  for (let index = 0; index < header.length; index += 1) {
    const name = heading(header[index]);
    if (!name) continue;
    if (name === IMPORT_STATUS_COLUMN.toLowerCase()) {
      status = index;
      continue;
    }
    const field = (Object.keys(PRODUCT_COLUMNS) as ('productCode' | ProductField)[]).find((f) => PRODUCT_COLUMNS[f].includes(name));
    if (!field) continue;
    if (columns[field] !== undefined) return { problem: `row 1 names the ${PRODUCT_COLUMNS[field][0].toUpperCase()} column twice ("${String(header[columns[field]!]).trim()}" and "${String(header[index]).trim()}")` };
    columns[field] = index;
  }
  if (columns.productCode === undefined) return { problem: 'row 1 has no SKU column: name one "SKU"' };
  const width = Math.max(header.length, ...Object.values(columns).map((c) => c + 1));
  return { columns, status: status >= 0 ? { index: status, added: false } : { index: width, added: true } };
}

/** A row read from the tab: its SKU and the values it fills in, or why it cannot be imported. */
export type ProductRow = { readonly row: number; readonly sku: string; readonly values: ProductValues; readonly error?: string } | { readonly row: number; readonly blank: true };

const text = (cell: SheetCell | undefined) => (cell === null || cell === undefined ? '' : String(cell).trim());

/** A number as a sheet may show it: 1,299.50, ₹1299, 18%. */
function numberOf(cell: SheetCell | undefined): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  const cleaned = text(cell).replace(/[₹,%\s]/g, '').replace(/^rs\.?/i, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

function booleanOf(cell: SheetCell | undefined): boolean | null {
  if (typeof cell === 'boolean') return cell;
  const value = text(cell).toLowerCase();
  if (['yes', 'y', 'true', '1', 'active'].includes(value)) return true;
  if (['no', 'n', 'false', '0', 'inactive'].includes(value)) return false;
  return null;
}

/** Each row after the heading, by its sheet row number. A row with nothing in it is blank and skipped. */
export function productRows(values: readonly (readonly SheetCell[])[], layout: ProductLayout): ProductRow[] {
  const out: ProductRow[] = [];
  const firstRow = new Map<string, number>();
  for (let index = 1; index < values.length; index += 1) {
    const cells = values[index] ?? [];
    const row = index + 1;
    const filled = cells.some((cell, column) => column !== layout.status.index && text(cell) !== '');
    if (!filled) {
      out.push({ row, blank: true });
      continue;
    }
    const sku = text(cells[layout.columns.productCode!]).toUpperCase();
    const fail = (error: string): ProductRow => ({ row, sku, values: {}, error });
    if (!sku) {
      out.push(fail('no SKU'));
      continue;
    }
    if (!SKU.test(sku)) {
      out.push(fail('the SKU may use only letters, digits, "-" and "_", at most 40'));
      continue;
    }
    const earlier = firstRow.get(sku);
    if (earlier) {
      out.push(fail(`SKU ${sku} is in row ${earlier} too`));
      continue;
    }
    firstRow.set(sku, row);

    const parsed: ProductValues = {};
    const problems: string[] = [];
    const cell = (field: ProductField) => (layout.columns[field] === undefined ? undefined : cells[layout.columns[field]!]);
    for (const field of ['description', 'category', 'uom', 'brand'] as const) {
      const value = text(cell(field)).replace(/\s+/g, ' ');
      if (value) parsed[field] = value;
    }
    const hsn = text(cell('hsnCode'));
    if (hsn) parsed.hsnCode = hsn;
    for (const field of ['gstRate', 'purchasePrice', 'sellingPrice'] as const) {
      if (text(cell(field)) === '') continue;
      const value = numberOf(cell(field));
      if (value === null || value < 0) problems.push(`${PRODUCT_COLUMNS[field][0]} is not a number of 0 or more`);
      else parsed[field] = value;
    }
    if (text(cell('isActive')) !== '') {
      const active = booleanOf(cell('isActive'));
      if (active === null) problems.push('active is not yes or no');
      else parsed.isActive = active;
    }
    out.push(problems.length ? { row, sku, values: parsed, error: problems.join('; ') } : { row, sku, values: parsed });
  }
  return out;
}

/** The fields a new product still needs, by their column headings. */
export const missingToCreate = (values: ProductValues) => NEEDED_TO_CREATE.filter((f) => values[f] === undefined).map((f) => PRODUCT_COLUMNS[f][0]);
