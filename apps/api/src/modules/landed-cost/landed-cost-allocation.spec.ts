import { Prisma } from '@prisma/client';
import { onHandPerLine, splitShare, spreadCharges } from './landed-cost-allocation';

const n = (values: Prisma.Decimal[]) => values.map((v) => v.toNumber());

describe('landed cost allocation (B3.4a)', () => {
  it('spreads charges by weight, adding up to the total exactly', () => {
    expect(n(spreadCharges(300, [1000, 2000]))).toEqual([100, 200]);
    // 100 over three equal lines: 33.33 each, the extra paisa to the first heaviest.
    expect(n(spreadCharges(100, [1, 1, 1]))).toEqual([33.34, 33.33, 33.33]);
    expect(n(spreadCharges(10, [0, 5]))).toEqual([0, 10]);
    expect(() => spreadCharges(10, [0, 0])).toThrow();
  });

  it('hands out stock on hand to lines in order, each up to its quantity', () => {
    expect(n(onHandPerLine(15, [10, 10]))).toEqual([10, 5]);
    expect(n(onHandPerLine(0, [10]))).toEqual([0]);
    expect(n(onHandPerLine(-3, [10]))).toEqual([0]);
    expect(n(onHandPerLine(50, [10, 10]))).toEqual([10, 10]);
  });

  it('splits a share between stock still on hand and goods already sold', () => {
    const d = (v: number) => new Prisma.Decimal(v);
    expect(splitShare(d(100), d(10), d(10))).toEqual({ stock: d(100), cogs: d(0) });
    expect(splitShare(d(100), d(4), d(10))).toEqual({ stock: d(40), cogs: d(60) });
    expect(splitShare(d(100), d(0), d(10))).toEqual({ stock: d(0), cogs: d(100) });
    expect(splitShare(d(10), d(1), d(3))).toEqual({ stock: d(3.33), cogs: d(6.67) });
  });
});
