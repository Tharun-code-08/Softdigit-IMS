import { BadRequestException } from '@nestjs/common';
import {
  isOneTimeSupplier,
  isWalkInCustomer,
  oneTimeSupplierDetails,
  oneTimeSupplierFor,
  oneTimeSupplierLines,
  partyEmail,
  partyName,
  partyPhone,
  supplierDisplayName,
  walkInCustomerFor,
  walkInDetails,
} from './casual-parties';

describe('casual parties', () => {
  describe('partyName', () => {
    it('trims and collapses spaces', () => {
      expect(partyName('  Ravi   Kumar ', 'name')).toBe('Ravi Kumar');
    });
    it('refuses an empty or over-long name', () => {
      expect(() => partyName('   ', "walk-in customer's name")).toThrow("Enter the walk-in customer's name");
      expect(() => partyName('x'.repeat(121), 'name')).toThrow(/too long/);
    });
  });

  describe('partyPhone', () => {
    it('stores the number without spaces, dashes or brackets', () => {
      expect(partyPhone('+91 98765-43210', 'mobile')).toBe('+919876543210');
      expect(partyPhone('(044) 2345 6789', 'mobile')).toBe('04423456789');
    });
    it('is null when empty, unless required', () => {
      expect(partyPhone('', 'mobile')).toBeNull();
      expect(partyPhone(null, 'mobile')).toBeNull();
      expect(() => partyPhone(' ', 'mobile number', true)).toThrow('Enter the mobile number');
    });
    it('refuses letters and too few or too many digits', () => {
      expect(() => partyPhone('98765abcde', 'mobile')).toThrow(/digits, spaces/);
      expect(() => partyPhone('12345', 'mobile')).toThrow(/7 to 15 digits/);
      expect(() => partyPhone('+1234567890123456', 'mobile')).toThrow(/7 to 15 digits/);
    });
  });

  describe('partyEmail', () => {
    it('lower-cases an address and is null when empty', () => {
      expect(partyEmail(' Ravi@Example.COM ', 'email')).toBe('ravi@example.com');
      expect(partyEmail('', 'email')).toBeNull();
    });
    it('refuses something that is not an address', () => {
      expect(() => partyEmail('ravi@', 'email')).toThrow(BadRequestException);
    });
  });

  it('a walk-in buyer needs a name; the mobile number is optional', () => {
    expect(walkInDetails({ walkInName: 'Ravi', walkInPhone: '' })).toEqual({ walkInName: 'Ravi', walkInPhone: null });
    expect(walkInDetails({ walkInName: 'Ravi', walkInPhone: '98765 43210' })).toEqual({ walkInName: 'Ravi', walkInPhone: '9876543210' });
    expect(() => walkInDetails({ walkInPhone: '9876543210' })).toThrow(/name/);
  });

  it('a one-time supplier needs a name and mobile number; email is optional', () => {
    expect(oneTimeSupplierDetails({ oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '9876543210' })).toEqual({
      oneTimeSupplierName: 'Ravi Traders',
      oneTimeSupplierPhone: '9876543210',
      oneTimeSupplierEmail: null,
    });
    expect(() => oneTimeSupplierDetails({ oneTimeSupplierName: 'Ravi Traders' })).toThrow(/mobile number/);
    expect(() => oneTimeSupplierDetails({ oneTimeSupplierPhone: '9876543210' })).toThrow(/name/);
  });

  it('knows the shared records by their codes', () => {
    expect(isWalkInCustomer({ customerCode: 'WALK-IN' })).toBe(true);
    expect(isWalkInCustomer({ customerCode: 'C-1' })).toBe(false);
    expect(isWalkInCustomer(null)).toBe(false);
    expect(isOneTimeSupplier({ supplierCode: 'ONE-TIME' })).toBe(true);
    expect(isOneTimeSupplier({ supplierCode: 'SUP-0001' })).toBe(false);
  });

  it('shows a one-time supplier by their own name, with their contact lines', () => {
    const po = { oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '9876543210', oneTimeSupplierEmail: null };
    expect(supplierDisplayName('One Time Supplier', po)).toBe('Ravi Traders (one-time supplier)');
    expect(supplierDisplayName('Acme', { oneTimeSupplierName: null })).toBe('Acme');
    expect(oneTimeSupplierLines(po)).toEqual(['Mobile: 9876543210']);
    expect(oneTimeSupplierLines({ oneTimeSupplierName: null })).toEqual([]);
  });

  it('makes the walk-in customer per shop, and brings the One Time Supplier back if deleted', async () => {
    const db = { customer: { upsert: jest.fn().mockResolvedValue({ id: 'c1' }) }, supplier: { upsert: jest.fn().mockResolvedValue({ id: 's1' }) } };
    await walkInCustomerFor(db as never, 'shop-1', 'u1');
    expect(db.customer.upsert).toHaveBeenCalledWith({
      where: { shopId_customerCode: { shopId: 'shop-1', customerCode: 'WALK-IN' } },
      update: { isActive: true },
      create: { shopId: 'shop-1', customerCode: 'WALK-IN', customerName: 'Walk-in customer', isActive: true, createdById: 'u1' },
    });
    await oneTimeSupplierFor(db as never, 'co-1', 'u1');
    expect(db.supplier.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId_supplierCode: { companyId: 'co-1', supplierCode: 'ONE-TIME' } },
        update: { isActive: true, deletedAt: null },
        create: expect.objectContaining({ supplierCode: 'ONE-TIME', supplierName: 'One Time Supplier' }),
      }),
    );
  });
});
