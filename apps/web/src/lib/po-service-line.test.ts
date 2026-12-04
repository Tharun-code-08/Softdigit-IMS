import { describe, expect, it } from 'vitest';
import { isPoServiceLine, isServiceLinePlaceholder, poLineDisplay } from './po-service-line';

const placeholder = { productCode: 'SVC-HQ', description: 'Service line (PO)', category: 'Service' };

describe('PO service lines', () => {
  it('shows a service line by its own description, not the placeholder product', () => {
    expect(poLineDisplay({ lineDescription: 'Fitting charges', lineCategory: 'Service', product: placeholder })).toEqual({
      code: 'Service',
      description: 'Fitting charges',
      service: true,
    });
  });

  it('recognises an older service line by its placeholder product', () => {
    expect(isPoServiceLine({ lineDescription: 'Transport', lineCategory: null, product: placeholder })).toBe(true);
  });

  it('shows a product line by its code and description', () => {
    const product = { productCode: 'BAT-1', description: 'Battery 35Ah', category: 'Battery' };
    expect(isPoServiceLine({ lineDescription: '', lineCategory: 'Battery', product })).toBe(false);
    expect(poLineDisplay({ lineDescription: '', lineCategory: 'Battery', product })).toEqual({
      code: 'BAT-1',
      description: 'Battery 35Ah',
      service: false,
    });
  });

  it('spots the placeholder product so it is never offered as a product to pick', () => {
    expect(isServiceLinePlaceholder(placeholder)).toBe(true);
    expect(isServiceLinePlaceholder({ description: 'Battery 35Ah' })).toBe(false);
  });
});
