import { z } from 'zod';
import type { Product } from '@/hooks/use-products';
import type { ProductFormValues } from '@/lib/payload-mappers';
import { normalizeUom } from './uom';
import { ALLOWED_GST_RATES } from '@/hooks/accounting/use-gst';

const optionalNumber = z
  .union([z.coerce.number().min(0, 'Must be 0 or more'), z.literal(''), z.null(), z.undefined()])
  .transform((v) => (v === '' || v === undefined || v === null ? null : Number(v)))
  .nullable()
  .optional();

const isCalendarDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

/**
 * Batch and expiry describe the opening stock a new plant assignment posts. They are required only for a product
 * whose expiry dates are required (expiryTracking MANDATORY); most goods never expire. An existing assignment (it has
 * an `id`) never re-posts opening stock, and older ones were saved without batch or expiry, so they stay editable.
 */
export const needsOpeningBatch = (plant: { id?: string; openingStock: number }) =>
  Number(plant.openingStock) > 0 && !plant.id;

export const productPlantSchema = z
  .object({
    /** Id of the saved assignment; absent on rows added in this form. */
    id: z.string().optional(),
    shopId: z.string().min(1, 'Plant is required'),
    storageLocationId: z.string().optional(),
    openingStock: z.coerce.number().min(0, 'Must be 0 or more'),
    batchNumber: z.string().optional(),
    expiryDate: z.string().optional(),
    minStockLevel: z.coerce.number().min(0, 'Must be 0 or more'),
    maxStockLevel: optionalNumber,
    reorderQty: optionalNumber,
    isActive: z.boolean().optional().default(true),
  })
  .refine((plant) => plant.maxStockLevel == null || plant.maxStockLevel >= plant.minStockLevel, {
    message: 'Max ≥ Min',
    path: ['maxStockLevel'],
  })
  .refine((plant) => !plant.expiryDate?.trim() || isCalendarDate(plant.expiryDate.trim()), {
    message: 'Use YYYY-MM-DD format',
    path: ['expiryDate'],
  });

const productSpecSchema = z.object({
  label: z.string(),
  value: z.string(),
});

/** Whether stock carries expiry dates: not tracked, optional (the default) or required. */
export const EXPIRY_TRACKING_OPTIONS = [
  { value: 'NONE', label: 'Not tracked' },
  { value: 'OPTIONAL', label: 'Optional' },
  { value: 'MANDATORY', label: 'Required' },
] as const;
export type ExpiryTracking = (typeof EXPIRY_TRACKING_OPTIONS)[number]['value'];

export const productSchema = z.object({
  productCode: z.string().min(1, 'Product code is required'),
  description: z.string().min(2, 'Description must be at least 2 characters'),
  category: z.string().min(1, 'Category is required'),
  hsnCode: z
    .string()
    .optional()
    .refine((v) => !v?.trim() || /^\d{4}(\d{2}){0,2}$/.test(v.trim()), {
      message: 'HSN code must be 4, 6, or 8 digits',
    }),
  materialGroup: z.string().optional(),
  drawingReference: z.string().optional(),
  brand: z.string().optional(),
  taxPreference: z.enum(['TAXABLE', 'NON_TAXABLE']),
  gstRate: z.coerce
    .number()
    .min(0, 'Must be 0 or more')
    .max(40, 'Max 40%')
    .refine((v) => ALLOWED_GST_RATES.includes(v), { message: 'Use a GST rate such as 0, 5, 18 or 40' }),
  purchasePrice: z.coerce.number().min(0, 'Must be 0 or more'),
  sellingPrice: z.coerce.number().min(0, 'Must be 0 or more'),
  /** Maximum retail price; blank when the product has none. */
  mrp: z
    .string()
    .trim()
    .refine((v) => v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0), { message: 'Must be 0 or more' }),
  uom: z
    .string()
    .transform((v) => normalizeUom(v))
    .pipe(z.string().min(1, 'Unit of measure is required')),
  isActive: z.boolean(),
  /** B3.7a: each unit has a serial (serials module). */
  isSerialised: z.boolean().optional().default(false),
  /** B3.7a: warranty in whole months; blank when none. */
  warrantyMonths: z
    .string()
    .trim()
    .optional()
    .default('')
    .refine((v) => !v || (/^\d+$/.test(v) && Number(v) <= 240), { message: 'Whole months, up to 240' }),
  expiryTracking: z.enum(['NONE', 'OPTIONAL', 'MANDATORY']).optional().default('OPTIONAL'),
  plants: z.array(productPlantSchema).min(1, 'At least one plant assignment is required'),
  specifications: z.array(productSpecSchema),
}).superRefine((product, ctx) => {
  if (product.expiryTracking !== 'MANDATORY') return;
  product.plants.forEach((plant, index) => {
    if (!needsOpeningBatch(plant)) return;
    if (!plant.batchNumber?.trim()) ctx.addIssue({ code: 'custom', message: 'Batch is required: this product’s expiry dates are required', path: ['plants', index, 'batchNumber'] });
    if (!plant.expiryDate?.trim()) ctx.addIssue({ code: 'custom', message: 'Expiry is required: this product’s expiry dates are required', path: ['plants', index, 'expiryDate'] });
  });
});

export type ProductFormShape = z.infer<typeof productSchema>;
export type ProductFormPlantShape = ProductFormShape['plants'][number];

export const emptyPlant: ProductFormPlantShape = {
  shopId: '',
  storageLocationId: '',
  openingStock: 0,
  batchNumber: '',
  expiryDate: '',
  minStockLevel: 0,
  maxStockLevel: null,
  reorderQty: null,
  isActive: true,
};

export const productFormDefaults: ProductFormShape = {
  productCode: '',
  description: '',
  category: '',
  hsnCode: '',
  materialGroup: '',
  drawingReference: '',
  brand: '',
  taxPreference: 'TAXABLE',
  gstRate: 18,
  purchasePrice: 0,
  sellingPrice: 0,
  mrp: '',
  uom: 'pcs',
  isActive: true,
  isSerialised: false,
  expiryTracking: 'OPTIONAL',
  warrantyMonths: '',
  plants: [emptyPlant],
  specifications: [],
};

/**
 * Edit-form values for a saved product: every stored value is carried over so
 * a save without changes sends them back unchanged. The unit is put in its
 * canonical spelling so the controlled select matches one of its options.
 */
export function productToFormValues(product: Product): ProductFormShape {
  return {
    productCode: product.productCode,
    description: product.description,
    category: product.category,
    hsnCode: product.hsnCode ?? '',
    materialGroup: product.materialGroup ?? '',
    drawingReference: product.drawingReference ?? '',
    brand: product.brand ?? '',
    taxPreference: product.taxPreference ?? 'TAXABLE',
    gstRate: product.gstRate ?? 0,
    purchasePrice: product.purchasePrice,
    sellingPrice: product.sellingPrice,
    mrp: product.mrp == null ? '' : String(product.mrp),
    uom: normalizeUom(product.uom),
    isActive: product.isActive,
    isSerialised: product.isSerialised ?? false,
    expiryTracking: product.expiryTracking ?? 'OPTIONAL',
    warrantyMonths: product.warrantyMonths == null ? '' : String(product.warrantyMonths),
    plants:
      product.plants.length > 0
        ? product.plants.map((plant) => ({
            id: plant.id,
            shopId: plant.shopId,
            storageLocationId: plant.storageLocationId ?? '',
            openingStock: plant.openingStock,
            batchNumber: plant.batchNumber ?? '',
            expiryDate: plant.expiryDate ? plant.expiryDate.slice(0, 10) : '',
            minStockLevel: plant.minStockLevel,
            maxStockLevel: plant.maxStockLevel ?? null,
            reorderQty: plant.reorderQty ?? null,
            isActive: plant.isActive,
          }))
        : [emptyPlant],
    specifications: product.specifications.map((spec) => ({
      label: spec.label,
      value: spec.value,
    })),
  };
}

/** Parsed form values in the shape the payload mapper takes. Hidden config fields are left out. */
export function formShapeToProductFormValues(
  raw: ProductFormShape,
  productCode: string,
  isHidden: (field: string) => boolean,
): ProductFormValues {
  return {
    productCode,
    description: raw.description,
    category: raw.category,
    hsnCode: isHidden('hsnCode') ? undefined : raw.hsnCode,
    materialGroup: isHidden('materialGroup') ? undefined : raw.materialGroup,
    drawingReference: isHidden('drawingReference') ? undefined : raw.drawingReference,
    brand: isHidden('brand') ? undefined : raw.brand,
    taxPreference: raw.taxPreference,
    gstRate: raw.gstRate,
    purchasePrice: raw.purchasePrice,
    sellingPrice: raw.sellingPrice,
    mrp: raw.mrp.trim() === '' ? null : Number(raw.mrp),
    uom: raw.uom,
    isActive: raw.isActive,
    plants: raw.plants.map((p) => ({
      id: p.id,
      shopId: p.shopId,
      storageLocationId: p.storageLocationId,
      openingStock: p.openingStock,
      batchNumber: p.batchNumber,
      expiryDate: p.expiryDate,
      minStockLevel: p.minStockLevel,
      maxStockLevel: p.maxStockLevel ?? null,
      reorderQty: p.reorderQty ?? null,
      isActive: p.isActive,
    })),
    specifications: raw.specifications.filter((spec) => spec.label.trim() && spec.value.trim()),
  };
}
