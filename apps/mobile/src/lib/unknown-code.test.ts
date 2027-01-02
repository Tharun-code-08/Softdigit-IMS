import { describe, expect, it } from 'vitest';
import { asksForCost, asksForStock, unknownCodeOffer } from './unknown-code';

const offer = (more: Partial<Parameters<typeof unknownCodeOffer>[0]> = {}) => unknownCodeOffer({ policy: 'ASK', where: 'receipt', canWrite: true, isReadOnly: false, ...more });

describe('a scanned code that no product has', () => {
  it('can become a product or a link', () => {
    expect(offer()).toMatchObject({ canSolve: true, canAdd: true, canReport: true, startsNew: false, text: null });
    expect(offer({ policy: 'AUTO_CREATE' })).toMatchObject({ canSolve: true, startsNew: true });
  });

  it('becomes no new product where goods in stock are taken, also where products are added at once', () => {
    for (const where of ['transfer', 'damage'] as const) {
      const taken = offer({ where, policy: 'AUTO_CREATE' });
      expect(taken).toMatchObject({ canSolve: true, canAdd: false, canReport: true, startsNew: false });
      expect(taken.text).not.toMatch(/add a product/i);
    }
    expect(offer({ where: 'request', policy: 'AUTO_CREATE' })).toMatchObject({ canAdd: true, startsNew: true });
  });

  it('is left alone where the company wants that, whoever scans it', () => {
    for (const canWrite of [true, false]) expect(offer({ policy: 'REJECT', canWrite })).toMatchObject({ title: 'Barcode not allowed', canSolve: false, canReport: false, startsNew: false });
  });

  it('can only be reported by who may not add products, also where products are added at once', () => {
    expect(offer({ policy: 'AUTO_CREATE', canWrite: false })).toMatchObject({ canSolve: false, canReport: true, startsNew: false, text: 'No product has this barcode. Ask somebody who can add products.' });
  });

  it('can only be looked at when the plan has ended', () => {
    expect(offer({ isReadOnly: true })).toMatchObject({ canSolve: false, canReport: false });
  });

  it('asks for the stock only at the till, and for the purchase price where stock comes in', () => {
    const screens = ['products', 'receipt', 'issue', 'till', 'count', 'transfer', 'damage', 'request'] as const;
    expect([screens.filter(asksForStock), screens.filter(asksForCost)]).toEqual([['till'], ['receipt', 'till']]);
  });
});
