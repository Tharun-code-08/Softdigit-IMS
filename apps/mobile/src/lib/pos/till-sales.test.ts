import { beforeEach, describe, expect, it } from 'vitest';
import { setCompanyZone } from '@/lib/kit/clock';
import { listQuery } from '@/lib/paged';
import { saleStatuses, saleText, tillSalesQuery, toTillSale } from './till-sales';

const raw = { id: 'i1', invoiceNumber: 'INV-0012', createdAt: '2027-01-02T08:35:00.000Z', totalValue: '1500.00', creditedValue: '0', status: 'PAID', buyer: 'Cash customer', methods: ['CASH', 'UPI'], till: { id: 't1', name: 'Counter 1' } };

describe('a bill of the till', () => {
  beforeEach(() => void setCompanyZone('Asia/Kolkata'));

  it('says when it was made by the clocks of the company, how much it was and how it was paid', () => {
    const sale = toTillSale(raw);
    expect(saleText(sale, { showsTill: false })).toBe('14:05 · ₹1,500.00 · Cash, UPI');
    expect(saleText(sale, { showsTill: true })).toBe('14:05 · ₹1,500.00 · Cash, UPI · Counter 1');
    expect(saleText(toTillSale({ ...raw, methods: [], till: null }), { showsTill: true })).toBe('14:05 · ₹1,500.00');
  });

  it('has a badge only where something is not as usual', () => {
    expect(saleStatuses(toTillSale(raw))).toEqual([]);
    expect(saleStatuses(toTillSale({ ...raw, status: 'VOID' }))).toEqual([{ label: 'Void', tone: 'danger' }]);
    expect(saleStatuses(toTillSale({ ...raw, creditedValue: '250.5' }))).toEqual([{ label: 'Credited ₹250.50', tone: 'warning' }]);
  });
});

it('asks for one day of one shop, and for one till only where one is chosen', () => {
  const sent = (tillId?: string) => listQuery({ params: tillSalesQuery({ shopId: 's1', day: '2027-01-02', tillId }), sizeParam: 'take', pageSize: 25 }, null);
  expect(sent()).toEqual({ shopId: 's1', date: '2027-01-02', take: 25 });
  expect(sent('t1')).toEqual({ shopId: 's1', date: '2027-01-02', posProfileId: 't1', take: 25 });
});
