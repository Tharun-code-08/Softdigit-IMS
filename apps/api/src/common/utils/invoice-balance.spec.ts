import { Prisma } from '@prisma/client';
import { invoiceOpenBalance } from './invoice-balance';

describe('invoiceOpenBalance', () => {
  it('is total less payments less applied credit', () => {
    expect(invoiceOpenBalance({ totalValue: new Prisma.Decimal('236.00'), paidValue: new Prisma.Decimal(100), creditedValue: new Prisma.Decimal('117.99') }).toFixed(2)).toBe('18.01');
  });
  it('treats missing credit as zero and never goes below zero', () => {
    expect(invoiceOpenBalance({ totalValue: 100, paidValue: 40 }).toFixed(2)).toBe('60.00');
    expect(invoiceOpenBalance({ totalValue: 100, paidValue: 100, creditedValue: 5 }).toFixed(2)).toBe('0.00');
  });
});
