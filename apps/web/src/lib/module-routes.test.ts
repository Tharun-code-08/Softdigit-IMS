import { describe, expect, it } from 'vitest';
import { moduleKeyForPath } from './module-routes';

describe('moduleKeyForPath', () => {
  it('maps a page to the module that gates it in the API', () => {
    expect(moduleKeyForPath('/invoices')).toBe('invoices');
    expect(moduleKeyForPath('/credit-notes')).toBe('invoices');
    expect(moduleKeyForPath('/pos')).toBe('invoices');
    expect(moduleKeyForPath('/statements')).toBe('reports');
    expect(moduleKeyForPath('/stocktakes')).toBe('warehouse');
    expect(moduleKeyForPath('/store-closing')).toBe('payments');
    expect(moduleKeyForPath('/accounting/journals/abc')).toBe('accounting');
  });

  it('leaves pages that are not modules ungated', () => {
    expect(moduleKeyForPath('/profile')).toBeNull();
    expect(moduleKeyForPath('/tools')).toBeNull();
    expect(moduleKeyForPath('/')).toBeNull();
  });
});
