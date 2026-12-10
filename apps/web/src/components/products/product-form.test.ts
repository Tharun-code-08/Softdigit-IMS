import { describe, expect, it } from 'vitest';
import {
  formShapeToProductFormValues,
  productFormDefaults,
  productPlantSchema,
  productSchema,
  productToFormValues,
} from './product-form';
import { normalizeUom, uomOptionsFor } from './uom';
import { mapProductFormToPayload } from '@/lib/payload-mappers';
import { normalizeProduct, type Product } from '@/hooks/use-products';

/** A product saved before batch/expiry were captured, with a legacy upper-case unit. */
function legacyProduct(overrides: Partial<Product> = {}): Product {
  return normalizeProduct({
    id: 'prod-1',
    productCode: 'PUM001',
    description: 'Widget',
    uom: 'PCS',
    category: 'Pump',
    hsnCode: '8431',
    materialGroup: null,
    drawingReference: 'DRW-1',
    brand: 'Bosch',
    taxPreference: 'TAXABLE',
    gstRate: '18',
    purchasePrice: '10',
    sellingPrice: '12',
    isActive: true,
    customFields: null,
    plants: [
      {
        id: 'plant-1',
        shopId: 'shop-1',
        storageLocationId: 'loc-1',
        openingStock: '5',
        batchNumber: null,
        expiryDate: null,
        minStockLevel: '1',
        maxStockLevel: '10',
        reorderQty: '3',
        isActive: true,
      },
    ],
    specifications: [{ id: 's1', label: 'Material', value: 'Steel' }],
    createdAt: '2026-06-13T00:00:00.000Z',
    updatedAt: '2026-06-13T00:00:00.000Z',
    ...overrides,
  });
}

const never = () => false;

describe('product plant validation', () => {
  const base = { shopId: 'shop-1', openingStock: 5, minStockLevel: 0 };

  it('lets a new plant with opening stock leave batch and expiry empty (the product decides)', () => {
    expect(productPlantSchema.safeParse(base).success).toBe(true);
  });

  it('requires batch and expiry on a new plant only when the product’s expiry dates are required', () => {
    const product = (expiryTracking: 'NONE' | 'OPTIONAL' | 'MANDATORY') => ({
      ...productFormDefaults,
      productCode: 'P-1',
      description: 'Paracetamol 500',
      category: 'Medicines',
      expiryTracking,
      plants: [{ ...base, batchNumber: '', expiryDate: '' }, { ...base, id: 'plant-1', shopId: 'shop-2' }],
    });
    const mandatory = productSchema.safeParse(product('MANDATORY'));
    expect(mandatory.success).toBe(false);
    expect(mandatory.error!.issues.map((issue) => issue.path.join('.')).sort()).toEqual(['plants.0.batchNumber', 'plants.0.expiryDate']);
    expect(productSchema.safeParse(product('OPTIONAL')).success).toBe(true);
    expect(productSchema.safeParse(product('NONE')).success).toBe(true);
  });

  it('keeps a saved plant with stock but no batch/expiry editable', () => {
    expect(productPlantSchema.safeParse({ ...base, id: 'plant-1', batchNumber: '', expiryDate: '' }).success).toBe(true);
  });

  it('accepts a new plant with batch and a real expiry date', () => {
    expect(
      productPlantSchema.safeParse({ ...base, batchNumber: 'B-1', expiryDate: '2027-12-31' }).success,
    ).toBe(true);
  });

  it('rejects an expiry that is not a real YYYY-MM-DD date, with or without stock', () => {
    for (const expiryDate of ['2027-02-30', '31/12/2027']) {
      const result = productPlantSchema.safeParse({ ...base, openingStock: 0, expiryDate });
      expect(result.success).toBe(false);
      expect(result.error!.issues[0].path).toEqual(['expiryDate']);
    }
  });

  it('rejects max below min', () => {
    const result = productPlantSchema.safeParse({ ...base, openingStock: 0, minStockLevel: 5, maxStockLevel: 2 });
    expect(result.error!.issues[0].path).toEqual(['maxStockLevel']);
  });
});

describe('unit of measure normalisation', () => {
  it('lower-cases legacy codes to the select values', () => {
    expect(normalizeUom('PCS')).toBe('pcs');
    expect(normalizeUom(' KG ')).toBe('kg');
    expect(normalizeUom(undefined)).toBe('');
  });

  it('adds the stored unit to the options only when the form does not offer it', () => {
    expect(uomOptionsFor('KG').some((o) => o.value === 'nos')).toBe(false);
    expect(uomOptionsFor('KG').filter((o) => o.value === 'kg')).toHaveLength(1);
    expect(uomOptionsFor('NOS').at(-1)).toEqual({ value: 'nos', label: 'NOS' });
  });

  it('normalises the unit when the form is parsed and rejects a blank one', () => {
    const values = productToFormValues(legacyProduct());
    expect(productSchema.parse({ ...values, uom: 'KG' }).uom).toBe('kg');
    expect(productSchema.safeParse({ ...values, uom: '  ' }).success).toBe(false);
  });

  it('reads products back with the canonical unit and a plain expiry day', () => {
    const product = normalizeProduct({
      id: 'p',
      uom: 'KG',
      plants: [{ id: 'pl', shopId: 's', expiryDate: '2027-12-31T00:00:00.000Z' }],
    });
    expect(product.uom).toBe('kg');
    expect(product.plants[0].expiryDate).toBe('2027-12-31');
  });
});

describe('edit form defaults', () => {
  it('loads every stored value, including a legacy plant without batch/expiry', () => {
    const values = productToFormValues(legacyProduct());
    expect(values).toMatchObject({
      productCode: 'PUM001',
      description: 'Widget',
      category: 'Pump',
      hsnCode: '8431',
      materialGroup: '',
      drawingReference: 'DRW-1',
      brand: 'Bosch',
      purchasePrice: 10,
      sellingPrice: 12,
      uom: 'pcs',
      isActive: true,
      specifications: [{ label: 'Material', value: 'Steel' }],
    });
    // GST rate and tax preference are kept in Compliance: they are not part of this form.
    expect(values).not.toHaveProperty('gstRate');
    expect(values).not.toHaveProperty('taxPreference');
    expect(values.plants).toEqual([
      {
        id: 'plant-1',
        shopId: 'shop-1',
        storageLocationId: 'loc-1',
        openingStock: 5,
        batchNumber: '',
        expiryDate: '',
        minStockLevel: 1,
        maxStockLevel: 10,
        reorderQty: 3,
        isActive: true,
      },
    ]);
    // And the untouched form passes validation, so the legacy record can be saved.
    expect(productSchema.safeParse(values).success).toBe(true);
  });
});

describe('product payload mapping', () => {
  function editPayload(product = legacyProduct(), change: (v: ReturnType<typeof productToFormValues>) => void = () => {}, hidden: (field: string) => boolean = never) {
    const raw = productToFormValues(product);
    change(raw);
    const parsed = productSchema.parse(raw);
    return mapProductFormToPayload({
      values: formShapeToProductFormValues(parsed, product.productCode, hidden),
      finalProductCode: product.productCode,
      mode: 'update',
    });
  }

  it('sends an unchanged edit back with the same values and the plant id', () => {
    expect(editPayload()).toEqual({
      productCode: 'PUM001',
      description: 'Widget',
      uom: 'pcs',
      category: 'Pump',
      hsnCode: '8431',
      materialGroup: null,
      drawingReference: 'DRW-1',
      brand: 'Bosch',
      purchasePrice: 10,
      sellingPrice: 12,
      // No MRP stays no MRP.
      mrp: null,
      isActive: true,
      plants: [
        {
          id: 'plant-1',
          shopId: 'shop-1',
          storageLocationId: 'loc-1',
          openingStock: 5,
          batchNumber: undefined,
          expiryDate: undefined,
          minStockLevel: 1,
          maxStockLevel: 10,
          reorderQty: 3,
          isActive: true,
        },
      ],
      specifications: [{ label: 'Material', value: 'Steel' }],
    });
  });

  it('never sends the GST rate or tax preference, so a product edit cannot rewrite them (they are kept in Compliance)', () => {
    const sent = JSON.parse(JSON.stringify(editPayload()));
    expect(sent).not.toHaveProperty('gstRate');
    expect(sent).not.toHaveProperty('taxPreference');
    const created = JSON.parse(JSON.stringify(mapProductFormToPayload({
      values: formShapeToProductFormValues(productSchema.parse({ ...productToFormValues(legacyProduct()), productCode: 'PUM002' }), 'PUM002', never),
      finalProductCode: 'PUM002',
      mode: 'create',
    })));
    // A create leaves them to the server: the category's suggested rate, and taxable.
    expect(created).not.toHaveProperty('gstRate');
    expect(created).not.toHaveProperty('taxPreference');
  });

  it('leaves the HSN code alone unless the form shows it (a company that requires it on every product)', () => {
    const hidden = JSON.parse(JSON.stringify(editPayload(legacyProduct(), () => {}, (field) => field === 'hsnCode')));
    expect(hidden).not.toHaveProperty('hsnCode');
    expect(editPayload().hsnCode).toBe('8431');
  });

  it('sends null for an optional text field the user cleared', () => {
    const payload = editPayload(legacyProduct(), (v) => {
      v.brand = '  ';
      v.hsnCode = '';
    });
    expect(payload.brand).toBeNull();
    expect(payload.hsnCode).toBeNull();
  });

  it('trims expiry to the day and leaves hidden fields out', () => {
    const product = legacyProduct();
    const raw = productToFormValues(product);
    raw.plants[0].expiryDate = '2027-12-31T00:00:00.000Z';
    raw.plants[0].batchNumber = ' B-9 ';
    const payload = mapProductFormToPayload({
      values: formShapeToProductFormValues(raw, product.productCode, (field) => field === 'brand'),
      finalProductCode: product.productCode,
      mode: 'update',
    });
    expect(payload.plants?.[0]).toMatchObject({ expiryDate: '2027-12-31', batchNumber: 'B-9' });
    expect(payload).not.toHaveProperty('brand', 'Bosch');
    expect(payload.brand).toBeUndefined();
  });

  it('omits plant ids and blank optional fields on create', () => {
    const raw = productToFormValues(legacyProduct({ brand: null }));
    const payload = mapProductFormToPayload({
      values: formShapeToProductFormValues(productSchema.parse(raw), 'PUM002', never),
      finalProductCode: 'PUM002',
      mode: 'create',
    });
    expect(payload.plants[0]).not.toHaveProperty('id');
    expect(payload.brand).toBeUndefined();
    expect(payload.materialGroup).toBeUndefined();
  });

  it('sends an empty max stock / reorder qty as not set', () => {
    const payload = editPayload(legacyProduct(), (v) => {
      v.plants[0].maxStockLevel = null;
      v.plants[0].reorderQty = null;
    });
    expect(payload.plants?.[0].maxStockLevel).toBeUndefined();
    expect(payload.plants?.[0].reorderQty).toBeUndefined();
  });
});
