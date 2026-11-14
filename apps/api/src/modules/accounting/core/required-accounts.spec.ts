import { flattenChartTemplate } from '../chart/templates/chart-template';
import { INDIA_STANDARD_CHART } from '../chart/templates/india-standard';
import { isRequiredAccountKey, isValidPan, REQUIRED_ACCOUNT_KEYS, requiredAccountTypes } from './required-accounts';

describe('required accounts', () => {
  it('every required key is a postable account in the India standard chart', () => {
    const byKey = new Map(flattenChartTemplate(INDIA_STANDARD_CHART).filter((a) => a.key).map((a) => [a.key!, a]));
    for (const key of REQUIRED_ACCOUNT_KEYS) {
      expect({ key, found: byKey.has(key), group: byKey.get(key)?.isGroup }).toEqual({ key, found: true, group: false });
    }
  });

  it("reads each key's type from the template", () => {
    const types = requiredAccountTypes('INDIA_STANDARD');
    expect(types.get('debtors')).toBe('RECEIVABLE');
    expect(types.get('creditors')).toBe('PAYABLE');
    expect(types.get('stock_in_hand')).toBe('STOCK');
    expect(types.size).toBe(REQUIRED_ACCOUNT_KEYS.length);
    expect(requiredAccountTypes('NO_SUCH_TEMPLATE').size).toBe(0);
  });

  it('knows which keys are required', () => {
    expect(isRequiredAccountKey('debtors')).toBe(true);
    expect(isRequiredAccountKey('telephone')).toBe(false);
    expect(isRequiredAccountKey(null)).toBe(false);
  });

  it('checks the PAN format', () => {
    expect(isValidPan('AAACW1234K')).toBe(true);
    expect(isValidPan('aaacw1234k')).toBe(true);
    expect(isValidPan('AAACW1234')).toBe(false);
    expect(isValidPan('1AACW1234K')).toBe(false);
    expect(isValidPan(null)).toBe(false);
  });
});
