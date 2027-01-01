import type { Type } from '@nestjs/common';
import { ListProductTaxDto } from '../../modules/products/dto/product-tax.dto';
import { ListProductsDto } from '../../modules/products/dto/list-products.dto';
import { ListSuppliersDto } from '../../modules/suppliers/dto/list-suppliers.dto';
import { RequestValidationPipe } from '../pipes/request-validation.pipe';

const read = <T>(metatype: Type<T>, query: Record<string, string>): Promise<T> => new RequestValidationPipe().transform(query, { type: 'query', metatype }) as Promise<T>;

describe('a yes or no in a query string', () => {
  it.each(['is_active', 'isActive', 'hide_variants', 'company_catalog'] as const)('is read as it was sent: %s of the products', async (name) => {
    expect((await read(ListProductsDto, { [name]: 'false' }))[name]).toBe(false);
    expect((await read(ListProductsDto, { [name]: '0' }))[name]).toBe(false);
    expect((await read(ListProductsDto, { [name]: 'true' }))[name]).toBe(true);
  });

  it('asks for the suppliers that are switched off, and for products that have an HSN code or not', async () => {
    expect((await read(ListSuppliersDto, { is_active: 'false' })).is_active).toBe(false);
    expect((await read(ListProductTaxDto, { missingHsn: 'false' })).missingHsn).toBe(false);
    expect((await read(ListProductTaxDto, { missingHsn: '1' })).missingHsn).toBe(true);
  });

  it('counts as not sent when it is missing or something else', async () => {
    expect((await read(ListProductsDto, {})).is_active).toBeUndefined();
    expect((await read(ListProductsDto, { is_active: 'maybe' })).is_active).toBeUndefined();
  });
});
