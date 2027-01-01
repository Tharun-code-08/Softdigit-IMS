import { describe, expect, it } from 'vitest';
import { einvoiceNotice, paperVersion, toEinvoice } from './einvoice';

describe('the e-invoice of a bill', () => {
  it('is read only when the server sent one', () => {
    expect(toEinvoice(null)).toBeNull();
    expect(toEinvoice({})).toBeNull();
    expect(toEinvoice({ status: 'PENDING', errorMessage: ' ' })).toEqual({ status: 'PENDING', errorMessage: null });
  });

  it('warns while waiting or refused, and not otherwise', () => {
    expect(einvoiceNotice(null)).toBeNull();
    expect(einvoiceNotice({ status: 'GENERATED', errorMessage: null })).toBeNull();
    expect(einvoiceNotice({ status: 'CANCELLED', errorMessage: null })).toBeNull();
    expect(einvoiceNotice({ status: 'PENDING', errorMessage: null })?.title).toMatch(/not there yet/);
    expect(einvoiceNotice({ status: 'FAILED', errorMessage: 'Wrong PIN' })?.message).toMatch(/Wrong PIN/);
  });

  it('makes the PDF another one when its number comes, although the bill stays the same', () => {
    const bill = { status: 'ISSUED', updatedAt: '2027-01-02T10:00:00.000Z' };
    const waiting = paperVersion({ ...bill, einvoice: { status: 'PENDING', errorMessage: null } });
    expect(paperVersion({ ...bill, einvoice: { status: 'GENERATED', errorMessage: null } })).not.toBe(waiting);
    expect([paperVersion(bill), paperVersion({ status: 'ISSUED', einvoice: null })]).toEqual(['2027-01-02T10:00:00.000Z', 'ISSUED']);
  });
});
