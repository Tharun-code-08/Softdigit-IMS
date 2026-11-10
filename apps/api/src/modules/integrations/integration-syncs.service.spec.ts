import { BadRequestException } from '@nestjs/common';
import { zohoInvoiceOptions } from './integration-syncs.service';

const refusal = (options: unknown) => {
  try {
    zohoInvoiceOptions(options);
    return null;
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestException);
    return ((err as BadRequestException).getResponse() as { message: string }).message;
  }
};

describe("a Zoho Books invoice sync's tax map", () => {
  it('keys each rate as the sync reads it, intra- and inter-state', () => {
    expect(zohoInvoiceOptions({ taxes: { 'intra:18': '9001', 'inter:18.0': '9002', 'intra:0.25': '9003', 'inter:05.00': '9004' } })).toEqual({
      taxes: { 'intra:18': '9001', 'inter:18': '9002', 'intra:0.25': '9003', 'inter:5': '9004' },
    });
    expect(zohoInvoiceOptions({ taxes: {} })).toEqual({ taxes: {} });
  });

  it('takes only "intra:<rate>" or "inter:<rate>" to a Zoho tax id, and nothing else', () => {
    expect(refusal(null)).toMatch(/needs options \{ taxes \}/);
    expect(refusal({ taxes: [] })).toMatch(/needs options \{ taxes \}/);
    expect(refusal({ taxes: {}, shopId: 'x' })).toBe('options has no setting shopId');
    expect(refusal({ taxes: { '18': '9001' } })).toBe('options.taxes key 18 is not "intra:<rate>" or "inter:<rate>"');
    expect(refusal({ taxes: { 'igst:18': '9001' } })).toMatch(/not "intra:<rate>"/);
    expect(refusal({ taxes: { 'intra:100': '9001' } })).toMatch(/not "intra:<rate>"/);
    expect(refusal({ taxes: { 'intra:18': 9001 } })).toBe('options.taxes["intra:18"] must be a Zoho tax id');
    expect(refusal({ taxes: { 'intra:18': '{{secret:X}}' } })).toBe('options.taxes["intra:18"] must be a Zoho tax id');
    expect(refusal({ taxes: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`intra:${i}`, '1'])) })).toBe('options.taxes takes at most 40 rates');
  });
});
