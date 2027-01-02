/** A product, in a list, by itself and out of a scan (lib/product-record, hooks/use-barcodes). */
import { amount, amounts, list, moment, one, ownFields, text, z, type Answer } from './shape';

const row = z.object({
  id: text,
  productCode: text,
  description: text,
  uom: text,
  category: text,
  purchasePrice: amount,
  sellingPrice: amount,
  mrp: z.nullable(amount),
  brand: z.nullable(text),
  materialGroup: z.nullable(text),
  drawingReference: z.nullable(text),
  imageUrl: z.nullable(text),
  thumbnailUrl: z.nullable(text),
  isActive: z.boolean(),
  isSerialised: z.boolean(),
  warrantyMonths: z.nullable(z.number()),
  isTemplate: z.boolean(),
  /** By the id of the shop. */
  stockByShop: amounts,
  totalStock: amount,
  currentStock: amount,
  plants: z.array(z.object({ shopId: text, minStockLevel: amount, maxStockLevel: z.nullable(amount), reorderQty: z.nullable(amount), isActive: z.boolean() })),
  gstRate: amount,
  effectiveGstRate: amount,
  taxPreference: text,
  hsnCode: z.nullable(text),
  expiryTracking: text,
  updatedAt: moment,
});

export const productList = list('product.list', '/products', row, 'numbers');
export const productOne = one('product.one', 'GET', '/products/:id', z.extend(row, { customFields: ownFields }));

/** Of a code that is known `product`, and of one that is not `policy`. */
export const barcodeLookup = one(
  'barcode.lookup',
  'GET',
  '/barcodes/lookup',
  z.object({
    found: z.boolean(),
    barcode: text,
    duplicate: z.boolean(),
    product: z.optional(
      z.object({
        id: text,
        productCode: text,
        description: text,
        uom: text,
        category: text,
        purchasePrice: amount,
        sellingPrice: amount,
        mrp: z.nullable(amount),
        gstRate: amount,
        isActive: z.boolean(),
        isSerialised: z.boolean(),
        isTemplate: z.boolean(),
        expiryTracking: text,
        thumbnailUrl: z.nullable(text),
      }),
    ),
    /** The pack that the code stands on. */
    unit: z.optional(z.nullable(z.object({ code: text, factor: z.number() }))),
    policy: z.optional(text),
  }),
);

export type ProductAnswer = Answer<typeof productOne>;
