import { BadRequestException } from '@nestjs/common';
import { ZOHO_SYNC_MAX_SHOPS, zohoInvoiceOptions } from './integration-syncs.service';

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
    expect(refusal(null)).toMatch(/needs options \{ taxes, shopIds\? \}/);
    expect(refusal({ taxes: [] })).toMatch(/needs options \{ taxes, shopIds\? \}/);
    expect(refusal({ taxes: {}, shopId: 'x' })).toBe('options has no setting shopId');
    expect(refusal({ taxes: { '18': '9001' } })).toBe('options.taxes key 18 is not "intra:<rate>" or "inter:<rate>"');
    expect(refusal({ taxes: { 'igst:18': '9001' } })).toMatch(/not "intra:<rate>"/);
    expect(refusal({ taxes: { 'intra:100': '9001' } })).toMatch(/not "intra:<rate>"/);
    expect(refusal({ taxes: { 'intra:18': 9001 } })).toBe('options.taxes["intra:18"] must be a Zoho tax id');
    expect(refusal({ taxes: { 'intra:18': '{{secret:X}}' } })).toBe('options.taxes["intra:18"] must be a Zoho tax id');
    expect(refusal({ taxes: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`intra:${i}`, '1'])) })).toBe('options.taxes takes at most 40 rates');
  });

  it('names the shops whose invoices it sends, once each, or none for every shop', () => {
    const A = '55555555-5555-4555-8555-55555555555A';
    const B = '55555555-5555-4555-8555-555555555551';
    expect(zohoInvoiceOptions({ taxes: {}, shopIds: [A, B, A.toLowerCase()] })).toEqual({ taxes: {}, shopIds: [A.toLowerCase(), B] });
    expect(zohoInvoiceOptions({ taxes: {}, shopIds: null })).toEqual({ taxes: {} });
    for (const shopIds of [[], 'all', [A, 'not-a-shop'], [42]]) expect(refusal({ taxes: {}, shopIds })).toBe("options.shopIds must list this company's shops by id (leave it out for every shop)");
    const many = Array.from({ length: ZOHO_SYNC_MAX_SHOPS + 1 }, (_, i) => `55555555-5555-4555-8555-${String(i).padStart(12, '0')}`);
    expect(refusal({ taxes: {}, shopIds: many })).toBe(`options.shopIds takes at most ${ZOHO_SYNC_MAX_SHOPS} shops`);
  });
});
