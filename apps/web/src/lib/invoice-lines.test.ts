import { describe, expect, it } from 'vitest';
import { emptyInvoiceLine, invoiceLinesProblem, toInvoiceItems } from './invoice-lines';

const line = (over: Partial<ReturnType<typeof emptyInvoiceLine>>) => ({ ...emptyInvoiceLine(), description: 'Support', unitPrice: '100', ...over });

describe('invoice lines: service periods (deferred revenue)', () => {
  it('sends a service period only when both dates are given', () => {
    expect(toInvoiceItems([line({ serviceStart: '2026-12-01', serviceEnd: '2027-11-30' })])[0]).toMatchObject({ serviceStartDate: '2026-12-01', serviceEndDate: '2027-11-30' });
    expect(toInvoiceItems([line({})])[0]).not.toHaveProperty('serviceStartDate');
  });

  it('stops a half-given or backwards service period', () => {
    expect(invoiceLinesProblem([line({ serviceStart: '2026-12-01' })])).toBe("Line 1: give the service period's start and end");
    expect(invoiceLinesProblem([line({ serviceStart: '2026-12-01', serviceEnd: '2026-11-30' })])).toBe('Line 1: the service period ends before it starts');
    expect(invoiceLinesProblem([line({ serviceStart: '2026-12-01', serviceEnd: '2026-12-01' })])).toBeNull();
  });
});
