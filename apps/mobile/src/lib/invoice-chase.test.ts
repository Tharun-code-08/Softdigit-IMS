import { describe, expect, it } from 'vitest';
import { canAskForPayment, canEmailInvoice, chaseAccess, invoicePdfUrl, requestBody, requestProblem } from './invoice-chase';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';

describe('Chasing payment on the phone (mobile 2.3, O3)', () => {
  it('offers each action only to people the server would allow', () => {
    const modules = { invoices: { usable: true }, accounting: { usable: true } };
    expect(chaseAccess(modules, (p) => p === 'billing:write')).toEqual({ email: true, request: false });
    expect(chaseAccess(modules, (p) => p === 'accounting:post')).toEqual({ email: false, request: true });
    expect(chaseAccess({ ...modules, accounting: { usable: false } }, () => true)).toEqual({ email: true, request: false });
  });

  it('asks for payment only on open, issued invoices; emails any issued one', () => {
    expect(canAskForPayment('ISSUED', 100)).toBe(true);
    expect(canAskForPayment('PARTIALLY_PAID', 10)).toBe(true);
    expect(canAskForPayment('PAID', 0)).toBe(false);
    expect(canEmailInvoice('PAID')).toBe(true);
    expect(canEmailInvoice('DRAFT')).toBe(false);
    expect(canEmailInvoice('VOID')).toBe(false);
  });

  it('checks a payment request; an empty amount or email uses the server’s defaults', () => {
    expect(requestProblem({ amount: '', recipient: '', message: '' }, 10000)).toBeNull();
    expect(requestProblem({ amount: '20000', recipient: '', message: '' }, 10000)).toMatch(/more than is open/);
    expect(requestProblem({ amount: '-1', recipient: '', message: '' }, 10000)).toMatch(/amount/);
    expect(requestProblem({ amount: '', recipient: 'not-an-email', message: '' }, 10000)).toMatch(/valid email/);
    expect(requestBody(ID, { amount: '5,000', recipient: ' a@b.co ', message: ' Please pay ' })).toEqual({ invoiceId: ID, amount: 5000, recipient: 'a@b.co', message: 'Please pay' });
    expect(requestBody(ID, { amount: '', recipient: '', message: '' })).toEqual({ invoiceId: ID, amount: undefined, recipient: undefined, message: undefined });
  });

  it('shares the invoice’s own PDF', () => {
    expect(invoicePdfUrl(ID)).toBe(`/documents/invoice/${ID}/pdf`);
    expect(invoicePdfUrl('../x')).toBeNull();
  });
});
