import { BadRequestException } from '@nestjs/common';
import { baseCurrencyFor, baseCurrencyForShop, DEFAULT_BASE_CURRENCY, normalizeCurrencyCode } from './base-currency';

function db(accountingCurrency: string | null | undefined, companyId: string | null = 'co-1') {
  return {
    tenantRegionalSettings: {
      findUnique: jest.fn().mockResolvedValue(accountingCurrency === undefined ? null : { accountingCurrency }),
    },
    shop: { findUnique: jest.fn().mockResolvedValue(companyId ? { companyId } : null) },
  };
}

describe('base-currency', () => {
  it("reads the tenant's accounting currency", async () => {
    expect(await baseCurrencyFor(db('aed') as never, 'co-1')).toBe('AED');
  });

  it('defaults to INR with no settings, no company, or an invalid stored code', async () => {
    expect(DEFAULT_BASE_CURRENCY).toBe('INR');
    expect(await baseCurrencyFor(db(undefined) as never, 'co-1')).toBe('INR');
    expect(await baseCurrencyFor(db('USD') as never, null)).toBe('INR');
    expect(await baseCurrencyFor(db('rupees') as never, 'co-1')).toBe('INR');
  });

  it("resolves a shop's base currency through its company", async () => {
    const client = db('GBP');
    expect(await baseCurrencyForShop(client as never, 'shop-1')).toBe('GBP');
    expect(client.tenantRegionalSettings.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'co-1' } }));
    expect(await baseCurrencyForShop(db('GBP', null) as never, 'shop-x')).toBe('INR');
  });

  it('normalizes and validates a currency code', () => {
    expect(normalizeCurrencyCode(' usd ')).toBe('USD');
    expect(normalizeCurrencyCode(undefined)).toBeNull();
    expect(normalizeCurrencyCode('')).toBeNull();
    expect(() => normalizeCurrencyCode('US Dollar')).toThrow(BadRequestException);
  });
});
