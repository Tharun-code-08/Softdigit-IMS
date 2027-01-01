/** A product as the server sends it, and what the app reads out of it. Pure rules, tested in product-record.test.ts. */

/** What is set for a product in one shop that keeps it. */
export type ProductShop = {
  shopId: string;
  /** At or under this it is low on stock. */
  minStockLevel: number;
  maxStockLevel?: number | null;
  reorderQty?: number | null;
  /** False: this shop does not keep it any more. */
  isActive?: boolean;
};

export type Product = {
  id: string;
  productCode: string;
  description: string;
  uom: string;
  category: string;
  purchasePrice: number;
  sellingPrice: number;
  /** The price printed on the pack, or null when there is none. */
  mrp?: number | null;
  brand?: string | null;
  materialGroup?: string | null;
  drawingReference?: string | null;
  imageUrl?: string | null;
  thumbnailUrl?: string | null;
  /** Mobile 3.4: stock moves one serial number per unit (with the serials module on). */
  isSerialised?: boolean;
  warrantyMonths?: number | null;
  isActive: boolean;
  /** Only groups its sizes or colours: it is not sold or stocked itself. */
  isTemplate?: boolean;
  stockByShop?: Record<string, number>;
  totalStock?: number;
  currentStock?: number;
  plants?: ProductShop[];
  /** GST: the product's own rate, and the effective one (its HSN code's rate first). */
  gstRate?: number;
  effectiveGstRate?: number;
  /** NON_TAXABLE products charge no GST. */
  taxPreference?: string | null;
  hsnCode?: string | null;
  /** Whether its stock needs expiry dates. */
  expiryTracking?: 'NONE' | 'OPTIONAL' | 'MANDATORY';
  /** Missing in what an earlier version of the app kept: then it has not been read whole yet. */
  updatedAt?: string;
  /** The company's own fields. Only on a product that was read by itself: lists do not carry them. */
  customFields?: Record<string, unknown> | null;
};

function toNumber(value: unknown): number {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : 0;
}
const numberOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : toNumber(value));
const numberIfSaid = (value: unknown): number | undefined => (value === null || value === undefined ? undefined : toNumber(value));
const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function toShop(raw: unknown): ProductShop {
  const shop = raw as Record<string, unknown>;
  return {
    shopId: String(shop.shopId ?? ''),
    minStockLevel: toNumber(shop.minStockLevel),
    maxStockLevel: numberOrNull(shop.maxStockLevel),
    reorderQty: numberOrNull(shop.reorderQty),
    isActive: shop.isActive !== false,
  };
}

/** A product out of a list. */
export function normalizeProduct(raw: unknown): Product {
  const p = raw as Record<string, unknown>;
  return {
    id: String(p.id ?? ''),
    productCode: String(p.productCode ?? ''),
    description: String(p.description ?? ''),
    uom: String(p.uom ?? ''),
    category: String(p.category ?? ''),
    purchasePrice: toNumber(p.purchasePrice),
    sellingPrice: toNumber(p.sellingPrice),
    mrp: numberOrNull(p.mrp),
    brand: textOrNull(p.brand),
    materialGroup: textOrNull(p.materialGroup),
    drawingReference: textOrNull(p.drawingReference),
    imageUrl: textOrNull(p.imageUrl),
    thumbnailUrl: textOrNull(p.thumbnailUrl),
    isActive: Boolean(p.isActive ?? true),
    isSerialised: Boolean(p.isSerialised),
    warrantyMonths: numberOrNull(p.warrantyMonths),
    isTemplate: Boolean(p.isTemplate),
    stockByShop: p.stockByShop as Record<string, number> | undefined,
    totalStock: numberIfSaid(p.totalStock ?? p.availableQty ?? p.availableQuantity),
    currentStock: numberIfSaid(p.currentStock),
    plants: Array.isArray(p.plants) ? p.plants.map(toShop) : [],
    gstRate: numberIfSaid(p.gstRate),
    effectiveGstRate: numberIfSaid(p.effectiveGstRate),
    taxPreference: textOrNull(p.taxPreference),
    hsnCode: textOrNull(p.hsnCode),
    expiryTracking: (p.expiryTracking as Product['expiryTracking']) ?? undefined,
    updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : undefined,
  };
}

/** A product that was read by itself: also with the company's own fields. */
export function normalizeOneProduct(raw: unknown): Product {
  const { customFields } = raw as { customFields?: unknown };
  const isFilled = typeof customFields === 'object' && customFields !== null && !Array.isArray(customFields);
  return { ...normalizeProduct(raw), customFields: isFilled ? (customFields as Record<string, unknown>) : null };
}

/** A product out of the copy on the phone can come without its stock (lib/saved-products), which is then unknown and not nothing. */
export const knowsStock = ({ stockByShop, totalStock, currentStock }: Product): boolean => stockByShop !== undefined || totalStock !== undefined || currentStock !== undefined;

export function resolveProductStock(product: Product, shopId?: string): number {
  if (shopId && product.stockByShop) return product.stockByShop[shopId] ?? 0;
  return product.totalStock ?? product.currentStock ?? 0;
}

/** What there is of it, or null while that is not known. */
export const knownStock = (product: Product, shopId?: string): number | null => (knowsStock(product) ? resolveProductStock(product, shopId) : null);

/** Stock status against the minimum level (the shop's, or all shops' together). */
export function stockStatus(product: Product, shopId?: string): 'in' | 'low' | 'out' {
  const stock = resolveProductStock(product, shopId);
  if (stock <= 0) return 'out';
  const plants = product.plants ?? [];
  const min = shopId
    ? (plants.find((p) => p.shopId === shopId)?.minStockLevel ?? 0)
    : plants.reduce((sum, p) => sum + (Number(p.minStockLevel) || 0), 0);
  return min > 0 && stock <= min ? 'low' : 'in';
}

/** The product's GST, and the rate its documents use when its HSN code sets another. */
export function gstText(product: Product): string {
  if (product.taxPreference === 'NON_TAXABLE') return 'Not taxable';
  const own = product.gstRate ?? 0;
  const used = product.effectiveGstRate;
  return used !== undefined && used !== own ? `${used}% (from the HSN code; the product says ${own}%)` : `${own}%`;
}
