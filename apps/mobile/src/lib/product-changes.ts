/**
 * Changing a product: only what differs from the product as it is now is sent (PATCH /products/:id), and the stock levels of a
 * shop go by themselves. Pure rules, tested in product-changes.test.ts; the page is app/(app)/(tabs)/products/edit.tsx.
 */
import { companyProblems, ownBody, shownAnswer, type CompanyField } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import type { SameRules } from '@/lib/kit/form-values';
import { rupees } from '@/lib/kit/rupees';
import { basicsProblems, isQuantity, nameOf, priceOf, quantityOf, type ProductBasics, type ProductRules } from '@/lib/product-form';
import type { Product } from '@/lib/product-record';

/** The stock levels of a product in one shop, as they were typed. */
export type Levels = { minStock: string; maxStock: string; reorderQty: string };
export type ShopLevels = Record<string, Partial<Levels>>;

/** `own` and `levels` hold everything in the product as it was read, and in what is typed only what was touched. */
export type ProductEdit = ProductBasics & {
  isActive: boolean;
  /** By the id of the shop. */
  levels: ShopLevels;
  /** The company's own fields as they are saved. Nobody types here. */
  stored: Record<string, unknown> | null;
};

/** "90", and with paise "90.50". */
const typedPrice = (price: number | null | undefined) => (price === null || price === undefined ? '' : Number.isInteger(price) ? String(price) : price.toFixed(2));
const typedNumber = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value));

/** The form of a product. */
export function productEdit(product: Product, own: readonly CompanyField[]): ProductEdit {
  const stored = product.customFields ?? null;
  return {
    name: product.description,
    category: product.category,
    sellingPrice: typedPrice(product.sellingPrice),
    mrp: typedPrice(product.mrp),
    purchasePrice: typedPrice(product.purchasePrice),
    isTaxable: product.taxPreference !== 'NON_TAXABLE',
    gstRate: typedNumber(product.gstRate ?? 0),
    hsnCode: product.hsnCode ?? '',
    brand: product.brand ?? '',
    materialGroup: product.materialGroup ?? '',
    drawingReference: product.drawingReference ?? '',
    isSerialised: product.isSerialised === true,
    warrantyMonths: typedNumber(product.warrantyMonths),
    own: Object.fromEntries(own.map((field) => [field.fieldKey, shownAnswer(field, {}, stored) ?? null])),
    isActive: product.isActive,
    levels: Object.fromEntries((product.plants ?? []).filter(({ isActive }) => isActive !== false).map((shop) => [
      shop.shopId, { minStock: typedNumber(shop.minStockLevel), maxStock: typedNumber(shop.maxStockLevel), reorderQty: typedNumber(shop.reorderQty) },
    ])),
    stored,
  };
}

/** Another one after each change, also after one of the levels, which the product itself does not take note of. */
export const versionOf = ({ updatedAt, plants = [] }: Product): string =>
  [updatedAt ?? '', ...plants.map(({ shopId, minStockLevel, maxStockLevel, reorderQty, isActive }) => [shopId, minStockLevel, maxStockLevel ?? '', reorderQty ?? '', isActive !== false].join(':'))].join('|');

const isBlank = (value: unknown) => value === null || value === undefined || value === '';
const isSameAnswer = (one: unknown, other: unknown) => (isBlank(one) && isBlank(other)) || JSON.stringify(one) === JSON.stringify(other);
/** Everything that was touched is as it is in the product. */
const isAsSaved = (touched: Record<string, unknown>, saved: Record<string, unknown> = {}) => Object.entries(touched).every(([key, value]) => isSameAnswer(value, saved[key]));

/**
 * Figures have no rule here on purpose: "10." on the way to "10.50" would count as 10, and the point would be gone again.
 * `productChanges` compares them as numbers.
 */
export const PRODUCT_SAME: SameRules<ProductEdit> = {
  own: (one, other) => isAsSaved(one, other),
  levels: (one, other) => Object.entries(one).every(([shopId, levels]) => isAsSaved(levels, other[shopId])),
};

/** Null takes a value out. A price, the GST rate and the name cannot be empty. */
export type ProductChanges = {
  description?: string;
  category?: string;
  sellingPrice?: number;
  purchasePrice?: number;
  mrp?: number | null;
  taxPreference?: 'TAXABLE' | 'NON_TAXABLE';
  gstRate?: number;
  hsnCode?: string | null;
  brand?: string | null;
  materialGroup?: string | null;
  drawingReference?: string | null;
  isSerialised?: boolean;
  warrantyMonths?: number | null;
  isActive?: boolean;
  customFields?: Record<string, unknown>;
};

type Context = Pick<ProductRules, 'company' | 'hasSerials'>;
type Saved = Omit<ProductEdit, 'own' | 'levels' | 'stored'>;
type Name = keyof Saved;
const SERVER_NAMES: Record<Name, keyof ProductChanges> = {
  name: 'description', category: 'category', sellingPrice: 'sellingPrice', purchasePrice: 'purchasePrice', mrp: 'mrp', isTaxable: 'taxPreference', gstRate: 'gstRate', hsnCode: 'hsnCode',
  brand: 'brand', materialGroup: 'materialGroup', drawingReference: 'drawingReference', isSerialised: 'isSerialised', warrantyMonths: 'warrantyMonths', isActive: 'isActive',
};
const NAMES = Object.keys(SERVER_NAMES) as Name[];
const CAN_BE_HIDDEN: ReadonlySet<Name> = new Set<Name>(['hsnCode', 'brand', 'materialGroup', 'drawingReference']);
const OF_SERIALS: ReadonlySet<Name> = new Set<Name>(['isSerialised', 'warrantyMonths']);

/** A value as the server holds it, so that "10" and "10.00" are one price. Null: nothing. */
function asSaved(name: Name, value: ProductEdit[Name]): string | number | boolean | null {
  if (name === 'isTaxable') return value ? 'TAXABLE' : 'NON_TAXABLE';
  if (typeof value === 'boolean') return value;
  if (name === 'sellingPrice' || name === 'purchasePrice' || name === 'mrp') return priceOf(value);
  const text = name === 'name' ? nameOf(value) : value.trim();
  if (text === '') return null;
  return name === 'gstRate' || name === 'warrantyMonths' ? Number(text) : text;
}

/** What is sent: the fields that were typed and differ from `now`, the product as it is. Nothing in it: nothing to send. */
export function productChanges(now: ProductEdit, typed: Partial<ProductEdit>, { company, hasSerials }: Context): ProductChanges {
  const changed = NAMES.flatMap((name) => {
    const value = typed[name];
    if (value === undefined || (CAN_BE_HIDDEN.has(name) && company.hidden.has(name)) || (OF_SERIALS.has(name) && !hasSerials)) return [];
    const saved = asSaved(name, value);
    return saved === asSaved(name, now[name]) ? [] : [[SERVER_NAMES[name], saved] as const];
  });
  return { ...(Object.fromEntries(changed) as ProductChanges), ...ownBody(company.own, typed.own ?? {}, now.stored) };
}

/** The phone app confirms that it is you before one of these changes. */
export const changesPrice = (changes: ProductChanges): boolean => changes.sellingPrice !== undefined || changes.purchasePrice !== undefined || changes.mrp !== undefined;

export type LevelChanges = { minStockLevel?: number; maxStockLevel?: number | null; reorderQty?: number | null };

/** The levels that differ, shop by shop. A shop that does not keep the product any more is left out. */
export function levelChanges(now: ShopLevels, typed: ShopLevels): { shopId: string; changes: LevelChanges }[] {
  return Object.entries(typed).flatMap(([shopId, { minStock, maxStock, reorderQty }]) => {
    const before = now[shopId];
    if (before === undefined) return [];
    const isOther = (one: string | undefined, other: string | undefined) => one !== undefined && quantityOf(one) !== quantityOf(other ?? '');
    const changes: LevelChanges = {
      // No level is 0.
      ...(minStock !== undefined && (quantityOf(minStock) ?? 0) !== (quantityOf(before.minStock ?? '') ?? 0) ? { minStockLevel: quantityOf(minStock) ?? 0 } : {}),
      ...(isOther(maxStock, before.maxStock) ? { maxStockLevel: quantityOf(maxStock ?? '') } : {}),
      ...(isOther(reorderQty, before.reorderQty) ? { reorderQty: quantityOf(reorderQty ?? '') } : {}),
    };
    return Object.keys(changes).length > 0 ? [{ shopId, changes }] : [];
  });
}

/** No low-stock level is 0, and no other level is none. */
const levelValue = (name: string, typed: string | undefined) => quantityOf(typed ?? '') ?? (name === 'minStock' ? 0 : null);

/**
 * The product as it was read, with the typed spelling wherever both say the same: "22.5" for 22.50, a name with a space behind it,
 * a level that was emptied for 0. The form compares by spelling, so it then sees that a change has arrived after its answer was lost.
 */
export function spelledAsTyped(now: ProductEdit, typed: Partial<ProductEdit>, { company }: Pick<Context, 'company'>): ProductEdit {
  const basics = NAMES.flatMap((name) => {
    const value = typed[name];
    return value !== undefined && asSaved(name, value) === asSaved(name, now[name]) ? [[name, value] as const] : [];
  });
  const answers = Object.entries(typed.own ?? {}).filter(([key, answer]) => ownBody(company.own, { [key]: answer }, now.stored).customFields === undefined);
  const levels = Object.entries(now.levels).map(([shopId, saved]) => {
    const same = Object.entries(typed.levels?.[shopId] ?? {}).filter(([name, value]) => levelValue(name, value) === levelValue(name, saved[name as keyof Levels]));
    return [shopId, { ...saved, ...(Object.fromEntries(same) as Partial<Levels>) }] as const;
  });
  return { ...now, ...(Object.fromEntries(basics) as Partial<ProductEdit>), own: { ...now.own, ...Object.fromEntries(answers) }, levels: Object.fromEntries(levels) };
}

/** What is wrong with the levels, by `levels.<shop>.<level>`. `canClear`: an older server can change a level, and cannot take one out. */
function levelProblems(now: ShopLevels, typed: ShopLevels, canClear: boolean): FieldErrors {
  return Object.fromEntries(Object.entries(typed).filter(([shopId]) => now[shopId] !== undefined).flatMap(([shopId, touched]) => {
    const { minStock = '', maxStock = '', reorderQty = '' } = { ...now[shopId], ...touched };
    const wrong: Partial<Levels> = {};
    for (const [name, value] of Object.entries({ minStock, maxStock, reorderQty }) as [keyof Levels, string][]) {
      if (!isQuantity(value)) wrong[name] = 'A number with at most 3 decimals';
      else if (!canClear && name !== 'minStock' && quantityOf(value) === null && !isBlank(now[shopId][name])) wrong[name] = 'Take this out on the website, or enter another number';
    }
    const most = quantityOf(maxStock);
    if (!wrong.minStock && !wrong.maxStock && most !== null && most < (quantityOf(minStock) ?? 0)) wrong.maxStock = 'Max stock level must be greater than or equal to min stock level';
    return Object.entries(wrong).map(([name, said]) => [`levels.${shopId}.${name}`, said]);
  }));
}

/**
 * What is wrong, by the fields of the form. What the product holds already was taken once, so only what was typed is looked at, and
 * the company's own fields that are required: the server asks for those at each change of the product, and not for the levels.
 */
export function changeProblems(now: ProductEdit, typed: Partial<ProductEdit>, rules: ProductRules & { canClear: boolean }): FieldErrors {
  const found = basicsProblems({ ...now, ...typed }, rules);
  const isOnlyLevels = Object.keys(typed).every((name) => name === 'levels');
  return {
    ...(isOnlyLevels ? {} : companyProblems(rules.company, 'products', productChanges(now, typed, rules), { own: typed.own ?? {}, stored: now.stored })),
    ...Object.fromEntries(Object.entries(found).filter(([name]) => name in typed)),
    ...('purchasePrice' in typed && priceOf(typed.purchasePrice ?? '') === null ? { purchasePrice: 'Enter the purchase price, or 0' } : {}),
    ...('gstRate' in typed && !typed.gstRate ? { gstRate: 'Choose the GST rate' } : {}),
    ...levelProblems(now.levels, typed.levels ?? {}, rules.canClear),
  };
}

export const PRODUCT_LABELS: Record<Exclude<keyof ProductEdit, 'stored'>, string> = {
  name: 'Name', category: 'Category', sellingPrice: 'Selling price', mrp: 'MRP', purchasePrice: 'Purchase price', isTaxable: 'Taxable', gstRate: 'GST rate', hsnCode: 'HSN code', brand: 'Brand',
  materialGroup: 'Material group', drawingReference: 'Drawing reference', isSerialised: 'Serialised', warrantyMonths: 'Warranty (months)', isActive: 'Active', own: 'Additional fields', levels: 'Stock levels',
};

function inWords(name: Name, value: ProductEdit[Name]): string {
  const saved = asSaved(name, value);
  if (name === 'isTaxable') return saved === 'TAXABLE' ? 'yes' : 'no';
  if (typeof saved === 'boolean') return saved ? 'on' : 'off';
  if (saved === null) return 'empty';
  if (name === 'gstRate') return `${saved}%`;
  return name === 'sellingPrice' || name === 'purchasePrice' || name === 'mrp' ? rupees(saved) : String(saved);
}

const isNamed = (name: string): name is Name => name in SERVER_NAMES;

/** Whether somebody else has changed one of the values that were touched to another one than what is typed. */
const isOverTyped = (touched: Record<string, unknown> = {}, before: Record<string, unknown> = {}, now: Record<string, unknown> = {}): boolean =>
  Object.entries(touched).some(([key, value]) => !isSameAnswer(before[key], now[key]) && !isSameAnswer(value, now[key]));
/**
 * The company's own fields, and the levels of all shops, are one field of the form each. Somebody who has changed the level of another
 * shop meanwhile, or another one of these fields, is in nobody's way.
 */
export const realClashes = (clashes: readonly (keyof ProductEdit)[], typed: Partial<ProductEdit>, before: ProductEdit, now: ProductEdit): (keyof ProductEdit)[] => clashes.filter((name) => {
  if (name === 'own') return isOverTyped(typed.own, before.own, now.own);
  return name !== 'levels' || Object.entries(typed.levels ?? {}).some(([shopId, levels]) => isOverTyped(levels, before.levels[shopId], now.levels[shopId]));
});

/** The question when somebody else has changed the same fields meanwhile, or null when they now hold the same. */
export function clashQuestion(clashes: readonly (keyof ProductEdit)[], now: ProductEdit, mine: ProductEdit): string | null {
  const other = clashes.filter((name) => name !== 'stored' && !(isNamed(name) && asSaved(name, now[name]) === asSaved(name, mine[name]))) as Exclude<keyof ProductEdit, 'stored'>[];
  if (other.length === 0) return null;
  const [first] = other;
  if (other.length === 1 && isNamed(first)) return `${PRODUCT_LABELS[first]} was changed to ${inWords(first, now[first])} meanwhile. Save ${inWords(first, mine[first])}?`;
  const named = other.map((name) => (isNamed(name) ? `${PRODUCT_LABELS[name]} (now ${inWords(name, now[name])})` : PRODUCT_LABELS[name]));
  return `Somebody else has changed meanwhile: ${named.join(', ')}. Save what you typed?`;
}

/** One row of POST /products/bulk-inventory, for a server without a route for the levels of one shop. */
export const levelsRow = (productCode: string, shopNumber: string, { minStockLevel, maxStockLevel, reorderQty }: LevelChanges) => ({
  productCode,
  shopNumber,
  ...(minStockLevel === undefined ? {} : { minStock: minStockLevel }),
  ...(typeof maxStockLevel === 'number' ? { maxStock: maxStockLevel } : {}),
  ...(typeof reorderQty === 'number' ? { reorderQty } : {}),
});

/** That route answers that it went well also when it refused the row: why, or null. */
export function refusedRow(answer: unknown): string | null {
  const { errors } = (answer ?? {}) as { errors?: unknown };
  if (!Array.isArray(errors) || errors.length === 0) return null;
  const { message } = (errors[0] ?? {}) as { message?: unknown };
  return typeof message === 'string' && message ? message : 'The stock levels were not saved.';
}
