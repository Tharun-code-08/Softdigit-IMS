import { ImportDomain } from '@prisma/client';
import type { ModuleKey } from '../../common/config/module-registry';

/** How a cell is read and checked. */
export type FieldType = 'text' | 'code' | 'decimal' | 'quantity' | 'date' | 'email' | 'phone' | 'boolean' | 'enum' | 'currency';

export type ImportField = {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  /** Header spellings the mapper recognises (compared after normalisation). */
  aliases: string[];
  description: string;
  maxLength?: number;
  /** Allowed values for `enum` fields, matched case-insensitively. */
  values?: readonly string[];
};

export type ImportDomainDefinition = {
  domain: ImportDomain;
  label: string;
  description: string;
  /** Permission needed to write this domain's records, on top of data_import:write. */
  permission: string;
  /** Tenant modules that must be enabled. */
  modules: ModuleKey[];
  /**
   * Inventory and financial domains: any error blocks the whole import. Master
   * data may be confirmed with skipInvalidRows, which keeps every skipped row in
   * the report.
   */
  strict: boolean;
  fields: ImportField[];
  /** Domains whose data rows here refer to (shown as onboarding dependencies). */
  dependsOn: ImportDomain[];
};

const text = (key: string, label: string, aliases: string[], description: string, opts: Partial<ImportField> = {}): ImportField => ({
  key,
  label,
  type: 'text',
  required: false,
  aliases,
  description,
  maxLength: 255,
  ...opts,
});

const ADDRESS_FIELDS: ImportField[] = [
  text('street', 'Address', ['address', 'street', 'address line 1', 'billing address', 'street address'], 'Street address', { maxLength: 500 }),
  text('city', 'City', ['city', 'town'], 'City', { maxLength: 100 }),
  text('state', 'State', ['state', 'province', 'region'], 'State or province', { maxLength: 100 }),
  text('postalCode', 'Postal code', ['postal code', 'pin code', 'pincode', 'zip', 'zip code'], 'Postal or PIN code', { maxLength: 20 }),
  text('country', 'Country', ['country'], 'Country', { maxLength: 100 }),
];

export const IMPORT_DOMAINS: Record<ImportDomain, ImportDomainDefinition> = {
  PRODUCTS: {
    domain: ImportDomain.PRODUCTS,
    label: 'Products',
    description: 'Item master: SKUs, prices, tax and reorder levels. Creates new products only.',
    permission: 'product:write',
    modules: ['products'],
    strict: false,
    dependsOn: [],
    fields: [
      { key: 'sku', label: 'SKU', type: 'code', required: true, aliases: ['sku', 'sku code', 'item code', 'product code', 'code', 'article number', 'article no', 'part number'], description: 'Unique product code', maxLength: 50 },
      { key: 'name', label: 'Product name', type: 'text', required: true, aliases: ['name', 'item name', 'product name', 'item', 'product', 'title'], description: 'Name shown on documents', maxLength: 255 },
      text('description', 'Description', ['description', 'details', 'long description', 'item description'], 'Longer description, kept as a product specification', { maxLength: 1000 }),
      { key: 'category', label: 'Category', type: 'text', required: true, aliases: ['category', 'category name', 'product category', 'group', 'item group'], description: 'Product category', maxLength: 100 },
      text('brand', 'Brand', ['brand', 'make', 'manufacturer'], 'Brand', { maxLength: 100 }),
      { key: 'unit', label: 'Unit', type: 'code', required: false, aliases: ['unit', 'uom', 'unit of measure', 'units', 'measure'], description: 'Unit of measure; defaults to PCS', maxLength: 20 },
      { key: 'barcode', label: 'Barcode', type: 'code', required: false, aliases: ['barcode', 'ean', 'upc', 'gtin', 'bar code'], description: 'Barcode (unique per organisation)', maxLength: 64 },
      { key: 'purchasePrice', label: 'Cost price', type: 'decimal', required: true, aliases: ['purchase price', 'cost price', 'cost', 'buying price', 'purchase rate'], description: 'Purchase (cost) price' },
      { key: 'sellingPrice', label: 'Selling price', type: 'decimal', required: true, aliases: ['selling price', 'sale price', 'price', 'mrp', 'retail price', 'sales price'], description: 'Selling price' },
      { key: 'taxRate', label: 'Tax rate %', type: 'decimal', required: false, aliases: ['tax rate', 'gst rate', 'gst', 'gst %', 'tax %', 'vat rate', 'tax'], description: 'Tax rate in percent' },
      { key: 'hsnCode', label: 'HSN/SAC code', type: 'code', required: false, aliases: ['hsn', 'hsn code', 'sac', 'hsn/sac', 'hs code'], description: 'HSN or SAC code', maxLength: 8 },
      { key: 'taxable', label: 'Taxable', type: 'boolean', required: false, aliases: ['taxable', 'is taxable'], description: 'Whether tax applies; defaults to yes' },
      { key: 'reorderLevel', label: 'Reorder level', type: 'quantity', required: false, aliases: ['reorder level', 'min stock', 'minimum stock', 'reorder point', 'min qty'], description: 'Minimum stock before reordering' },
      { key: 'store', label: 'Store / warehouse', type: 'code', required: false, aliases: ['store', 'shop', 'plant', 'warehouse', 'branch', 'location code', 'store code'], description: 'Store the product is stocked at (number or name); defaults to the import store', maxLength: 100 },
      { key: 'supplier', label: 'Supplier', type: 'code', required: false, aliases: ['supplier', 'supplier code', 'supplier name', 'vendor', 'vendor code'], description: 'Existing supplier (code or name)', maxLength: 150 },
      { key: 'status', label: 'Status', type: 'enum', required: false, aliases: ['status', 'active', 'is active'], description: 'Active or inactive; defaults to active', values: ['active', 'inactive'] },
    ],
  },
  SUPPLIERS: {
    domain: ImportDomain.SUPPLIERS,
    label: 'Suppliers',
    description: 'Vendors you buy from. Opening payables are imported with opening balances.',
    permission: 'supplier:write',
    modules: ['suppliers'],
    strict: false,
    dependsOn: [],
    fields: [
      { key: 'code', label: 'Supplier code', type: 'code', required: true, aliases: ['supplier code', 'code', 'vendor code', 'supplier id', 'vendor id'], description: 'Unique supplier code', maxLength: 30 },
      { key: 'name', label: 'Supplier name', type: 'text', required: true, aliases: ['supplier name', 'name', 'vendor name', 'vendor', 'company name', 'supplier'], description: 'Supplier name', maxLength: 150 },
      text('contactPerson', 'Contact person', ['contact person', 'contact', 'contact name'], 'Contact person', { maxLength: 100 }),
      { key: 'email', label: 'Email', type: 'email', required: false, aliases: ['email', 'email address', 'e-mail'], description: 'Email address', maxLength: 254 },
      { key: 'phone', label: 'Phone', type: 'phone', required: false, aliases: ['phone', 'mobile', 'phone number', 'contact number', 'telephone'], description: 'Phone number', maxLength: 20 },
      ...ADDRESS_FIELDS,
      { key: 'taxId', label: 'Tax registration (GSTIN)', type: 'code', required: false, aliases: ['gstin', 'gst number', 'tax id', 'tax registration', 'vat number', 'gst no'], description: 'GSTIN or tax registration number', maxLength: 20 },
      text('paymentTerms', 'Payment terms', ['payment terms', 'terms', 'credit terms'], 'Payment terms, e.g. Net 30', { maxLength: 100 }),
    ],
  },
  CUSTOMERS: {
    domain: ImportDomain.CUSTOMERS,
    label: 'Customers',
    description: 'People and businesses you sell to. Opening receivables are imported with opening balances.',
    permission: 'shop:write',
    modules: ['customers'],
    strict: false,
    dependsOn: [],
    fields: [
      { key: 'code', label: 'Customer code', type: 'code', required: true, aliases: ['customer code', 'code', 'customer id', 'account code', 'client code'], description: 'Unique customer code within the store', maxLength: 30 },
      { key: 'name', label: 'Customer name', type: 'text', required: true, aliases: ['customer name', 'name', 'client name', 'customer', 'party name'], description: 'Customer name', maxLength: 150 },
      { key: 'email', label: 'Email', type: 'email', required: false, aliases: ['email', 'email address', 'e-mail'], description: 'Email address', maxLength: 254 },
      { key: 'phone', label: 'Phone', type: 'phone', required: false, aliases: ['phone', 'mobile', 'phone number', 'contact number', 'telephone'], description: 'Phone number', maxLength: 20 },
      ...ADDRESS_FIELDS,
      text('shippingAddress', 'Shipping address', ['shipping address', 'delivery address', 'ship to'], 'Delivery address when different from billing', { maxLength: 500 }),
      { key: 'taxId', label: 'Tax registration (GSTIN)', type: 'code', required: false, aliases: ['gstin', 'gst number', 'tax id', 'tax registration', 'vat number', 'gst no'], description: 'GSTIN or tax registration number', maxLength: 20 },
      { key: 'creditLimit', label: 'Credit limit', type: 'decimal', required: false, aliases: ['credit limit', 'credit', 'limit'], description: 'Credit limit in the accounting currency' },
      text('paymentTerms', 'Payment terms', ['payment terms', 'terms', 'credit terms'], 'Payment terms, e.g. Net 30', { maxLength: 100 }),
      { key: 'store', label: 'Store', type: 'code', required: false, aliases: ['store', 'shop', 'plant', 'branch', 'store code'], description: 'Store the customer belongs to; defaults to the import store', maxLength: 100 },
    ],
  },
  OPENING_STOCK: {
    domain: ImportDomain.OPENING_STOCK,
    label: 'Opening stock',
    description: 'Quantities on hand at go-live, posted to the stock ledger as opening movements.',
    permission: 'product:write',
    modules: ['products'],
    strict: true,
    dependsOn: [ImportDomain.PRODUCTS],
    fields: [
      { key: 'sku', label: 'SKU', type: 'code', required: true, aliases: ['sku', 'sku code', 'item code', 'product code', 'code'], description: 'Existing product code', maxLength: 50 },
      { key: 'store', label: 'Store / warehouse', type: 'code', required: false, aliases: ['store', 'shop', 'plant', 'warehouse', 'branch', 'store code'], description: 'Store holding the stock; defaults to the import store', maxLength: 100 },
      { key: 'location', label: 'Storage location', type: 'code', required: false, aliases: ['location', 'storage location', 'bin', 'rack', 'location code'], description: 'Storage location code within the store', maxLength: 50 },
      { key: 'quantity', label: 'Opening quantity', type: 'quantity', required: true, aliases: ['quantity', 'qty', 'opening quantity', 'available qty', 'stock', 'on hand', 'opening stock', 'available quantity'], description: 'Quantity on hand' },
      { key: 'unitCost', label: 'Unit cost', type: 'decimal', required: true, aliases: ['unit cost', 'cost', 'rate', 'cost price', 'purchase price', 'valuation rate'], description: 'Cost per unit, for valuation' },
      { key: 'value', label: 'Stock value', type: 'decimal', required: false, aliases: ['value', 'stock value', 'valuation', 'amount', 'total value'], description: 'Optional check: must equal quantity × unit cost' },
      { key: 'effectiveDate', label: 'Effective date', type: 'date', required: false, aliases: ['date', 'effective date', 'as of', 'as on', 'opening date'], description: 'Date of the opening balance; defaults to the import date' },
    ],
  },
  OPENING_BALANCES: {
    domain: ImportDomain.OPENING_BALANCES,
    label: 'Opening balances',
    description: 'Receivables, payables, cash and bank balances at go-live, posted as balanced opening journals.',
    permission: 'company:write',
    modules: [],
    strict: true,
    dependsOn: [ImportDomain.CUSTOMERS, ImportDomain.SUPPLIERS],
    fields: [
      { key: 'accountType', label: 'Account type', type: 'enum', required: true, aliases: ['account type', 'type', 'balance type', 'ledger type'], description: 'customer, supplier, cash, bank, other asset or other liability', values: ['customer', 'supplier', 'cash', 'bank', 'other asset', 'other liability'] },
      { key: 'account', label: 'Party / account', type: 'code', required: true, aliases: ['account', 'party', 'party code', 'customer code', 'supplier code', 'code', 'account name', 'ledger', 'name'], description: 'Customer or supplier code, or the cash/bank/other account name', maxLength: 150 },
      { key: 'store', label: 'Store', type: 'code', required: false, aliases: ['store', 'shop', 'plant', 'branch', 'store code'], description: 'Store the balance belongs to; defaults to the import store', maxLength: 100 },
      { key: 'debit', label: 'Debit', type: 'decimal', required: false, aliases: ['debit', 'dr', 'debit amount', 'receivable'], description: 'Debit amount (receivables, cash, bank)' },
      { key: 'credit', label: 'Credit', type: 'decimal', required: false, aliases: ['credit', 'cr', 'credit amount', 'payable'], description: 'Credit amount (payables, overdrafts)' },
      { key: 'currency', label: 'Currency', type: 'currency', required: false, aliases: ['currency', 'currency code', 'ccy'], description: 'Must be the accounting currency' },
      { key: 'date', label: 'As-of date', type: 'date', required: false, aliases: ['date', 'as of', 'as on', 'balance date', 'opening date'], description: 'Balance date; defaults to the import date' },
      text('memo', 'Memo', ['memo', 'narration', 'remarks', 'note', 'notes'], 'Narration kept on the journal', { maxLength: 255 }),
    ],
  },
};

export const IMPORT_DOMAIN_LIST = Object.values(IMPORT_DOMAINS);

export function domainDefinition(domain: ImportDomain): ImportDomainDefinition {
  return IMPORT_DOMAINS[domain];
}

export function fieldOf(domain: ImportDomain, key: string): ImportField | undefined {
  return IMPORT_DOMAINS[domain].fields.find((f) => f.key === key);
}
