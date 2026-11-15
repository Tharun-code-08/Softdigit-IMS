import { GlPartyType, PaymentAllocationDocType, Prisma } from '@prisma/client';
import { type OpenForeignDocument, revalue, revaluationTotals, revaluationVoucherLines } from './fx-revaluation';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const doc = (over: Partial<OpenForeignDocument>): OpenForeignDocument => ({
  documentType: PaymentAllocationDocType.INVOICE,
  documentId: 'i-1',
  documentNumber: 'INV-1',
  partyType: GlPartyType.CUSTOMER,
  partyId: 'c-1',
  shopId: 's-1',
  currency: 'USD',
  total: D(1000),
  settled: D(0),
  documentRate: D(83),
  ...over,
});

describe('exchange rate revaluation', () => {
  it('restates what is open at the closing rate against what the books carry it at', () => {
    // 1,000 USD at 83, 400 received: 600 open, carried at 49,800; at 84 it is worth 50,400, 600 more.
    const line = revalue(doc({ settled: D(400) }), D(84));
    expect([line.openAmount, line.carryingValue, line.revaluedValue, line.difference].map((v) => v.toFixed(2))).toEqual(['600.00', '49800.00', '50400.00', '600.00']);
    // Carried as the receipts took Debtors off: 100.01 at 83.3333 (8,334.16) less 33.33 received (2,777.50); the
    // 66.68 open is worth 5,467.76 at 82.
    const odd = revalue(doc({ total: D('100.01'), settled: D('33.33'), documentRate: D('83.3333') }), D(82));
    expect([odd.carryingValue.toFixed(2), odd.revaluedValue.toFixed(2), odd.difference.toFixed(2)]).toEqual(['5556.66', '5467.76', '-88.90']);
  });

  it('counts a receivable worth more and a payable worth less as gains', () => {
    const lines = [
      revalue(doc({ settled: D(400) }), D(84)), // receivable +600: gain
      revalue(doc({ documentType: PaymentAllocationDocType.SUPPLIER_BILL, documentId: 'b-1', documentNumber: 'SB-1', partyType: GlPartyType.SUPPLIER, partyId: 'v-1', total: D(500) }), D(84)), // payable +500: loss
      revalue(doc({ documentId: 'i-2', documentNumber: 'INV-2', total: D(200) }), D(82)), // receivable −200: loss
    ];
    expect(revaluationTotals(lines)).toEqual({ gain: D(600), loss: D(700), net: D(-100) });
  });

  it('posts each document to its party, the other side to unrealized gain or loss per shop, and nothing when unchanged', () => {
    const lines = [
      revalue(doc({ settled: D(400) }), D(84)),
      revalue(doc({ documentType: PaymentAllocationDocType.SUPPLIER_BILL, documentId: 'b-1', documentNumber: 'SB-1', partyType: GlPartyType.SUPPLIER, partyId: 'v-1', total: D(500), shopId: 's-2' }), D(84)),
      revalue(doc({ documentId: 'i-3', documentNumber: 'INV-3', total: D(10) }), D(83)),
    ];
    const voucher = revaluationVoucherLines(lines);
    expect(voucher.map((l) => [l.key, l.shopId, l.amount.toFixed(2), l.partyId ?? null])).toEqual([
      ['debtors', 's-1', '600.00', 'c-1'],
      ['creditors', 's-2', '-500.00', 'v-1'],
      ['unrealized_exchange_gain_loss', 's-1', '-600.00', null],
      ['unrealized_exchange_gain_loss', 's-2', '500.00', null],
    ]);
    expect(voucher.reduce((s, l) => s.add(l.amount), D(0)).toFixed(2)).toBe('0.00');
    expect(voucher[0].remarks).toBe('INV-1: 600.00 USD at 84');
    expect(voucher[2].remarks).toBe('Unrealized exchange gain');
    expect(voucher[3].remarks).toBe('Unrealized exchange loss');
  });
});
