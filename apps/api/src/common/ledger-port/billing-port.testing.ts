import { Prisma } from '@prisma/client';
import type { BillingPort } from './billing-port';

/**
 * A `BillingPort` for unit specs: every method is a jest mock. The document methods resolve to nothing a till or a
 * return needs beyond what they are given (assert on the facts they got); the reads resolve to empty answers.
 */
export function billingPortStub(): { [K in keyof BillingPort]: jest.Mock<ReturnType<BillingPort[K]>, Parameters<BillingPort[K]>> } {
  return {
    issuePosSale: jest.fn(),
    issueCreditNoteForReturn: jest.fn().mockResolvedValue(undefined),
    applyCreditNoteToInvoice: jest.fn().mockResolvedValue(new Prisma.Decimal(0)),
    billForReturn: jest.fn().mockResolvedValue(null),
    recordCustomerRefund: jest.fn(),
    applyDebitToSupplierBill: jest.fn().mockResolvedValue({ applied: new Prisma.Decimal(0), supplierBillId: null }),
    supplierReturnAmounts: jest.fn(),
    cashPaymentMethods: jest.fn().mockResolvedValue(new Set(['CASH'])),
    shopTakings: jest.fn(),
    gstr1ForDay: jest.fn(),
  };
}
