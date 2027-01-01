import { expect, it } from 'vitest';
import { sentWords } from './quotation-actions';

it('says what carried a quote', () => {
  expect(sentWords('email', { emailDelivery: { to: 'a@b.in' } })).toBe('Quote emailed to a@b.in');
  expect(sentWords('whatsapp', { whatsappDelivery: { to: '+919800000000' } })).toMatch(/WhatsApp to \+91/);
  expect(sentWords('whatsapp', {})).toMatch(/did not take it/);
  expect(sentWords('email', {})).toMatch(/on its way/);
});
