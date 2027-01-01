import { describe, expect, it } from 'vitest';
import { einvoiceNotice, toEinvoice } from './einvoice';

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
});
