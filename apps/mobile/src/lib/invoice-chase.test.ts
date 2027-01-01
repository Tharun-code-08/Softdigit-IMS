import { describe, expect, it } from 'vitest';
import { canAskForPayment, canEmailInvoice, emptyRequest, isOverdue, requestBody, requestForm, requestProblems, type RequestForm } from './invoice-chase';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';

describe('a bill that is late', () => {
  const bill = { status: 'ISSUED', dueDate: '2027-01-10T00:00:00.000Z', balance: 100 };

  it('is not late yet on the day it is due', () => {
    expect([isOverdue(bill, '2027-01-09'), isOverdue(bill, '2027-01-10'), isOverdue(bill, '2027-01-11')]).toEqual([false, false, true]);
  });

  it('is not late without a day, nor when nothing is owed on it', () => {
    for (const more of [{ dueDate: null }, { dueDate: undefined }, { balance: 0, status: 'PAID' }, { status: 'VOID' }, { status: 'DRAFT' }]) expect(isOverdue({ ...bill, ...more }, '2027-02-01')).toBe(false);
  });
});

describe('asking for payment', () => {
  const form = (more: Partial<RequestForm> = {}): RequestForm => ({ ...emptyRequest(), ...more });
  const customer = { balance: 10000, email: 'a@b.in' };

  it('is for open, issued invoices, and any issued one can be emailed', () => {
    expect([canAskForPayment('ISSUED', 100), canAskForPayment('PARTIALLY_PAID', 10), canAskForPayment('PAID', 0), canAskForPayment('ISSUED', 0)]).toEqual([true, true, false, false]);
    expect([canEmailInvoice('PAID'), canEmailInvoice('DRAFT'), canEmailInvoice('VOID')]).toEqual([true, false, false]);
  });

  it('asks for everything that is open, and at the customer’s own address, when nothing is typed', () => {
    expect(requestProblems(form(), customer)).toEqual({});
    expect(requestBody(ID, form())).toEqual({ invoiceId: ID, amount: undefined, recipient: undefined, message: undefined });
    expect(requestBody(ID, form({ amount: '5,000', recipient: ' a@b.co ', message: ' Please pay ' }))).toEqual({ invoiceId: ID, amount: 5000, recipient: 'a@b.co', message: 'Please pay' });
  });

  it('marks what is wrong', () => {
    expect(requestProblems(form({ amount: '20000' }), customer).amount).toMatch(/more than is open/);
    for (const amount of ['-1', '0', '1.234', 'x']) expect(requestProblems(form({ amount }), customer).amount).toMatch(/like 1500/);
    expect(requestProblems(form({ recipient: 'not-an-email', message: 'x'.repeat(1001) }), customer)).toEqual({ recipient: 'Enter a valid email', message: 'Keep the message under 1000 characters' });
  });

  it('needs an address when the customer has none', () => {
    for (const email of [null, undefined, ' ']) expect(Object.keys(requestProblems(form(), { ...customer, email }))).toEqual(['recipient']);
    expect(requestProblems(form({ recipient: 'a@b.co' }), { ...customer, email: null })).toEqual({});
  });

  it('shows one that was sent by an older version of the app', () => {
    expect(requestForm({ invoiceId: ID, amount: 5000, message: 'Please pay' })).toEqual({ amount: '5000', recipient: '', message: 'Please pay' });
    expect(requestForm({ invoiceId: ID })).toEqual(emptyRequest());
  });
});
