import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync, type ValidationError } from 'class-validator';
import { ProductPlantDto } from './product-plant.dto';
import { UpdateProductDto } from './update-product.dto';
import { CreateProductDto } from './create-product.dto';
import { BulkProductUpsertRowDto } from './bulk-product-upsert.dto';
import { expiryDay } from '../product-normalize';

// Mirrors the global ValidationPipe (main.ts): transform + implicit conversion,
// whitelist + forbidNonWhitelisted.
function parse<T extends object>(cls: new () => T, body: Record<string, unknown>) {
  const dto = plainToInstance(cls, body, { enableImplicitConversion: true });
  return { dto, errors: validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }) };
}

/** Property paths with errors, nested ones as `plants.0.batchNumber`. */
function errorPaths(errors: ValidationError[], prefix = ''): string[] {
  return errors.flatMap((error) => {
    const path = prefix ? `${prefix}.${error.property}` : error.property;
    const own = error.constraints ? [path] : [];
    return [...own, ...errorPaths(error.children ?? [], path)];
  });
}

const SHOP = '0b8f8a52-6f1e-4c39-9d63-2c3f0b1f6a11';
const PLANT = '5d6c3c4e-8a3b-4f3e-9a51-7c1e2b9d4f22';

describe('ProductPlantDto batch / expiry rules', () => {
  it('lets opening stock be sent without batch or expiry: the service decides by the product’s expiry tracking', () => {
    expect(parse(ProductPlantDto, { shopId: SHOP, openingStock: 5 }).errors).toEqual([]);
    // When given, they are still checked.
    expect(errorPaths(parse(ProductPlantDto, { shopId: SHOP, openingStock: 5, expiryDate: '2027-02-30' }).errors)).toEqual(['expiryDate']);
  });

  it('lets an existing assignment with stock but no batch/expiry be saved (legacy record)', () => {
    const { dto, errors } = parse(ProductPlantDto, {
      id: PLANT,
      shopId: SHOP,
      openingStock: 5,
      batchNumber: '',
      expiryDate: '',
      minStockLevel: 1,
    });
    expect(errors).toEqual([]);
    expect(dto.batchNumber).toBeUndefined();
    expect(dto.expiryDate).toBeUndefined();
  });

  it('treats blank batch/expiry as not given when there is no opening stock', () => {
    const { dto, errors } = parse(ProductPlantDto, {
      shopId: SHOP,
      openingStock: 0,
      batchNumber: '   ',
      expiryDate: '',
    });
    expect(errors).toEqual([]);
    expect(dto.batchNumber).toBeUndefined();
    expect(dto.expiryDate).toBeUndefined();
  });

  it.each(['2027-12-31', '2027-12-31T00:00:00.000Z', '2027-12-31T10:15:00+05:30'])(
    'accepts expiry %s',
    (expiryDate) => {
      const { errors } = parse(ProductPlantDto, {
        shopId: SHOP,
        openingStock: 5,
        batchNumber: 'B-1',
        expiryDate,
      });
      expect(errors).toEqual([]);
    },
  );

  it.each(['2027-02-30', '31-12-2027', 'soon', '2027-12'])('rejects expiry %s', (expiryDate) => {
    // Checked whenever an expiry is given, also without opening stock.
    const { errors } = parse(ProductPlantDto, { shopId: SHOP, openingStock: 0, expiryDate });
    expect(errorPaths(errors)).toEqual(['expiryDate']);
  });

  it('rejects an id that is not a uuid', () => {
    const { errors } = parse(ProductPlantDto, { id: 'plant-1', shopId: SHOP, openingStock: 0 });
    expect(errorPaths(errors)).toEqual(['id']);
  });
});

describe('UpdateProductDto (edit form payload)', () => {
  const editPayload = {
    productCode: 'SKU1',
    description: 'Widget',
    uom: 'PCS',
    category: 'Pump',
    hsnCode: null,
    materialGroup: null,
    brand: null,
    purchasePrice: 10,
    sellingPrice: 12,
    plants: [{ id: PLANT, shopId: SHOP, openingStock: 5, minStockLevel: 1, isActive: true }],
  };

  it('accepts an existing plant row sent back without batch/expiry', () => {
    const { errors } = parse(UpdateProductDto, editPayload);
    expect(errors).toEqual([]);
  });

  it('accepts a plant added during the edit without batch/expiry, and an expiry tracking setting', () => {
    const { errors } = parse(UpdateProductDto, {
      ...editPayload,
      expiryTracking: 'MANDATORY',
      plants: [...editPayload.plants, { shopId: PLANT, openingStock: 3 }],
    });
    expect(errors).toEqual([]);
    expect(errorPaths(parse(UpdateProductDto, { ...editPayload, expiryTracking: 'SOMETIMES' }).errors)).toEqual(['expiryTracking']);
  });

  it('stores the unit in its canonical lower-case spelling', () => {
    expect(parse(UpdateProductDto, editPayload).dto.uom).toBe('pcs');
    expect(parse(CreateProductDto, { ...editPayload, uom: '  KG ' }).dto.uom).toBe('kg');
  });

  it('rejects a blank unit', () => {
    expect(errorPaths(parse(UpdateProductDto, { ...editPayload, uom: '  ' }).errors)).toEqual(['uom']);
  });

  it('accepts null to clear optional text fields', () => {
    const { dto, errors } = parse(UpdateProductDto, editPayload);
    expect(errors).toEqual([]);
    expect(dto.hsnCode).toBeNull();
    expect(dto.materialGroup).toBeNull();
    expect(dto.brand).toBeNull();
  });
});

describe('BulkProductUpsertRowDto expiry', () => {
  const row = {
    description: 'Bulk widget',
    category: 'Pump',
    uom: 'PCS',
    purchasePrice: 1,
    sellingPrice: 2,
    openingStock: 4,
    batchNumber: 'B-1',
    minStockLevel: 0,
  };

  it('accepts a plain date or an ISO timestamp and lower-cases the unit', () => {
    expect(parse(BulkProductUpsertRowDto, { ...row, expiryDate: '2027-06-30' }).errors).toEqual([]);
    const { dto, errors } = parse(BulkProductUpsertRowDto, { ...row, expiryDate: '2027-06-30T00:00:00.000Z' });
    expect(errors).toEqual([]);
    expect(dto.uom).toBe('pcs');
  });

  it('takes opening stock without an expiry, but checks one that is given', () => {
    expect(parse(BulkProductUpsertRowDto, row).errors).toEqual([]);
    expect(errorPaths(parse(BulkProductUpsertRowDto, { ...row, expiryDate: 'soon' }).errors)).toEqual(['expiryDate']);
  });
});

describe('expiryDay', () => {
  it('keeps the calendar day written in the value', () => {
    expect(expiryDay('2027-12-31')).toBe('2027-12-31');
    expect(expiryDay(' 2027-12-31T00:00:00.000Z ')).toBe('2027-12-31');
    expect(expiryDay('2027-12-31T01:00:00+05:30')).toBe('2027-12-31');
  });

  it('returns null for anything that is not a real day', () => {
    expect(expiryDay('2027-02-29')).toBeNull();
    expect(expiryDay('2027-12-31Tgarbage')).toBeNull();
    expect(expiryDay('')).toBeNull();
    expect(expiryDay(undefined)).toBeNull();
  });
});

describe('BulkProductUpsertRowDto blank cells', () => {
  it('takes a row with only some columns filled; blanks stay blank (text) or not given (numbers)', () => {
    const { dto, errors } = parse(BulkProductUpsertRowDto, { description: 'Tea', category: '', uom: 'pcs', purchasePrice: '', sellingPrice: ' ', openingStock: null, minStockLevel: '' });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({ description: 'Tea', category: '' });
    expect(dto.purchasePrice).toBeUndefined();
    expect(dto.sellingPrice).toBeUndefined();
    expect(dto.openingStock).toBeUndefined();
    expect(dto.minStockLevel).toBeUndefined();
  });

  it('takes a blank name and category, and still refuses a negative or non-numeric number', () => {
    const { dto, errors } = parse(BulkProductUpsertRowDto, { uom: 'kg', sellingPrice: 40 });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({ description: '', category: '', sellingPrice: 40 });
    expect(errorPaths(parse(BulkProductUpsertRowDto, { uom: 'kg', sellingPrice: -1 }).errors)).toEqual(['sellingPrice']);
    expect(errorPaths(parse(BulkProductUpsertRowDto, { uom: 'kg', purchasePrice: 'abc' }).errors)).toEqual(['purchasePrice']);
  });
});
