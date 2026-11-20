import { AccountingBooksStatus, ModeOfPaymentType } from '@prisma/client';
import { listPaymentModes } from './payment-modes';

// Apps plan S15: GET /payments/modes-of-payment and /supplier-payments/modes-of-payment.

function prisma(status: AccountingBooksStatus | null) {
  return {
    accountingSettings: { findUnique: jest.fn().mockResolvedValue(status ? { status } : null) },
    modeOfPayment: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'm1', name: 'Cash', type: ModeOfPaymentType.CASH, account: { code: '1110', name: 'Cash in hand' } },
        { id: 'm2', name: 'HDFC', type: ModeOfPaymentType.BANK, account: { code: '1121', name: 'HDFC Current Account' } },
        { id: 'm3', name: 'Orphan', type: ModeOfPaymentType.GENERAL, account: null },
      ]),
    },
  };
}

describe('listPaymentModes', () => {
  it('lists the modes posting can use once the books are active', async () => {
    const db = prisma(AccountingBooksStatus.ACTIVE);
    const modes = await listPaymentModes(db as never, 'co-1');
    expect(modes.map((m) => m.name)).toEqual(['Cash', 'HDFC']);
    expect(db.modeOfPayment.findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'co-1', isActive: true, account: { isActive: true, isFrozen: false, isGroup: false } });
  });

  it('is empty before the books are active or without a company', async () => {
    expect(await listPaymentModes(prisma(AccountingBooksStatus.SETTING_UP) as never, 'co-1')).toEqual([]);
    expect(await listPaymentModes(prisma(null) as never, 'co-1')).toEqual([]);
    const db = prisma(AccountingBooksStatus.ACTIVE);
    expect(await listPaymentModes(db as never, null)).toEqual([]);
    expect(db.accountingSettings.findUnique).not.toHaveBeenCalled();
  });
});
