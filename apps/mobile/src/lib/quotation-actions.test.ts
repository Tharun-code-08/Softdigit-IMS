import { describe, expect, it } from 'vitest';
import { quoteActions, sentWords, wasSentElsewhere } from './quotation-actions';

describe('what can be done with a quote', () => {
  it('agrees, deletes and never cancels a draft with no way to send it', () => {
    expect(quoteActions({ status: 'DRAFT', sendBy: 'none' })).toMatchObject({ send: false, agree: 'in-person', remove: true, cancel: false, unreachable: true, convert: false });
  });

  it('sends a draft only when something can reach the customer', () => {
    expect(quoteActions({ status: 'DRAFT', sendBy: 'email' }).send).toBe(true);
    expect(quoteActions({ status: 'DRAFT', sendBy: 'whatsapp' }).send).toBe(true);
    expect(quoteActions({ status: 'DRAFT' }).send).toBe(false);
  });

  it('cancels a sent one and turns it into an order', () => {
    expect(quoteActions({ status: 'SENT', sendBy: 'email' })).toMatchObject({ agree: 'sent', convert: true, cancel: true, remove: false, send: false, whatsapp: true });
  });

  it('resends after a pricing request, and offers nothing once cancelled or converted', () => {
    expect(quoteActions({ status: 'USER_REQUESTED', sendBy: 'email' })).toMatchObject({ resend: true, agree: null, cancel: true, convert: false });
    for (const status of ['CANCELLED', 'CONVERTED']) {
      expect(Object.values(quoteActions({ status, sendBy: 'email' })).some(Boolean)).toBe(false);
    }
  });

  it('says what carried it', () => {
    expect(sentWords('email', { emailDelivery: { to: 'a@b.in' } })).toBe('Quote emailed to a@b.in');
    expect(sentWords('whatsapp', { whatsappDelivery: { to: '+919800000000' } })).toMatch(/WhatsApp to \+91/);
    expect(sentWords('whatsapp', {})).toMatch(/did not take it/);
    expect(sentWords('email', {})).toMatch(/on its way/);
  });
});

describe('a refused send', () => {
  it('is taken as already sent only when the quote says it was sent', () => {
    expect(wasSentElsewhere('SENT')).toBe(true);
    expect(wasSentElsewhere('ACCEPTED')).toBe(false);
    expect(wasSentElsewhere('CANCELLED')).toBe(false);
    expect(wasSentElsewhere(undefined)).toBe(false);
  });
});
