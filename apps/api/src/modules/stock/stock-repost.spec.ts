import { CostingMethod, Prisma, TransactionType } from '@prisma/client';
import { replayCosts, replayOrder, repostAccount, type ReplayRow } from './stock-repost';

const D = (v: number | string) => new Prisma.Decimal(v);
let seq = 0;
const row = (over: Partial<ReplayRow> & { id: string; date: string }): ReplayRow => ({
  transactionType: TransactionType.GOODS_RECEIPT,
  inQty: D(0),
  outQty: D(0),
  value: null,
  createdAt: new Date(Date.UTC(2027, 0, 1, 0, 0, seq++)),
  transactionDate: new Date(`${over.date}T00:00:00Z`),
  ...over,
});

describe('stock repost replay (B3.6)', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('average cost: an earlier-dated receipt raises the cost of a later issue', () => {
    const rows = [
      row({ id: 'r1', date: '2027-01-10', inQty: D(10), value: D(100) }),
      row({ id: 'i1', date: '2027-01-12', transactionType: TransactionType.GOODS_ISSUE, outQty: D(5), value: D(50) }),
      // Posted last, dated before the issue.
      row({ id: 'r2', date: '2027-01-11', inQty: D(10), value: D(200) }),
    ];
    expect(replayOrder(rows).map((r) => r.id)).toEqual(['r1', 'r2', 'i1']);
    const out = replayCosts(rows, CostingMethod.AVERAGE);
    expect(out.costs.get('i1')!.toFixed(2)).toBe('75.00');
    expect(out.value.toFixed(2)).toBe('225.00'); // book value is 250: the repost takes 25 off
    expect(out.qty.toString()).toBe('15');
  });

  it('FIFO: the earlier receipt is consumed first, and its layer is what is left', () => {
    const rows = [
      row({ id: 'r1', date: '2027-01-10', inQty: D(10), value: D(100) }),
      row({ id: 'i1', date: '2027-01-12', transactionType: TransactionType.GOODS_ISSUE, outQty: D(5), value: D(50) }),
      row({ id: 'r0', date: '2027-01-09', inQty: D(10), value: D(200) }),
    ];
    const out = replayCosts(rows, CostingMethod.FIFO);
    expect(out.costs.get('i1')!.toFixed(2)).toBe('100.00');
    expect(out.value.toFixed(2)).toBe('200.00');
    expect(out.layers.map((l) => [l.ledgerId, l.qty.toString(), l.unitCost.toFixed(2)])).toEqual([
      ['r0', '5', '20.00'],
      ['r1', '10', '10.00'],
    ]);
  });

  it('the issue that empties the stock takes what is left, and value-only rows stay where they were posted', () => {
    const rows = [
      row({ id: 'r1', date: '2027-01-10', inQty: D(3), value: D(10) }),
      row({ id: 'i1', date: '2027-01-12', transactionType: TransactionType.GOODS_ISSUE, outQty: D(1), value: D(3.33) }),
      // Landed cost dated back on the receipt, but posted after the issue: it meets the two units left.
      row({ id: 'lc', date: '2027-01-10', transactionType: TransactionType.LANDED_COST, value: D(4) }),
      row({ id: 'i2', date: '2027-01-13', transactionType: TransactionType.GOODS_ISSUE, outQty: D(2), value: D(10.67) }),
      // An earlier revaluation is worked out again, not added.
      row({ id: 'rv', date: '2027-01-14', transactionType: TransactionType.REVALUATION, value: D(-1) }),
    ];
    expect(replayOrder(rows).map((r) => r.id)).toEqual(['r1', 'i1', 'lc', 'i2']);
    const out = replayCosts(rows, CostingMethod.AVERAGE);
    expect(out.costs.get('i1')!.toFixed(2)).toBe('3.33');
    expect(out.costs.get('i2')!.toFixed(2)).toBe('10.67');
    expect(out.value.toFixed(2)).toBe('0.00');
  });

  it('a transfer out keeps its posted cost; nothing on hand costs nothing', () => {
    const rows = [
      row({ id: 'o0', date: '2027-01-01', transactionType: TransactionType.GOODS_ISSUE, outQty: D(1), value: D(0) }),
      row({ id: 'r1', date: '2027-01-10', inQty: D(10), value: D(100) }),
      row({ id: 't1', date: '2027-01-11', transactionType: TransactionType.STOCK_TRANSFER_OUT, outQty: D(2), value: D(30) }),
    ];
    const out = replayCosts(rows, CostingMethod.AVERAGE);
    expect(out.costs.get('o0')!.toFixed(2)).toBe('0.00');
    expect(out.costs.get('t1')!.toFixed(2)).toBe('30.00');
    expect(out.value.toFixed(2)).toBe('70.00');
  });

  it('charges each outflow type back to its account', () => {
    expect(repostAccount(TransactionType.DAMAGE)).toBe('stock_damage');
    expect(repostAccount(TransactionType.ADJUSTMENT)).toBe('stock_adjustment');
    expect(repostAccount(TransactionType.GOODS_ISSUE)).toBe('cost_of_goods_sold');
  });
});
