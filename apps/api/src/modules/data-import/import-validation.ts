import type { ImportDomain, ImportIssueSeverity } from '@prisma/client';
import { isValidGstin } from '../../common/utils/gstin';
import type { ColumnMapping } from './column-mapping';
import { IMPORT_DOMAINS, type ImportField } from './import-domains';
import {
  type Normalized,
  normalizeBoolean,
  normalizeCode,
  normalizeCurrency,
  normalizeDate,
  normalizeDecimal,
  normalizeEmail,
  normalizeEnum,
  normalizePhone,
  normalizeText,
} from './normalizers';

/**
 * Validation for every import domain. Pure: the caller loads everything the
 * rules need (shops, existing codes, products, accounting currency...) into a
 * ValidationContext, and gets back the normalised records and every issue.
 * Nothing here touches the database, so no row can change business data.
 */
export type StagedRow = { rowNumber: number; cells: string[] };

export type IssueDraft = {
  rowNumber: number | null;
  column: string | null;
  originalValue: string | null;
  code: string;
  severity: ImportIssueSeverity;
  message: string;
  suggestion?: string | null;
};

export type RowOutcome = {
  rowNumber: number;
  status: 'VALID' | 'INVALID' | 'DUPLICATE';
  normalized: Record<string, unknown> | null;
  naturalKey: string | null;
};

export type ShopRef = { id: string; shopNumber: string; shopName: string; isActive: boolean; costingMethod?: string };

export type ValidationContext = {
  mapping: ColumnMapping;
  headers: string[];
  today: string;
  accountingCurrency: string;
  taxRegime: 'GST' | 'VAT' | 'NONE';
  /** Allowed tax rates in percent, or null when any 0-100 rate is allowed. */
  allowedTaxRates: number[] | null;
  /** Upper-cased units of measure that are accepted. */
  allowedUnits: Set<string>;
  /** Categories the tenant already uses or its template suggests (lower case). */
  knownCategories: Set<string>;
  defaultShopId: string | null;
  defaultDate: string | null;
  shops: ShopRef[];
  /** shopId -> upper-cased storage location code -> location id. */
  storageLocations: Map<string, Map<string, string>>;
  /** Upper-cased product code -> product. */
  products: Map<string, { id: string; isActive: boolean }>;
  /** Barcodes already used in the company (as stored). */
  barcodes: Set<string>;
  /** Upper-cased supplier code -> supplier (archived ones too: codes stay taken). */
  supplierCodes: Map<string, { id: string; name: string; archived: boolean }>;
  /** Lower-cased supplier name -> ids. */
  supplierNames: Map<string, string[]>;
  /** `${shopId}:${upper code}` -> customer. */
  customers: Map<string, { id: string; name: string }>;
  /** `${productId}:${shopId}` pairs that already have stock movements. */
  stockedProductShops: Set<string>;
  /** Keys of opening balances already posted and not reversed. */
  openingBalanceKeys: Set<string>;
  /** Earliest dated sales/purchase document, when there is one (yyyy-mm-dd). */
  firstTransactionDate: string | null;
  skuLimit: { max: number | null; current: number };
};

export type ValidationResult = { rows: RowOutcome[]; issues: IssueDraft[] };

const MAX_MONEY = 999_999_999_999.99;
const MAX_QTY = 999_999_999.999;

class RowReader {
  readonly issues: IssueDraft[] = [];
  constructor(
    private readonly domain: ImportDomain,
    private readonly ctx: ValidationContext,
    readonly row: StagedRow,
  ) {}

  private field(key: string): ImportField {
    const f = IMPORT_DOMAINS[this.domain].fields.find((x) => x.key === key);
    if (!f) throw new Error(`Unknown field ${key}`);
    return f;
  }

  column(key: string): string | null {
    const index = this.ctx.mapping[key];
    return index === null || index === undefined ? null : this.ctx.headers[index] ?? `Column ${index + 1}`;
  }

  raw(key: string): string {
    const index = this.ctx.mapping[key];
    if (index === null || index === undefined) return '';
    return this.row.cells[index] ?? '';
  }

  isBlank(key: string): boolean {
    return this.raw(key).trim() === '';
  }

  add(key: string | null, code: string, severity: ImportIssueSeverity, message: string, suggestion?: string | null) {
    this.issues.push({
      rowNumber: this.row.rowNumber,
      column: key ? this.column(key) ?? this.field(key).label : null,
      originalValue: key ? this.raw(key).slice(0, 500) || null : null,
      code,
      severity,
      message,
      suggestion: suggestion ?? null,
    });
  }

  get hasErrors(): boolean {
    return this.issues.some((i) => i.severity === 'ERROR' || i.severity === 'CRITICAL');
  }

  /** Reads a field by its type. Missing required values and bad values become errors; returns undefined then. */
  read<T = unknown>(key: string): T | undefined {
    const field = this.field(key);
    if (this.isBlank(key)) {
      if (field.required) {
        const code = key === 'category' ? 'MISSING_CATEGORY' : 'MISSING_REQUIRED_FIELD';
        this.add(key, code, 'ERROR', `${field.label} is required`, `Fill in ${field.label} for this row`);
      }
      return undefined;
    }
    const raw = this.raw(key);
    let result: Normalized<unknown>;
    switch (field.type) {
      case 'text':
        result = normalizeText(raw, field.maxLength);
        break;
      case 'code':
        result = normalizeCode(raw, field.maxLength);
        break;
      case 'decimal':
        result = normalizeDecimal(raw, { scale: 2, max: MAX_MONEY });
        break;
      case 'quantity':
        result = normalizeDecimal(raw, { scale: 3, max: MAX_QTY });
        break;
      case 'date':
        result = normalizeDate(raw);
        break;
      case 'email':
        result = normalizeEmail(raw);
        break;
      case 'phone':
        result = normalizePhone(raw);
        break;
      case 'boolean':
        result = normalizeBoolean(raw);
        break;
      case 'enum':
        result = normalizeEnum(raw, field.values ?? []);
        break;
      case 'currency':
        result = normalizeCurrency(raw);
        break;
    }
    if (!result.ok) {
      const code = field.key === 'quantity' && result.code === 'NEGATIVE_VALUE' ? 'INVALID_QUANTITY' : field.type === 'decimal' && result.code === 'NEGATIVE_VALUE' && /price|cost/i.test(field.key) ? 'NEGATIVE_PRICE' : result.code;
      this.add(key, code, 'ERROR', `${field.label}: ${result.message}`, result.suggestion);
      return undefined;
    }
    return result.value as T;
  }
}

function resolveShop(reader: RowReader, ctx: ValidationContext, key = 'store', missingCode = 'MISSING_STORE', unknownCode = 'UNKNOWN_STORE'): ShopRef | undefined {
  const given = reader.isBlank(key) ? undefined : reader.read<string>(key);
  if (given === undefined && !reader.isBlank(key)) return undefined;
  if (given === undefined) {
    const fallback = ctx.shops.find((s) => s.id === ctx.defaultShopId);
    if (!fallback) {
      reader.add(null, missingCode, 'ERROR', 'No store given for this row and the import has no default store', 'Choose a default store for the import, or add a Store column');
      return undefined;
    }
    return fallback;
  }
  const wanted = given.toLowerCase();
  const shop = ctx.shops.find((s) => s.shopNumber.toLowerCase() === wanted) ?? ctx.shops.find((s) => s.shopName.toLowerCase() === wanted);
  if (!shop) {
    reader.add(key, unknownCode, 'ERROR', `No store or warehouse "${given}" exists in this organisation`, `Use one of: ${ctx.shops.slice(0, 5).map((s) => s.shopNumber).join(', ')}`);
    return undefined;
  }
  if (!shop.isActive) reader.add(key, 'INACTIVE_STORE', 'WARNING', `Store "${given}" is inactive`);
  return shop;
}

function checkTaxId(reader: RowReader, ctx: ValidationContext, taxId: string | undefined) {
  if (!taxId) return undefined;
  const upper = taxId.toUpperCase().replace(/\s/g, '');
  if (ctx.taxRegime === 'GST' && /^\d{2}[A-Z]/.test(upper) && upper.length === 15) {
    if (!isValidGstin(upper)) {
      reader.add('taxId', 'INVALID_TAX_ID', 'ERROR', `"${taxId}" is not a valid GSTIN (the check character does not match)`, 'Copy the GSTIN exactly from the registration certificate');
      return undefined;
    }
  } else if (ctx.taxRegime === 'GST') {
    reader.add('taxId', 'INVALID_TAX_ID', 'ERROR', `"${taxId}" is not a 15-character GSTIN`, 'Use the 15-character GSTIN, or leave it blank for unregistered parties');
    return undefined;
  }
  return upper;
}

/** Marks later rows that repeat an earlier key as duplicates of it. */
function markInFileDuplicates(outcomes: RowOutcome[], issues: IssueDraft[], label: string, column: string | null) {
  const first = new Map<string, number>();
  for (const outcome of outcomes) {
    if (!outcome.naturalKey || outcome.status === 'INVALID') continue;
    const seen = first.get(outcome.naturalKey);
    if (seen === undefined) {
      first.set(outcome.naturalKey, outcome.rowNumber);
      continue;
    }
    outcome.status = 'DUPLICATE';
    issues.push({
      rowNumber: outcome.rowNumber,
      column,
      originalValue: outcome.naturalKey,
      code: 'DUPLICATE_IN_FILE',
      severity: 'ERROR',
      message: `${label} repeats row ${seen}`,
      suggestion: 'Keep one row per record; merge or remove the repeat',
    });
  }
}

function finish(reader: RowReader, normalized: Record<string, unknown> | null, naturalKey: string | null, duplicate = false): RowOutcome {
  return {
    rowNumber: reader.row.rowNumber,
    status: duplicate ? 'DUPLICATE' : reader.hasErrors ? 'INVALID' : 'VALID',
    normalized: reader.hasErrors && !duplicate ? null : normalized,
    naturalKey,
  };
}

function validateProduct(reader: RowReader, ctx: ValidationContext): RowOutcome {
  const sku = reader.read<string>('sku');
  const name = reader.read<string>('name');
  const description = reader.read<string>('description');
  const category = reader.read<string>('category');
  const brand = reader.read<string>('brand');
  let unit = reader.read<string>('unit');
  const barcode = reader.read<string>('barcode');
  const purchasePrice = reader.read<number>('purchasePrice');
  const sellingPrice = reader.read<number>('sellingPrice');
  const taxRate = reader.read<number>('taxRate');
  const hsnCode = reader.read<string>('hsnCode');
  const taxable = reader.read<boolean>('taxable');
  const reorderLevel = reader.read<number>('reorderLevel');
  const supplierRef = reader.read<string>('supplier');
  const status = reader.read<string>('status');
  const shop = resolveShop(reader, ctx, 'store', 'MISSING_WAREHOUSE', 'INVALID_WAREHOUSE');

  if (unit === undefined && reader.isBlank('unit')) {
    unit = 'PCS';
    if (ctx.mapping.unit !== null && ctx.mapping.unit !== undefined) reader.add('unit', 'DEFAULT_UNIT', 'INFO', 'No unit given; PCS will be used');
  }
  if (unit !== undefined) {
    unit = unit.toUpperCase();
    if (!ctx.allowedUnits.has(unit)) {
      reader.add('unit', 'INVALID_UNIT', 'ERROR', `"${unit}" is not a unit of measure used by this organisation`, `Use one of: ${[...ctx.allowedUnits].slice(0, 12).join(', ')}`);
    }
  }
  if (taxRate !== undefined) {
    if (taxRate > 100) reader.add('taxRate', 'INVALID_TAX_RATE', 'ERROR', 'A tax rate cannot exceed 100%');
    else if (ctx.allowedTaxRates && !ctx.allowedTaxRates.includes(taxRate)) {
      reader.add('taxRate', 'INVALID_TAX_RATE', 'ERROR', `${taxRate}% is not a valid ${ctx.taxRegime} rate`, `Use one of: ${ctx.allowedTaxRates.join(', ')}`);
    }
  }
  if (taxable === false && (taxRate ?? 0) > 0) {
    reader.add('taxRate', 'INVALID_TAX_CONFIGURATION', 'ERROR', 'The product is marked not taxable but has a tax rate', 'Set the rate to 0 or mark the product taxable');
  }
  if (hsnCode !== undefined && !/^\d{4}(\d{2}){0,2}$/.test(hsnCode)) {
    reader.add('hsnCode', 'INVALID_HSN', 'ERROR', `"${hsnCode}" is not an HSN/SAC code`, 'Use 4, 6 or 8 digits');
  }
  if (ctx.taxRegime === 'GST' && taxable !== false && (taxRate ?? 0) > 0 && hsnCode === undefined) {
    reader.add('hsnCode', 'MISSING_HSN', 'WARNING', 'Taxable products need an HSN code on GST invoices');
  }
  if (purchasePrice !== undefined && sellingPrice !== undefined && sellingPrice < purchasePrice) {
    reader.add('sellingPrice', 'SELLING_BELOW_COST', 'WARNING', 'The selling price is below the cost price');
  }
  if (category !== undefined && !ctx.knownCategories.has(category.toLowerCase())) {
    reader.add('category', 'NEW_CATEGORY', 'INFO', `Category "${category}" is new and will be created`);
  }
  let duplicate = false;
  if (sku !== undefined) {
    const existing = ctx.products.get(sku.toUpperCase());
    if (existing) {
      duplicate = true;
      reader.add('sku', 'SKU_EXISTS', 'ERROR', `A product with SKU "${sku}" already exists`, 'Imports create new products only; remove this row or change the SKU');
    }
  }
  if (barcode !== undefined && ctx.barcodes.has(barcode)) {
    reader.add('barcode', 'BARCODE_EXISTS', 'ERROR', `Barcode "${barcode}" is already assigned to another product`, 'Barcodes must be unique; remove or correct it');
  }
  let supplierId: string | null = null;
  if (supplierRef !== undefined) {
    const byCode = ctx.supplierCodes.get(supplierRef.toUpperCase());
    const byName = ctx.supplierNames.get(supplierRef.toLowerCase());
    if (byCode && !byCode.archived) supplierId = byCode.id;
    else if (byName?.length === 1) supplierId = byName[0];
    else if (byName && byName.length > 1) reader.add('supplier', 'AMBIGUOUS_SUPPLIER', 'ERROR', `Several suppliers are named "${supplierRef}"`, 'Use the supplier code instead');
    else reader.add('supplier', 'MISSING_SUPPLIER_REFERENCE', 'ERROR', `No supplier "${supplierRef}" exists`, 'Import suppliers first, or correct the supplier code');
  }
  return finish(
    reader,
    {
      sku,
      name,
      description: description ?? null,
      category,
      brand: brand ?? null,
      unit,
      barcode: barcode ?? null,
      purchasePrice,
      sellingPrice,
      taxRate: taxRate ?? 0,
      hsnCode: hsnCode ?? null,
      taxable: taxable ?? true,
      reorderLevel: reorderLevel ?? 0,
      shopId: shop?.id,
      supplierId,
      supplierRef: supplierRef ?? null,
      isActive: status ? status === 'active' : true,
    },
    sku ? sku.toUpperCase() : null,
    duplicate,
  );
}

function validateSupplier(reader: RowReader, ctx: ValidationContext): RowOutcome {
  const code = reader.read<string>('code');
  const name = reader.read<string>('name');
  const contactPerson = reader.read<string>('contactPerson');
  const email = reader.read<string>('email');
  const phone = reader.read<string>('phone');
  const street = reader.read<string>('street');
  const city = reader.read<string>('city');
  const state = reader.read<string>('state');
  const postalCode = reader.read<string>('postalCode');
  const country = reader.read<string>('country');
  const taxId = checkTaxId(reader, ctx, reader.read<string>('taxId'));
  const paymentTerms = reader.read<string>('paymentTerms');
  let duplicate = false;
  if (code !== undefined) {
    const existing = ctx.supplierCodes.get(code.toUpperCase());
    if (existing) {
      duplicate = true;
      reader.add('code', 'SUPPLIER_EXISTS', 'ERROR', `Supplier code "${code}" is already used${existing.archived ? ' by an archived supplier' : ''} (${existing.name})`, 'Imports create new suppliers only; remove this row or change the code');
    }
  }
  if (name !== undefined && !duplicate && ctx.supplierNames.has(name.toLowerCase())) {
    reader.add('name', 'POSSIBLE_DUPLICATE_NAME', 'WARNING', `A supplier named "${name}" already exists`);
  }
  return finish(reader, { code, name, contactPerson: contactPerson ?? null, email: email ?? null, phone: phone ?? null, street: street ?? null, city: city ?? null, state: state ?? null, postalCode: postalCode ?? null, country: country ?? null, taxId: taxId ?? null, paymentTerms: paymentTerms ?? null }, code ? code.toUpperCase() : null, duplicate);
}

function validateCustomer(reader: RowReader, ctx: ValidationContext): RowOutcome {
  const code = reader.read<string>('code');
  const name = reader.read<string>('name');
  const email = reader.read<string>('email');
  const phone = reader.read<string>('phone');
  const street = reader.read<string>('street');
  const city = reader.read<string>('city');
  const state = reader.read<string>('state');
  const postalCode = reader.read<string>('postalCode');
  const country = reader.read<string>('country');
  const shippingAddress = reader.read<string>('shippingAddress');
  const taxId = checkTaxId(reader, ctx, reader.read<string>('taxId'));
  const creditLimit = reader.read<number>('creditLimit');
  const paymentTerms = reader.read<string>('paymentTerms');
  const shop = resolveShop(reader, ctx);
  let duplicate = false;
  const key = code && shop ? `${shop.id}:${code.toUpperCase()}` : null;
  if (key && ctx.customers.has(key)) {
    duplicate = true;
    reader.add('code', 'CUSTOMER_EXISTS', 'ERROR', `Customer code "${code}" already exists in store ${shop!.shopNumber}`, 'Imports create new customers only; remove this row or change the code');
  }
  return finish(reader, { code, name, email: email ?? null, phone: phone ?? null, street: street ?? null, city: city ?? null, state: state ?? null, postalCode: postalCode ?? null, country: country ?? null, shippingAddress: shippingAddress ?? null, taxId: taxId ?? null, creditLimit: creditLimit ?? null, paymentTerms: paymentTerms ?? null, shopId: shop?.id }, key, duplicate);
}

function validateOpeningStock(reader: RowReader, ctx: ValidationContext): RowOutcome {
  const sku = reader.read<string>('sku');
  const shop = resolveShop(reader, ctx, 'store', 'MISSING_WAREHOUSE', 'INVALID_WAREHOUSE');
  const location = reader.read<string>('location');
  const quantity = reader.read<number>('quantity');
  const unitCost = reader.read<number>('unitCost');
  const value = reader.read<number>('value');
  const effectiveDate = reader.read<string>('effectiveDate') ?? ctx.defaultDate ?? ctx.today;

  const product = sku ? ctx.products.get(sku.toUpperCase()) : undefined;
  if (sku && !product) reader.add('sku', 'MISSING_PRODUCT_REFERENCE', 'ERROR', `No product with SKU "${sku}" exists`, 'Import products first, or correct the SKU');
  if (product && !product.isActive) reader.add('sku', 'INACTIVE_PRODUCT', 'WARNING', `Product "${sku}" is inactive`);
  let locationId: string | null = null;
  if (location && shop) {
    locationId = ctx.storageLocations.get(shop.id)?.get(location.toUpperCase()) ?? null;
    if (!locationId) reader.add('location', 'INVALID_WAREHOUSE', 'ERROR', `Storage location "${location}" does not exist in store ${shop.shopNumber}`, 'Create the storage location first, or correct the code');
  }
  if (quantity !== undefined && quantity <= 0) reader.add('quantity', 'INVALID_QUANTITY', 'ERROR', 'The opening quantity must be greater than zero', 'Leave out rows with no stock');
  if (quantity !== undefined && unitCost !== undefined) {
    const computed = Math.round(quantity * unitCost * 100) / 100;
    if (computed > MAX_MONEY) reader.add('unitCost', 'VALUE_OUT_OF_RANGE', 'ERROR', 'Quantity × unit cost is too large');
    if (value !== undefined && Math.abs(computed - value) > 0.01) {
      reader.add('value', 'VALUATION_MISMATCH', 'ERROR', `Stock value ${value} does not equal quantity × unit cost (${computed})`, 'Correct the quantity, the unit cost or the value');
    }
  }
  if (effectiveDate > ctx.today) reader.add('effectiveDate', 'FUTURE_DATE', 'ERROR', `The effective date ${effectiveDate} is in the future`, 'Use today or an earlier date');
  let duplicate = false;
  const key = product && shop ? `${product.id}:${shop.id}` : null;
  if (key && ctx.stockedProductShops.has(key)) {
    duplicate = true;
    reader.add('sku', 'OPENING_STOCK_EXISTS', 'ERROR', `"${sku}" already has stock movements in store ${shop!.shopNumber}; opening stock can only be the first movement`, 'Record a stock adjustment instead, or roll back the earlier opening stock import');
  }
  return finish(reader, { sku, productId: product?.id, shopId: shop?.id, storageLocationId: locationId, quantity, unitCost, value: quantity !== undefined && unitCost !== undefined ? Math.round(quantity * unitCost * 100) / 100 : undefined, effectiveDate }, key, duplicate);
}

const ACCOUNT_TYPES: Record<string, 'CUSTOMER_RECEIVABLE' | 'SUPPLIER_PAYABLE' | 'CASH' | 'BANK' | 'OTHER_ASSET' | 'OTHER_LIABILITY'> = {
  customer: 'CUSTOMER_RECEIVABLE',
  supplier: 'SUPPLIER_PAYABLE',
  cash: 'CASH',
  bank: 'BANK',
  'other asset': 'OTHER_ASSET',
  'other liability': 'OTHER_LIABILITY',
};

function validateOpeningBalance(reader: RowReader, ctx: ValidationContext): RowOutcome {
  const typeWord = reader.read<string>('accountType');
  const account = reader.read<string>('account');
  const shop = resolveShop(reader, ctx);
  const debit = reader.read<number>('debit') ?? 0;
  const credit = reader.read<number>('credit') ?? 0;
  const currency = reader.read<string>('currency');
  const date = reader.read<string>('date') ?? ctx.defaultDate ?? ctx.today;
  const memo = reader.read<string>('memo');
  const accountType = typeWord ? ACCOUNT_TYPES[typeWord] : undefined;

  if (debit > 0 && credit > 0) reader.add('credit', 'INVALID_DEBIT_CREDIT', 'ERROR', 'A row cannot have both a debit and a credit', 'Enter the net balance on one side only');
  else if (debit === 0 && credit === 0 && !reader.hasErrors) reader.add('debit', 'INVALID_OPENING_BALANCE', 'ERROR', 'The row has no amount', 'Enter a debit or a credit greater than zero, or remove the row');
  if (currency && currency !== ctx.accountingCurrency) {
    reader.add('currency', 'CURRENCY_MISMATCH', 'ERROR', `${currency} is not the accounting currency (${ctx.accountingCurrency})`, `Convert the balance to ${ctx.accountingCurrency}`);
  }
  if (date > ctx.today) reader.add('date', 'FUTURE_DATE', 'ERROR', `The balance date ${date} is in the future`, 'Use the go-live date or earlier');
  if (ctx.firstTransactionDate && date > ctx.firstTransactionDate) {
    reader.add('date', 'ACCOUNTING_PERIOD_CONFLICT', 'ERROR', `Opening balances must be dated on or before the first recorded transaction (${ctx.firstTransactionDate})`, `Use ${ctx.firstTransactionDate} or an earlier date`);
  }

  let partyId: string | null = null;
  let accountName = account ?? '';
  if (accountType === 'CUSTOMER_RECEIVABLE' && account && shop) {
    const customer = ctx.customers.get(`${shop.id}:${account.toUpperCase()}`);
    if (!customer) reader.add('account', 'MISSING_CUSTOMER_REFERENCE', 'ERROR', `No customer "${account}" exists in store ${shop.shopNumber}`, 'Import customers first, or correct the customer code');
    else {
      partyId = customer.id;
      accountName = `${account.toUpperCase()} · ${customer.name}`;
    }
  } else if (accountType === 'SUPPLIER_PAYABLE' && account) {
    const supplier = ctx.supplierCodes.get(account.toUpperCase());
    if (!supplier || supplier.archived) reader.add('account', 'MISSING_SUPPLIER_REFERENCE', 'ERROR', `No supplier "${account}" exists`, 'Import suppliers first, or correct the supplier code');
    else {
      partyId = supplier.id;
      accountName = `${account.toUpperCase()} · ${supplier.name}`;
    }
  }
  if (accountType && !reader.hasErrors) {
    if (accountType === 'CASH' && credit > 0) reader.add('credit', 'INVALID_OPENING_BALANCE', 'ERROR', 'Cash in hand cannot have a credit (negative) balance', 'Enter cash as a debit');
    if (accountType === 'CUSTOMER_RECEIVABLE' && credit > 0) reader.add('credit', 'UNUSUAL_BALANCE_SIDE', 'WARNING', 'A credit balance for a customer means you owe them (an advance)');
    if (accountType === 'SUPPLIER_PAYABLE' && debit > 0) reader.add('debit', 'UNUSUAL_BALANCE_SIDE', 'WARNING', 'A debit balance for a supplier means they owe you (an advance)');
    if (accountType === 'BANK' && credit > 0) reader.add('credit', 'UNUSUAL_BALANCE_SIDE', 'WARNING', 'A credit bank balance is an overdraft');
    if (accountType === 'OTHER_ASSET' && credit > 0) reader.add('credit', 'UNUSUAL_BALANCE_SIDE', 'WARNING', 'Assets normally carry a debit balance');
    if (accountType === 'OTHER_LIABILITY' && debit > 0) reader.add('debit', 'UNUSUAL_BALANCE_SIDE', 'WARNING', 'Liabilities normally carry a credit balance');
  }
  const key = accountType && shop && account ? `${accountType}:${partyId ?? accountName.toUpperCase()}:${shop.id}` : null;
  let duplicate = false;
  if (key && ctx.openingBalanceKeys.has(key)) {
    duplicate = true;
    reader.add('account', 'OPENING_BALANCE_EXISTS', 'ERROR', `An opening balance for "${account}" is already posted in store ${shop!.shopNumber}`, 'Roll back the earlier opening balance import before importing it again');
  }
  return finish(reader, { accountType, account, accountName, partyId, shopId: shop?.id, debit, credit, currency: ctx.accountingCurrency, date, memo: memo ?? null }, key, duplicate);
}

const VALIDATORS: Record<ImportDomain, (reader: RowReader, ctx: ValidationContext) => RowOutcome> = {
  PRODUCTS: validateProduct,
  SUPPLIERS: validateSupplier,
  CUSTOMERS: validateCustomer,
  OPENING_STOCK: validateOpeningStock,
  OPENING_BALANCES: validateOpeningBalance,
};

const DUPLICATE_LABELS: Record<ImportDomain, { label: string; field: string }> = {
  PRODUCTS: { label: 'This SKU', field: 'sku' },
  SUPPLIERS: { label: 'This supplier code', field: 'code' },
  CUSTOMERS: { label: 'This customer code', field: 'code' },
  OPENING_STOCK: { label: 'Opening stock for this product and store', field: 'sku' },
  OPENING_BALANCES: { label: 'This account and store', field: 'account' },
};

export function validateRows(domain: ImportDomain, rows: StagedRow[], ctx: ValidationContext): ValidationResult {
  const issues: IssueDraft[] = [];
  const outcomes: RowOutcome[] = [];
  for (const row of rows) {
    const reader = new RowReader(domain, ctx, row);
    outcomes.push(VALIDATORS[domain](reader, ctx));
    issues.push(...reader.issues);
  }
  const dup = DUPLICATE_LABELS[domain];
  const index = ctx.mapping[dup.field];
  markInFileDuplicates(outcomes, issues, dup.label, index === null || index === undefined ? null : ctx.headers[index] ?? null);

  if (domain === 'PRODUCTS') {
    // Barcodes repeated within the file, whatever else is wrong with either row.
    const barcodeColumn = ctx.mapping.barcode;
    if (barcodeColumn !== null && barcodeColumn !== undefined) {
      const seen = new Map<string, number>();
      rows.forEach((row, index) => {
        const barcode = (row.cells[barcodeColumn] ?? '').trim();
        if (!barcode) return;
        const first = seen.get(barcode);
        if (first === undefined) {
          seen.set(barcode, row.rowNumber);
          return;
        }
        const outcome = outcomes[index];
        if (outcome.status === 'VALID') {
          outcome.status = 'INVALID';
          outcome.normalized = null;
        }
        issues.push({ rowNumber: row.rowNumber, column: ctx.headers[barcodeColumn] ?? 'Barcode', originalValue: barcode, code: 'DUPLICATE_BARCODE', severity: 'ERROR', message: `Barcode repeats row ${first}`, suggestion: 'Each product needs its own barcode' });
      });
    }
    const creating = outcomes.filter((o) => o.status === 'VALID').length;
    if (ctx.skuLimit.max !== null && ctx.skuLimit.current + creating > ctx.skuLimit.max) {
      issues.push({ rowNumber: null, column: null, originalValue: null, code: 'SKU_LIMIT_EXCEEDED', severity: 'CRITICAL', message: `Your plan allows ${ctx.skuLimit.max} products; you have ${ctx.skuLimit.current} and this file adds ${creating}`, suggestion: 'Upgrade the plan or import fewer products' });
    }
  }
  if (domain === 'OPENING_BALANCES') {
    const valid = outcomes.filter((o) => o.status === 'VALID' && o.normalized);
    const debit = valid.reduce((s, o) => s + Number(o.normalized!.debit ?? 0), 0);
    const credit = valid.reduce((s, o) => s + Number(o.normalized!.credit ?? 0), 0);
    if (valid.length) {
      issues.push({
        rowNumber: null,
        column: null,
        originalValue: null,
        code: 'OPENING_BALANCE_EQUITY',
        severity: 'INFO',
        message: `Debits ${debit.toFixed(2)} and credits ${credit.toFixed(2)}; the difference of ${Math.abs(debit - credit).toFixed(2)} is posted to Opening Balance Equity so every journal balances`,
      });
    }
  }
  return { rows: outcomes, issues };
}

export type ValidationSummary = {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  warningCount: number;
  criticalCount: number;
  createCount: number;
};

export function summarize(result: ValidationResult): ValidationSummary {
  const validRows = result.rows.filter((r) => r.status === 'VALID').length;
  return {
    totalRows: result.rows.length,
    validRows,
    invalidRows: result.rows.filter((r) => r.status === 'INVALID').length,
    duplicateRows: result.rows.filter((r) => r.status === 'DUPLICATE').length,
    warningCount: result.issues.filter((i) => i.severity === 'WARNING').length,
    criticalCount: result.issues.filter((i) => i.severity === 'CRITICAL').length,
    createCount: validRows,
  };
}
