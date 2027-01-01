/**
 * Adding a product on the phone: what is typed, what is missing or wrong by its fields, and the request that the server takes
 * (POST /products). The server checks again (unique code, HSN, GST rate, plan limits). What a product and its change have in
 * common stands in `ProductBasics`. Pure rules, tested in product-form.test.ts.
 */
import { companyProblems, ownBody, type CompanyRules, type OwnAnswers } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import { restoredValues } from '@/lib/kit/form-values';
import { amountOf, typedAmount } from '@/lib/kit/money-field';

/** What can be typed for a new product and changed on one. Figures stay as they were typed. */
export type ProductBasics = {
  name: string;
  category: string;
  sellingPrice: string;
  /** Empty: the pack has none. */
  mrp: string;
  purchasePrice: string;
  isTaxable: boolean;
  /** Empty on a new one: none is sent, and the server suggests one from the name and category. */
  gstRate: string;
  hsnCode: string;
  brand: string;
  materialGroup: string;
  drawingReference: string;
  /** Each unit has its own serial number. */
  isSerialised: boolean;
  warrantyMonths: string;
  /** The answers to the company's own fields that were touched. */
  own: OwnAnswers;
};

export type ProductForm = ProductBasics & {
  shopId: string;
  code: string;
  unit: string;
  openingStock: string;
  minStock: string;
  batchNumber: string;
  /** YYYY-MM-DD */
  expiryDate: string;
};

/** What decides about the form besides what is typed. */
export type ProductRules = {
  /** The GST rates that the server accepts. */
  rates: readonly string[];
  company: CompanyRules;
  /** The server gives a product without a code the next one of the company's series. */
  makesCode: boolean;
  /** The serials module is on. */
  hasSerials: boolean;
};

const EMPTY_BASICS: ProductBasics = {
  name: '', category: '', sellingPrice: '', mrp: '', purchasePrice: '', isTaxable: true, gstRate: '', hsnCode: '', brand: '', materialGroup: '', drawingReference: '', isSerialised: false, warrantyMonths: '', own: {},
};

export const emptyProduct = (shopId: string): ProductForm => ({ ...EMPTY_BASICS, shopId, code: '', unit: 'pcs', openingStock: '0', minStock: '', batchNumber: 'OPENING', expiryDate: '' });

/** The shop, the unit and the category alone are not worth keeping. */
export const isEmptyProduct = ({ name, code, sellingPrice, purchasePrice, mrp, hsnCode, brand, own }: ProductForm): boolean =>
  [name, code, sellingPrice, purchasePrice, mrp, hsnCode, brand].every((text) => text.trim() === '') && Object.keys(own).length === 0;

/** The server's field names as the form names them. */
export const PRODUCT_NAMES: Record<string, string> = {
  productCode: 'code',
  description: 'name',
  uom: 'unit',
  taxPreference: 'isTaxable',
  customFields: 'own',
  'plants.0.shopId': 'shopId',
  'plants.0.openingStock': 'openingStock',
  'plants.0.minStockLevel': 'minStock',
  'plants.0.batchNumber': 'batchNumber',
  'plants.0.expiryDate': 'expiryDate',
};

/**
 * What was kept of the form. An earlier version of the app kept the shop beside it, some amounts with commas, and a date that was
 * typed by hand: one that is only half there cannot be shown by a calendar.
 */
export function restoredProduct(kept: unknown, start: ProductForm): ProductForm {
  const { form, shopId } = (kept ?? {}) as { form?: unknown; shopId?: unknown };
  const found = restoredValues(start, typeof form === 'object' && form !== null ? { ...form, shopId } : kept);
  return {
    ...found,
    shopId: found.shopId || start.shopId,
    sellingPrice: typedAmount(found.sellingPrice),
    purchasePrice: typedAmount(found.purchasePrice),
    mrp: typedAmount(found.mrp),
    expiryDate: /^\d{4}-\d{2}-\d{2}$/.test(found.expiryDate) ? found.expiryDate : '',
  };
}

const UNITS = ['pcs', 'kg', 'g', 'ltr', 'ml', 'm', 'box', 'pack', 'dozen'] as const;
export type Unit = { value: string; label: string };

/**
 * The units to choose from: those of the company, or the usual ones where it has set up none. Pieces can always be chosen, and so
 * can the unit that the form has already.
 */
export function unitChoices(company: readonly { code: string; name: string }[], chosen: string): Unit[] {
  const own = company.map(({ code, name }) => ({ value: code.trim().toLowerCase(), label: `${code.trim().toLowerCase()} (${name})` }));
  const units = own.length > 0 ? own : UNITS.map((unit) => ({ value: unit as string, label: unit as string }));
  const missing = ['pcs', chosen.trim().toLowerCase()].filter((unit, index, all) => unit !== '' && all.indexOf(unit) === index && !units.some(({ value }) => value === unit));
  return [...missing.map((unit) => ({ value: unit, label: unit })), ...units];
}

/** A code from the name: "Blue gel pen 0.5" → "BLUE-GEL-PEN-05" (letters, digits and dashes, at most 30). Empty for a name in another script. */
export function suggestCode(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9 -]/g, '')
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .join('-')
    .slice(0, 30)
    .replace(/-+$/, '');
}
/** A scanned code as the code of a product, where the server cannot make one. */
export const codeFromBarcode = (barcode: string): string => barcode.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);

export const nameOf = (typed: string): string => typed.trim().replace(/\s+/g, ' ');
/** An amount as it was typed, or null while there is none. */
export const priceOf = (typed: string): number | null => amountOf(typedAmount(typed));
/** A quantity with at most three decimals, null while there is none, NaN when it is no quantity. */
export function quantityOf(typed: string): number | null {
  const text = typed.trim();
  if (!text) return null;
  return /^\d+(\.\d{1,3})?$/.test(text) ? Number(text) : Number.NaN;
}
export const isQuantity = (typed: string): boolean => !Number.isNaN(quantityOf(typed));

const HSN = /^\d{4}(\d{2}){0,2}$/;
export const isHsn = (code: string): boolean => HSN.test(code);

/** What is missing or wrong in what a new product and a change have in common. */
export function basicsProblems(basics: ProductBasics, { rates, company, hasSerials }: ProductRules): FieldErrors {
  const { name, category, sellingPrice, isTaxable, gstRate, hsnCode, warrantyMonths } = basics;
  const hsn = hsnCode.trim();
  const months = warrantyMonths.trim();
  return {
    ...(nameOf(name).length < 2 ? { name: 'Enter the product name' } : {}),
    ...(category.trim() ? {} : { category: 'Choose the category' }),
    ...(priceOf(sellingPrice) === null ? { sellingPrice: 'Enter the selling price' } : {}),
    ...(isTaxable && gstRate && !rates.includes(gstRate) ? { gstRate: 'Choose the GST rate' } : {}),
    ...(hsn && !company.hidden.has('hsnCode') && !isHsn(hsn) ? { hsnCode: 'HSN code must be 4, 6, or 8 digits' } : {}),
    ...(hasSerials && months && !(/^\d+$/.test(months) && Number(months) <= 240) ? { warrantyMonths: 'Whole months, up to 240' } : {}),
  };
}

function codeProblem({ code, name }: ProductForm, makesCode: boolean): string | null {
  const typed = code.trim();
  if (!typed && makesCode) return null;
  const sent = typed || suggestCode(nameOf(name));
  if (!sent) return nameOf(name).length < 2 ? null : 'Type a code: none can be made from this name';
  return /^[A-Z0-9_-]{1,40}$/.test(sent.toUpperCase()) ? null : 'Letters, digits, dashes or underscores, up to 40';
}

/** Everything that is missing or wrong, by the fields of the form. */
export function productProblems(form: ProductForm, rules: ProductRules): FieldErrors {
  const { shopId, unit, openingStock, minStock, own } = form;
  const code = codeProblem(form, rules.makesCode);
  return {
    ...companyProblems(rules.company, 'products', productBody(form, rules), { own }),
    ...basicsProblems(form, rules),
    ...(code ? { code } : {}),
    ...(unit.trim() ? {} : { unit: 'Choose the unit' }),
    ...(shopId ? {} : { shopId: 'Choose the shop' }),
    ...(isQuantity(openingStock) ? {} : { openingStock: 'A number with at most 3 decimals' }),
    ...(isQuantity(minStock) ? {} : { minStock: 'A number with at most 3 decimals' }),
  };
}

export type ProductBody = {
  /** Left out: the server gives it the next one of the company's series. */
  productCode?: string;
  description: string;
  uom: string;
  category: string;
  sellingPrice: number;
  purchasePrice: number;
  mrp?: number;
  taxPreference?: 'NON_TAXABLE';
  gstRate?: number;
  hsnCode?: string;
  brand?: string;
  materialGroup?: string;
  drawingReference?: string;
  isSerialised?: boolean;
  warrantyMonths?: number;
  isActive?: boolean;
  customFields?: Record<string, unknown>;
  plants: { shopId: string; openingStock: number; minStockLevel?: number; batchNumber?: string; expiryDate?: string }[];
};

/** The standard fields that a company can hide, and that are sent only when they are filled in. */
const TEXTS = ['hsnCode', 'brand', 'materialGroup', 'drawingReference'] as const;

/** What is sent, once `productProblems` has found nothing. */
export function productBody(form: ProductForm, { company, makesCode, hasSerials }: ProductRules): ProductBody {
  const code = (form.code.trim() || (makesCode ? '' : suggestCode(nameOf(form.name)))).toUpperCase();
  const mrp = priceOf(form.mrp);
  const opening = quantityOf(form.openingStock) ?? 0;
  const min = quantityOf(form.minStock);
  // The batch and the expiry date of the opening stock can be left out: most goods never expire.
  const batchNumber = form.batchNumber.trim();
  const { expiryDate } = form;
  const months = form.warrantyMonths.trim();
  const texts = TEXTS.filter((field) => !company.hidden.has(field) && form[field].trim()).map((field) => [field, form[field].trim()] as const);
  return {
    ...(code ? { productCode: code } : {}),
    description: nameOf(form.name),
    uom: form.unit.trim(),
    category: form.category.trim(),
    sellingPrice: priceOf(form.sellingPrice) ?? 0,
    purchasePrice: priceOf(form.purchasePrice) ?? 0,
    ...(mrp === null ? {} : { mrp }),
    ...(form.isTaxable ? (form.gstRate ? { gstRate: Number(form.gstRate) } : {}) : { taxPreference: 'NON_TAXABLE' as const }),
    ...(Object.fromEntries(texts) as Partial<Record<(typeof TEXTS)[number], string>>),
    ...(hasSerials && form.isSerialised ? { isSerialised: true } : {}),
    ...(hasSerials && months ? { warrantyMonths: Number(months) } : {}),
    ...ownBody(company.own, form.own),
    plants: [{
      shopId: form.shopId,
      openingStock: opening,
      ...(min === null ? {} : { minStockLevel: min }),
      ...(opening > 0 && batchNumber ? { batchNumber } : {}),
      ...(opening > 0 && expiryDate ? { expiryDate } : {}),
    }],
  };
}

/** What an earlier version of the app kept of a product that was added by scanning: the shop stood beside the product. */
export type EarlierQuickBody = { productCode: string; description: string; uom: string; category: string; purchasePrice: number; sellingPrice: number; gstRate?: number; shopId: string };
const isEarlier = (body: ProductBody | EarlierQuickBody): body is EarlierQuickBody => !('plants' in body);

/** The request itself. One that was kept by an earlier version is sent as that version sent it, as it may have arrived. */
export function sentProduct(body: ProductBody | EarlierQuickBody): ProductBody {
  if (!isEarlier(body)) return body;
  const { shopId, ...product } = body;
  return { ...product, isActive: true, plants: [{ shopId, openingStock: 0, minStockLevel: 0 }] };
}

/** The form of such a request. */
export function shownProduct(body: ProductBody | EarlierQuickBody): Partial<ProductForm> {
  const { plants: [{ shopId }], ...product } = sentProduct(body);
  return {
    shopId, code: product.productCode ?? '', name: product.description, unit: product.uom.toLowerCase(), category: product.category,
    sellingPrice: String(product.sellingPrice), purchasePrice: String(product.purchasePrice), gstRate: product.gstRate === undefined ? '' : String(product.gstRate),
  };
}

/** The selling price of packed goods may not be above the price that is printed on them. It is said, not refused. */
export function isAboveMrp(sellingPrice: string, mrp: string): boolean {
  const most = priceOf(mrp);
  return most !== null && (priceOf(sellingPrice) ?? 0) > most;
}
