import { describe, expect, it } from 'vitest';
import { withSupplierLink } from './po-supplier-link';

describe('withSupplierLink (B3.4b)', () => {
  const suppliers = [
    { id: 'sup-1', supplierName: 'Acme Traders' },
    { id: 'sup-2', supplierName: 'Bolt & Co' },
  ];

  it('adds the id of the supplier picked from the list', () => {
    expect(withSupplierLink({ supplier: 'Bolt & Co', items: [] }, suppliers, 'Bolt & Co')).toEqual({ supplier: 'Bolt & Co', items: [], supplierId: 'sup-2' });
  });

  it('leaves a name not in the list (or none) as text alone', () => {
    expect(withSupplierLink({ supplier: 'Roadside Vendor' }, suppliers, 'Roadside Vendor')).toEqual({ supplier: 'Roadside Vendor' });
    expect(withSupplierLink({ supplier: '' }, suppliers, undefined)).toEqual({ supplier: '' });
  });
});
