import { Prisma } from '@prisma/client';
import { baseCurrencyBillWhere, baseCurrencyInvoiceWhere, documentRate, foreignPaymentLines, foreignReceiptLines, isForeignDocument, linesInBase } from './document-fx';
import type { VoucherLine } from './document-voucher.service';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const show = (lines: VoucherLine[]) => lines.map((l) => [l.key ?? l.accountId, l.amount.toFixed(2)]);
const sum = (lines: VoucherLine[]) => lines.reduce((s, l) => s.add(l.amount), D(0)).toFixed(2);

describe('document currency in the books', () => {
  it('reads a document’s rate, 1 for the base currency or none recorded', () => {
    expect(documentRate({ fxRateUsed: D('83.25') }).toString()).toBe('83.25');
    expect(documentRate({ fxRateUsed: null }).toString()).toBe('1');
    expect(documentRate({}).toString()).toBe('1');
  });

  it('treats a document as foreign only in another currency and with a rate (older ones say USD by default)', () => {
    expect(isForeignDocument({ currency: 'USD', fxRateUsed: D('83') }, 'INR')).toBe(true);
    // Until slice 0.4 the column defaulted to USD for every document: without a rate it is the tenant's currency.
    expect(isForeignDocument({ currency: 'USD', fxRateUsed: null }, 'INR')).toBe(false);
    expect(isForeignDocument({ currency: 'INR', fxRateUsed: null }, 'INR')).toBe(false);
    expect(isForeignDocument({ currency: null, fxRateUsed: D('83') }, 'INR')).toBe(false);
    expect(isForeignDocument({ currency: 'USD', fxRateUsed: D('1') }, 'USD')).toBe(false);
    expect(baseCurrencyInvoiceWhere('INR')).toEqual({ OR: [{ currency: 'INR' }, { fxRateUsed: null }] });
  });

  it('converts voucher lines at the rate, the rounding left on Sales so it balances', () => {
    const lines: VoucherLine[] = [
      { key: 'debtors', shopId: 's', amount: D('1000.01') },
      { key: 'output_igst', shopId: 's', amount: D('-152.55') },
      { key: 'sales', shopId: 's', amount: D('-847.46') },
    ];
    const converted = linesInBase(lines, '83.3333');
    // 1,000.01 × 83.3333 = 83,334.13; 152.55 × 83.3333 = 12,712.49; 847.46 × 83.3333 = 70,621.64: it balances.
    expect(show(converted)).toEqual([
      ['debtors', '83334.13'],
      ['output_igst', '-12712.49'],
      ['sales', '-70621.64'],
    ]);
    expect(sum(converted)).toBe('0.00');
    // When the rounding does not balance, Sales takes the paisa: 0.01 + 0.01 at 0.5 rounds to 0.01 each, the total to 0.01.
    const odd = linesInBase(
      [
        { key: 'debtors', shopId: 's', amount: D('0.02') },
        { key: 'output_igst', shopId: 's', amount: D('-0.01') },
        { key: 'sales', shopId: 's', amount: D('-0.01') },
      ],
      '0.5',
    );
    expect(show(odd)).toEqual([
      ['debtors', '0.01'],
      ['output_igst', '-0.01'],
      ['sales', '0.00'],
    ]);
    expect(sum(odd)).toBe('0.00');
    // At 1 nothing changes.
    expect(linesInBase(lines, 1)).toBe(lines);
  });

  it('takes a receipt into the bank at its rate and off Debtors at the invoice’s, the difference a gain or loss', () => {
    const into = { accountId: 'bank' };
    // 1,000 USD invoiced at 83.00, received at 83.50: a gain of 500.
    const gain = foreignReceiptLines({ shopId: 's', amount: '1000' }, 'c', into, { invoice: '83', receipt: '83.5' }, 0);
    expect(show(gain)).toEqual([
      ['bank', '83500.00'],
      ['debtors', '-83000.00'],
      ['exchange_gain_loss', '-500.00'],
    ]);
    expect(gain[2].remarks).toBe('Exchange gain');
    // Received at 82.75: a loss of 250.
    const loss = foreignReceiptLines({ shopId: 's', amount: '1000' }, 'c', into, { invoice: '83', receipt: '82.75' }, 0);
    expect(show(loss)).toEqual([
      ['bank', '82750.00'],
      ['debtors', '-83000.00'],
      ['exchange_gain_loss', '250.00'],
    ]);
    // At the invoice's own rate: no gain or loss line.
    expect(foreignReceiptLines({ shopId: 's', amount: '1000' }, 'c', into, { invoice: '83', receipt: '83' }, 0)).toHaveLength(2);
  });

  it('settles a foreign invoice to the paisa however it is paid in parts', () => {
    // 100.01 USD at 83.3333 is 8,334.16 in the books; paid in three parts, Debtors comes off by exactly that.
    const rate = '83.3333';
    let settled = D(0);
    let debtors = D(0);
    for (const part of ['33.33', '33.33', '33.35']) {
      const lines = foreignReceiptLines({ shopId: 's', amount: part }, 'c', { accountId: 'bank' }, { invoice: rate, receipt: rate }, settled);
      debtors = debtors.add(lines[1].amount.neg());
      settled = settled.add(part);
    }
    expect(debtors.toFixed(2)).toBe(D('100.01').mul(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2));
  });

  it('pays a foreign bill from the bank at its rate and off Creditors at the bill’s, the difference a loss or gain', () => {
    const from = { accountId: 'bank' };
    // 1,000 USD booked at 83 (83,000); 600 paid at 83.50: the bank gives 50,100, Creditors comes off 49,800, a loss of 300.
    const loss = foreignPaymentLines({ shopId: 's', amount: '600' }, 'v', from, { bill: '83', payment: '83.5' }, 0);
    expect(show(loss)).toEqual([
      ['creditors', '49800.00'],
      ['bank', '-50100.00'],
      ['exchange_gain_loss', '300.00'],
    ]);
    expect(loss[2].remarks).toBe('Exchange loss');
    // The other 400 at 82: a gain of 400.
    const gain = foreignPaymentLines({ shopId: 's', amount: '400' }, 'v', from, { bill: '83', payment: '82' }, 600);
    expect(show(gain)).toEqual([
      ['creditors', '33200.00'],
      ['bank', '-32800.00'],
      ['exchange_gain_loss', '-400.00'],
    ]);
    expect(sum(loss)).toBe('0.00');
    expect(sum(gain)).toBe('0.00');
    // In odd parts, Creditors comes off by exactly what the bill was booked at.
    let settled = D(0);
    let creditors = D(0);
    for (const part of ['33.33', '33.33', '33.35']) {
      const lines = foreignPaymentLines({ shopId: 's', amount: part }, 'v', from, { bill: '83.3333', payment: '84' }, settled);
      creditors = creditors.add(lines[0].amount);
      settled = settled.add(part);
    }
    expect(creditors.toFixed(2)).toBe('8334.16');
    expect(baseCurrencyBillWhere('INR')).toEqual({ OR: [{ currency: null }, { currency: 'INR' }, { fxRateUsed: null }] });
  });
});
